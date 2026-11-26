import { NotificationType, PaperStatus, Prisma, UserRole } from '@prisma/client';
import type {
  ProductionQueueItemDTO,
  PublicationDTO,
  PublicationState,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import { personName } from '../assignments/review-round.service.js';
import { notificationEmails } from '../../services/email/notification-emails.js';

interface Actor {
  id: string;
}

interface PublicationFields {
  doi?: string | null;
  volume?: number;
  issue?: number;
  articleNumber?: string | null;
  startPage?: number | null;
  endPage?: number | null;
}

type PublicationWithPaper = Prisma.PublicationGetPayload<{
  include: { paper: { select: { paperCode: true; title: true; status: true } } };
}>;

export const publicationState = (p: {
  publishedAt: Date | null;
  isUnpublished: boolean;
}): PublicationState =>
  p.isUnpublished ? 'RETRACTED' : p.publishedAt ? 'PUBLISHED' : 'IN_PRODUCTION';

export const toPublicationDTO = (p: PublicationWithPaper): PublicationDTO => ({
  id: p.id,
  paperId: p.paperId,
  paperCode: p.paper.paperCode,
  title: p.paper.title,
  paperStatus: p.paper.status,
  doi: p.doi,
  volume: p.legacyVolume!,
  issue: p.legacyIssue!,
  articleNumber: p.articleNumber,
  startPage: p.startPage,
  endPage: p.endPage,
  hasCameraReadyFile: Boolean(p.cameraReadyFileKey),
  state: publicationState(p),
  publishedAt: p.publishedAt?.toISOString() ?? null,
  isUnpublished: p.isUnpublished,
  unpublishReason: p.unpublishReason,
  unpublishedAt: p.unpublishedAt?.toISOString() ?? null,
  createdAt: p.createdAt.toISOString(),
});

/** Temporary until the issue records replace the typed numbers (next commit). */
const legacyColumns = ({ volume, issue, ...rest }: PublicationFields) => ({
  ...rest,
  ...(volume !== undefined ? { legacyVolume: volume } : {}),
  ...(issue !== undefined ? { legacyIssue: issue } : {}),
});

const paperSelect = { select: { paperCode: true, title: true, status: true } } as const;

const duplicateDoi = () =>
  new AppError(
    'This DOI is already assigned to another publication.',
    HttpStatus.CONFLICT,
    ErrorCode.DOI_CONFLICT,
  );

export class PublicationsService {
  // ------------------------------------------------------------------------------------------
  // Queries
  // ------------------------------------------------------------------------------------------
  public static async productionQueue(): Promise<ProductionQueueItemDTO[]> {
    const papers = await prisma.paper.findMany({
      where: { status: { in: [PaperStatus.ACCEPTED, PaperStatus.IN_PRODUCTION] } },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      include: {
        authors: { orderBy: { authorOrder: 'asc' }, select: { lastName: true } },
        publication: { select: { id: true } },
        decisions: { where: { isCurrent: true }, select: { renderedAt: true }, take: 1 },
      },
    });
    return papers.map((p) => ({
      paperId: p.id,
      paperCode: p.paperCode,
      title: p.title,
      status: p.status,
      authorsLabel: p.authors.map((a) => a.lastName).join(', '),
      publicationId: p.publication?.id ?? null,
      decidedAt: p.decisions[0]?.renderedAt.toISOString() ?? null,
    }));
  }

  public static async list(query: {
    page: number;
    pageSize: number;
    state?: PublicationState;
    volume?: number;
    issue?: number;
  }) {
    const where: Prisma.PublicationWhereInput = {
      ...(query.volume ? { legacyVolume: query.volume } : {}),
      ...(query.issue ? { legacyIssue: query.issue } : {}),
      ...(query.state === 'IN_PRODUCTION' ? { publishedAt: null } : {}),
      ...(query.state === 'PUBLISHED' ? { publishedAt: { not: null }, isUnpublished: false } : {}),
      ...(query.state === 'RETRACTED' ? { isUnpublished: true } : {}),
    };
    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      prisma.publication.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: { paper: paperSelect },
      }),
      prisma.publication.count({ where }),
    ]);
    return {
      items: rows.map(toPublicationDTO),
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  public static async get(publicationId: string): Promise<PublicationDTO> {
    const row = await prisma.publication.findUnique({
      where: { id: publicationId },
      include: { paper: paperSelect },
    });
    if (!row)
      throw new AppError(
        'Publication not found',
        HttpStatus.NOT_FOUND,
        ErrorCode.PUBLICATION_NOT_FOUND,
      );
    return toPublicationDTO(row);
  }

  // ------------------------------------------------------------------------------------------
  // ACCEPTED → IN_PRODUCTION (Rule 14 gate)
  // ------------------------------------------------------------------------------------------
  public static async moveToProduction(
    paperId: string,
    fields: Required<Pick<PublicationFields, 'volume' | 'issue'>> & PublicationFields,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    try {
      return await prisma.$transaction(async (tx) => {
        const paper = await PaperStatusService.lock(tx, paperId);
        if (paper.status !== PaperStatus.ACCEPTED) {
          throw new AppError(
            `Only papers with an official ACCEPTED status can enter production (current status: ${paper.status}).`,
            HttpStatus.CONFLICT,
            ErrorCode.PUBLICATION_GATE_VIOLATION,
          );
        }
        const existing = await tx.publication.findUnique({
          where: { paperId },
          select: { id: true },
        });
        if (existing) {
          throw new AppError(
            'A publication record already exists for this paper.',
            HttpStatus.CONFLICT,
            ErrorCode.PUBLICATION_ALREADY_EXISTS,
          );
        }
        if (fields.doi) {
          const taken = await tx.publication.findFirst({
            where: { doi: { equals: fields.doi, mode: 'insensitive' } },
            select: { id: true },
          });
          if (taken) throw duplicateDoi();
        }

        await PaperStatusService.transition(tx, paperId, PaperStatus.IN_PRODUCTION, {
          userId: admin.id,
          role: UserRole.ADMIN,
          reason: 'Accepted paper moved to production',
          meta,
        });
        const publication = await tx.publication.create({
          data: {
            paperId,
            doi: fields.doi ?? null,
            legacyVolume: fields.volume,
            legacyIssue: fields.issue,
            articleNumber: fields.articleNumber ?? null,
            startPage: fields.startPage ?? null,
            endPage: fields.endPage ?? null,
          },
        });

        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'PUBLICATION_CREATED',
          entityType: 'Publication',
          entityId: publication.id,
          details: {
            paperId,
            paperCode: paper.paperCode,
            doi: publication.doi,
            volume: publication.legacyVolume,
            issue: publication.legacyIssue,
          },
          ...meta,
        });
        await NotificationService.notify(tx, paper.submittingUserId, {
          type: NotificationType.EDITORIAL_DECISION,
          title: 'Your manuscript has entered production',
          message: `${paper.paperCode} is being prepared for publication.`,
          actionUrl: `/author/papers/${paperId}`,
        });

        return {
          publicationId: publication.id,
          paperStatus: PaperStatus.IN_PRODUCTION,
          doi: publication.doi,
        };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw duplicateDoi();
      throw error;
    }
  }

  // ------------------------------------------------------------------------------------------
  // Metadata editing (only while still in production)
  // ------------------------------------------------------------------------------------------
  public static async update(
    publicationId: string,
    fields: PublicationFields,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    try {
      return await prisma.$transaction(async (tx) => {
        const current = await tx.publication.findUnique({ where: { id: publicationId } });
        if (!current)
          throw new AppError(
            'Publication not found',
            HttpStatus.NOT_FOUND,
            ErrorCode.PUBLICATION_NOT_FOUND,
          );
        if (current.publishedAt) {
          throw new AppError(
            'Metadata of a published article is part of the citation record and can no longer be edited.',
            HttpStatus.CONFLICT,
            ErrorCode.PUBLICATION_STATE_CONFLICT,
          );
        }
        if (fields.doi && fields.doi.toLowerCase() !== current.doi?.toLowerCase()) {
          const taken = await tx.publication.findFirst({
            where: { id: { not: publicationId }, doi: { equals: fields.doi, mode: 'insensitive' } },
            select: { id: true },
          });
          if (taken) throw duplicateDoi();
        }
        const startPage = fields.startPage !== undefined ? fields.startPage : current.startPage;
        const endPage = fields.endPage !== undefined ? fields.endPage : current.endPage;
        if (startPage != null && endPage != null && endPage < startPage) {
          throw new AppError(
            'endPage must be greater than or equal to startPage',
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
          );
        }

        const updated = await tx.publication.update({
          where: { id: publicationId },
          data: legacyColumns(fields),
          include: { paper: paperSelect },
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'PUBLICATION_METADATA_UPDATED',
          entityType: 'Publication',
          entityId: publicationId,
          details: { changes: JSON.parse(JSON.stringify(fields)) } as Prisma.InputJsonValue,
          ...meta,
        });
        return toPublicationDTO(updated);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw duplicateDoi();
      throw error;
    }
  }

  // ------------------------------------------------------------------------------------------
  // IN_PRODUCTION → PUBLISHED
  // ------------------------------------------------------------------------------------------
  public static async publish(
    publicationId: string,
    file: { buffer: Buffer; originalName: string } | undefined,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    if (!file) {
      throw new AppError(
        'The camera-ready PDF (field "cameraReadyPdf") is required.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.NO_MANUSCRIPT_UPLOADED,
      );
    }
    const preliminary = await prisma.publication.findUnique({ where: { id: publicationId } });
    if (!preliminary)
      throw new AppError(
        'Publication not found',
        HttpStatus.NOT_FOUND,
        ErrorCode.PUBLICATION_NOT_FOUND,
      );
    if (preliminary.publishedAt) {
      throw new AppError(
        'This article has already been published.',
        HttpStatus.CONFLICT,
        ErrorCode.PUBLICATION_STATE_CONFLICT,
      );
    }

    const stored = await FileStorageService.saveCameraReady(
      publicationId,
      file.buffer,
      file.originalName,
    );

    try {
      const outcome = await prisma.$transaction(async (tx) => {
        const paper = await PaperStatusService.lock(tx, preliminary.paperId);
        const publication = await tx.publication.findUniqueOrThrow({
          where: { id: publicationId },
        });
        if (publication.publishedAt) {
          throw new AppError(
            'This article has already been published.',
            HttpStatus.CONFLICT,
            ErrorCode.PUBLICATION_STATE_CONFLICT,
          );
        }
        if (paper.status !== PaperStatus.IN_PRODUCTION) {
          throw new AppError(
            `Only papers in production can be published (current status: ${paper.status}).`,
            HttpStatus.CONFLICT,
            ErrorCode.PUBLICATION_GATE_VIOLATION,
          );
        }

        const publishedAt = new Date();
        await PaperStatusService.transition(tx, paper.id, PaperStatus.PUBLISHED, {
          userId: admin.id,
          role: UserRole.ADMIN,
          reason: 'Published to the open-access archive',
          meta,
        });
        const updated = await tx.publication.update({
          where: { id: publicationId },
          data: { cameraReadyFileKey: stored.fileKey, publishedAt },
        });

        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'PUBLICATION_PUBLISHED',
          entityType: 'Publication',
          entityId: publicationId,
          details: {
            paperId: paper.id,
            paperCode: paper.paperCode,
            doi: updated.doi,
            sha256: stored.sha256,
            sizeBytes: stored.sizeBytes,
          },
          ...meta,
        });
        await NotificationService.notify(tx, paper.submittingUserId, {
          type: NotificationType.PAPER_PUBLISHED,
          title: 'Your article has been published',
          message: `"${paper.title}" is now available in the open-access archive.`,
          actionUrl: `/archive/${publicationId}`,
        });

        const author = await tx.user.findUniqueOrThrow({
          where: { id: paper.submittingUserId },
          select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
        });
        return {
          publishedAt,
          doi: updated.doi,
          mail: {
            to: author.email,
            name: personName(author.authorProfile, author.email),
            title: paper.title,
          },
        };
      });

      try {
        await notificationEmails.paperPublished(outcome.mail.to, outcome.mail.name, {
          title: outcome.mail.title,
          doi: outcome.doi,
          archiveUrl: `${env.FRONTEND_URL}/archive/${publicationId}`,
        });
      } catch (error) {
        console.error('Publication email failed:', error);
      }

      return {
        paperStatus: PaperStatus.PUBLISHED,
        publishedAt: outcome.publishedAt.toISOString(),
        doi: outcome.doi,
      };
    } catch (error) {
      await FileStorageService.cleanupFiles(stored.fileKey);
      throw error;
    }
  }

  // ------------------------------------------------------------------------------------------
  // Retraction
  // ------------------------------------------------------------------------------------------
  public static async unpublish(
    publicationId: string,
    reason: string,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    return prisma.$transaction(async (tx) => {
      const publication = await tx.publication.findUnique({
        where: { id: publicationId },
        include: {
          paper: { select: { id: true, paperCode: true, title: true, submittingUserId: true } },
        },
      });
      if (!publication)
        throw new AppError(
          'Publication not found',
          HttpStatus.NOT_FOUND,
          ErrorCode.PUBLICATION_NOT_FOUND,
        );
      if (!publication.publishedAt) {
        throw new AppError(
          'Only published articles can be retracted.',
          HttpStatus.CONFLICT,
          ErrorCode.PUBLICATION_STATE_CONFLICT,
        );
      }
      if (publication.isUnpublished) {
        throw new AppError(
          'This article has already been retracted.',
          HttpStatus.CONFLICT,
          ErrorCode.PUBLICATION_STATE_CONFLICT,
        );
      }

      const now = new Date();
      await tx.publication.update({
        where: { id: publicationId },
        data: { isUnpublished: true, unpublishReason: reason, unpublishedAt: now },
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'PUBLICATION_UNPUBLISHED',
        entityType: 'Publication',
        entityId: publicationId,
        details: {
          paperId: publication.paperId,
          paperCode: publication.paper.paperCode,
          doi: publication.doi,
          reason,
        },
        ...meta,
      });
      await NotificationService.notify(tx, publication.paper.submittingUserId, {
        type: NotificationType.EDITORIAL_DECISION,
        title: 'Your article has been retracted',
        message: `"${publication.paper.title}" was retracted by the editors. Please contact the editorial office.`,
        actionUrl: `/author/papers/${publication.paperId}`,
      });
      return {
        publicationId,
        isUnpublished: true,
        unpublishedAt: now.toISOString(),
        message: 'Article successfully unpublished and marked as retracted.',
      };
    });
  }
}
