import {
  IssueStatus,
  NotificationType,
  PaperStatus,
  Prisma,
  SubmissionTarget,
  UserRole,
} from '@prisma/client';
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
import { assertJournalWorkflow } from '../papers/conference-guard.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import { personName } from '../assignments/review-round.service.js';
import { notificationEmails } from '../../services/email/notification-emails.js';
import {
  assertContentsEditable,
  bumpIssue,
  conflict,
  lockIssue,
  type LockedIssue,
} from '../archive/common.js';
import {
  ContentsService,
  placeInIssue,
  recordPlacementAudit,
  takeOutOfIssue,
} from '../archive/contents.service.js';
import { countPdfPages } from '../archive/pdf-pages.js';
import { isIssueReleased, isPublicRecord } from '../archive/visibility.js';
import {
  createPublicationRecord,
  duplicateDoi,
  type PublicationActor,
  type RecordFields,
} from './publication-records.js';

interface Actor {
  id: string;
}

interface CreateFields extends RecordFields {
  issueId?: string | null;
}

interface UpdateFields extends CreateFields {
  expectedUpdatedAt?: string;
}

interface Upload {
  buffer: Buffer;
  originalName: string;
}

const publicationInclude = {
  paper: { select: { paperCode: true, title: true, status: true, reviewPath: true } },
  issue: {
    select: { status: true, releasedAt: true, number: true, volume: { select: { number: true } } },
  },
} satisfies Prisma.PublicationInclude;

type PublicationRecord = Prisma.PublicationGetPayload<{ include: typeof publicationInclude }>;

export const publicationState = (p: {
  publishedAt: Date | null;
  isUnpublished: boolean;
}): PublicationState =>
  p.isUnpublished ? 'RETRACTED' : p.publishedAt ? 'PUBLISHED' : 'IN_PRODUCTION';

export const toPublicationDTO = (p: PublicationRecord): PublicationDTO => ({
  id: p.id,
  paperId: p.paperId,
  paperCode: p.paper.paperCode,
  title: p.paper.title,
  paperStatus: p.paper.status,
  reviewPath: p.paper.reviewPath,
  doi: p.doi,
  issueId: p.issueId,
  issueStatus: p.issue?.status ?? null,
  volume: p.issue?.volume.number ?? null,
  issue: p.issue?.number ?? null,
  orderInIssue: p.orderInIssue,
  isOnlineFirst: p.isOnlineFirst,
  isPublic: isPublicRecord(p),
  articleNumber: p.articleNumber,
  startPage: p.startPage,
  endPage: p.endPage,
  hasCameraReadyFile: Boolean(p.cameraReadyFileKey),
  cameraReadyPageCount: p.cameraReadyPageCount,
  state: publicationState(p),
  publishedAt: p.publishedAt?.toISOString() ?? null,
  isUnpublished: p.isUnpublished,
  unpublishReason: p.unpublishReason,
  unpublishedAt: p.unpublishedAt?.toISOString() ?? null,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

const notFound = () =>
  new AppError('Publication not found', HttpStatus.NOT_FOUND, ErrorCode.PUBLICATION_NOT_FOUND);
const stateConflict = (message: string) => conflict(message, ErrorCode.PUBLICATION_STATE_CONFLICT);
const stale = () =>
  conflict(
    'This publication was changed by someone else. Reload and try again.',
    ErrorCode.STALE_VERSION,
  );
const mapUniqueDoi = (error: unknown): unknown =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002' &&
  JSON.stringify(error.meta ?? {}).includes('doi')
    ? duplicateDoi()
    : error;

export class PublicationsService {
  // ------------------------------------------------------------------------------------------
  // Queries
  // ------------------------------------------------------------------------------------------
  public static async productionQueue(): Promise<ProductionQueueItemDTO[]> {
    // Belt-and-braces: a conference paper never reaches ACCEPTED/IN_PRODUCTION in this phase (guarded
    // elsewhere), but the filter keeps this queue's numbers independent of that guard holding (AGENTS.md §3.4).
    const papers = await prisma.paper.findMany({
      where: {
        status: {
          in: [
            PaperStatus.ACCEPTED,
            PaperStatus.PAID_AWAITING_PUBLICATION,
            PaperStatus.IN_PRODUCTION,
          ],
        },
        submissionTarget: SubmissionTarget.JOURNAL,
      },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      include: {
        authors: { orderBy: { authorOrder: 'asc' }, select: { lastName: true } },
        publication: { select: { id: true } },
        payment: { select: { status: true } },
        decisions: { where: { isCurrent: true }, select: { renderedAt: true }, take: 1 },
      },
    });
    return papers.map((p) => ({
      paperId: p.id,
      paperCode: p.paperCode,
      title: p.title,
      status: p.status,
      authorsLabel: p.authors.map((a) => a.lastName).join(', '),
      reviewPath: p.reviewPath,
      publicationId: p.publication?.id ?? null,
      decidedAt: p.decisions[0]?.renderedAt.toISOString() ?? null,
      feeUnpaid: p.payment?.status === 'REQUESTED',
    }));
  }

  public static async list(query: {
    page: number;
    pageSize: number;
    state?: PublicationState;
    volume?: number;
    issue?: number;
    issueId?: string;
  }) {
    const where: Prisma.PublicationWhereInput = {
      paper: { submissionTarget: SubmissionTarget.JOURNAL },
      ...(query.volume || query.issue
        ? {
            issue: {
              is: {
                number: query.issue,
                ...(query.volume ? { volume: { number: query.volume } } : {}),
              },
            },
          }
        : {}),
      ...(query.issueId ? { issueId: query.issueId } : {}),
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
        include: publicationInclude,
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
      include: publicationInclude,
    });
    if (!row) throw notFound();
    return toPublicationDTO(row);
  }

  /**
   * Runs `work` with the publication's rows locked in the one order used everywhere: issues (by id), then the paper.
   * If the article moved between issues while we waited for the locks, the caller's view is stale.
   */
  private static async withLocked<T>(
    publicationId: string,
    otherIssueId: string | null | undefined,
    work: (
      tx: Prisma.TransactionClient,
      locked: {
        publication: Prisma.PublicationGetPayload<object>;
        paper: Awaited<ReturnType<typeof PaperStatusService.lock>>;
        issues: Map<string, LockedIssue>;
        current: LockedIssue | null;
      },
    ) => Promise<T>,
  ): Promise<T> {
    const preliminary = await prisma.publication.findUnique({
      where: { id: publicationId },
      select: { issueId: true, paperId: true },
    });
    if (!preliminary) throw notFound();
    return prisma.$transaction(
      async (tx) => {
        const issues = new Map<string, LockedIssue>();
        const ids = [preliminary.issueId, otherIssueId].filter((id): id is string => Boolean(id));
        for (const id of [...new Set(ids)].sort()) issues.set(id, await lockIssue(tx, id));
        const paper = await PaperStatusService.lock(tx, preliminary.paperId);
        assertJournalWorkflow(paper);
        const publication = await tx.publication.findUniqueOrThrow({
          where: { id: publicationId },
        });
        if (publication.issueId !== preliminary.issueId) throw stale();
        const current = publication.issueId ? issues.get(publication.issueId)! : null;
        return work(tx, { publication, paper, issues, current });
      },
      { timeout: 30_000 },
    );
  }

  /** A scheduled issue is locked; its articles cannot be edited until it is unscheduled. */
  private static assertIssueNotScheduled(issue: { status: IssueStatus } | null): void {
    if (issue?.status === IssueStatus.SCHEDULED) {
      throw conflict(
        'This article is in a scheduled issue, which is locked. Unschedule the issue first.',
        ErrorCode.ISSUE_STATE_CONFLICT,
      );
    }
  }

  // ------------------------------------------------------------------------------------------
  // ACCEPTED → IN_PRODUCTION (Rule 14 gate)
  // ------------------------------------------------------------------------------------------
  public static async moveToProduction(
    paperId: string,
    fields: CreateFields,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    const { issueId, ...record } = fields;
    try {
      return await prisma.$transaction(async (tx) => {
        const issue = issueId ? await lockIssue(tx, issueId) : null;
        if (issue) assertContentsEditable(issue);
        const paper = await PaperStatusService.lock(tx, paperId);
        assertJournalWorkflow(paper);
        const publication = await createPublicationRecord(tx, paper, record, admin, meta);
        if (issue) {
          await placeInIssue(tx, issue, publication, paper.paperCode, admin, meta);
          await recordPlacementAudit(tx, paper, issueId!, admin, meta);
        }
        return {
          publicationId: publication.id,
          paperStatus: PaperStatus.IN_PRODUCTION,
          doi: publication.doi,
        };
      });
    } catch (error) {
      throw mapUniqueDoi(error);
    }
  }

  // ------------------------------------------------------------------------------------------
  // Metadata editing (only while still in production)
  // ------------------------------------------------------------------------------------------
  public static async update(
    publicationId: string,
    input: UpdateFields,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    const { expectedUpdatedAt, issueId, ...fields } = input;
    try {
      await this.withLocked(
        publicationId,
        issueId,
        async (tx, { publication, paper, issues, current }) => {
          if (publication.publishedAt) {
            throw stateConflict(
              'Metadata of a published article is part of the citation record and can no longer be edited.',
            );
          }
          if (expectedUpdatedAt && publication.updatedAt.toISOString() !== expectedUpdatedAt) {
            throw stale();
          }
          this.assertIssueNotScheduled(current);
          if (fields.doi && fields.doi.toLowerCase() !== publication.doi?.toLowerCase()) {
            const taken = await tx.publication.findFirst({
              where: {
                id: { not: publicationId },
                doi: { equals: fields.doi, mode: 'insensitive' },
              },
              select: { id: true },
            });
            if (taken) throw duplicateDoi();
          }
          const startPage =
            fields.startPage !== undefined ? fields.startPage : publication.startPage;
          const endPage = fields.endPage !== undefined ? fields.endPage : publication.endPage;
          if (startPage != null && endPage != null && endPage < startPage) {
            throw new AppError(
              'endPage must be greater than or equal to startPage',
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
            );
          }

          const moving = issueId !== undefined && issueId !== publication.issueId;
          if (moving) {
            const target = issueId ? issues.get(issueId)! : null;
            if (target) assertContentsEditable(target);
            if (current) {
              assertContentsEditable(current);
              await takeOutOfIssue(tx, current, publicationId, paper.paperCode, admin, meta);
            }
            if (target) {
              await placeInIssue(
                tx,
                target,
                { id: publicationId, issueId: null },
                paper.paperCode,
                admin,
                meta,
              );
            }
          }
          if (Object.keys(fields).length > 0) {
            await tx.publication.update({ where: { id: publicationId }, data: fields });
            if (current && !moving) await bumpIssue(tx, current.id);
          }
          await AuditService.record(tx, {
            userId: admin.id,
            userRole: UserRole.ADMIN,
            action: 'PUBLICATION_METADATA_UPDATED',
            entityType: 'Publication',
            entityId: publicationId,
            details: {
              changes: JSON.parse(JSON.stringify({ ...fields, ...(moving ? { issueId } : {}) })),
            } as Prisma.InputJsonValue,
            ...meta,
          });
        },
      );
    } catch (error) {
      throw mapUniqueDoi(error);
    }
    return this.get(publicationId);
  }

  /** Puts an article that is in no issue (including a published Online First one) into a draft or open issue. */
  public static async assignIssue(
    publicationId: string,
    input: { issueId: string; expectedVersion: number },
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<PublicationDTO> {
    const publication = await prisma.publication.findUnique({
      where: { id: publicationId },
      select: { paperId: true },
    });
    if (!publication) throw notFound();
    await ContentsService.add(
      input.issueId,
      { paperId: publication.paperId, expectedVersion: input.expectedVersion },
      admin,
      meta,
    );
    return this.get(publicationId);
  }

  // ------------------------------------------------------------------------------------------
  // Camera-ready PDF without publishing (an issue needs it before it can be released)
  // ------------------------------------------------------------------------------------------
  public static async uploadCameraReady(
    publicationId: string,
    file: Upload | undefined,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<PublicationDTO> {
    if (!file) throw this.missingFile();
    if (!(await prisma.publication.findUnique({ where: { id: publicationId } }))) throw notFound();
    const stored = await FileStorageService.saveCameraReady(
      publicationId,
      file.buffer,
      file.originalName,
    );
    const pageCount = await countPdfPages(file.buffer);
    let replaced: string | null = null;
    try {
      await this.withLocked(publicationId, null, async (tx, { publication, current }) => {
        if (publication.publishedAt) {
          throw stateConflict(
            'The full text of a published article is part of the citation record and cannot be replaced.',
          );
        }
        this.assertIssueNotScheduled(current);
        replaced = publication.cameraReadyFileKey;
        await tx.publication.update({
          where: { id: publicationId },
          data: { cameraReadyFileKey: stored.fileKey, cameraReadyPageCount: pageCount },
        });
        if (current) await bumpIssue(tx, current.id);
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'PUBLICATION_CAMERA_READY_UPLOADED',
          entityType: 'Publication',
          entityId: publicationId,
          details: {
            sha256: stored.sha256,
            sizeBytes: stored.sizeBytes,
            pageCount,
            replacedEarlierFile: Boolean(replaced),
          },
          ...meta,
        });
      });
    } catch (error) {
      await FileStorageService.cleanupFiles(stored.fileKey);
      throw error;
    }
    await FileStorageService.cleanupFiles(replaced);
    return this.get(publicationId);
  }

  private static missingFile() {
    return new AppError(
      'The camera-ready PDF (field "cameraReadyPdf") is required.',
      HttpStatus.BAD_REQUEST,
      ErrorCode.NO_MANUSCRIPT_UPLOADED,
    );
  }

  // ------------------------------------------------------------------------------------------
  // IN_PRODUCTION → PUBLISHED: one article, now
  // ------------------------------------------------------------------------------------------
  /**
   * `publish`: an article with no issue becomes Online First; an article of a released issue appears in it; an article
   * waiting in an unreleased issue is refused (fail closed: it is published when the issue is released).
   * `online-first`: publishes ahead of the article's issue, deliberately.
   */
  public static async publish(
    publicationId: string,
    file: Upload | undefined,
    admin: PublicationActor,
    meta: RequestMeta = {},
    mode: 'publish' | 'online-first' = 'publish',
  ) {
    if (!file && mode === 'publish') throw this.missingFile();
    const preliminary = await prisma.publication.findUnique({ where: { id: publicationId } });
    if (!preliminary) throw notFound();
    if (preliminary.publishedAt) throw stateConflict('This article has already been published.');
    if (!file && !preliminary.cameraReadyFileKey) throw this.missingFile();

    const stored = file
      ? await FileStorageService.saveCameraReady(publicationId, file.buffer, file.originalName)
      : null;
    const pageCount = file ? await countPdfPages(file.buffer) : undefined;
    let replaced: string | null = null;

    try {
      const outcome = await this.withLocked(
        publicationId,
        null,
        async (tx, { publication, paper, current }) => {
          if (publication.publishedAt) {
            throw stateConflict('This article has already been published.');
          }
          const released = isIssueReleased(current);
          if (current && !released) {
            if (mode === 'publish') {
              throw conflict(
                `This article is waiting in Volume ${current.volume.number}, Issue ${current.number}, which is not released. It is published when the issue is released; to publish it earlier, publish it as Online First.`,
                ErrorCode.ISSUE_NOT_RELEASED,
              );
            }
            this.assertIssueNotScheduled(current);
          }
          if (released && mode === 'online-first') {
            throw stateConflict(
              'This article belongs to a released issue: publish it there, not as Online First.',
            );
          }
          if (paper.status !== PaperStatus.IN_PRODUCTION) {
            throw new AppError(
              `Only papers in production can be published (current status: ${paper.status}).`,
              HttpStatus.CONFLICT,
              ErrorCode.PUBLICATION_GATE_VIOLATION,
            );
          }
          const fileKey = stored?.fileKey ?? publication.cameraReadyFileKey;
          if (!fileKey) throw this.missingFile();

          const publishedAt = new Date();
          const onlineFirst = !released;
          await PaperStatusService.transition(tx, paper.id, PaperStatus.PUBLISHED, {
            userId: admin.id,
            role: admin.role ?? UserRole.ADMIN,
            reason: onlineFirst
              ? 'Published Online First in the open-access archive'
              : 'Published to the open-access archive',
            meta,
          });
          if (stored) replaced = publication.cameraReadyFileKey;
          const updated = await tx.publication.update({
            where: { id: publicationId },
            data: {
              cameraReadyFileKey: fileKey,
              ...(pageCount !== undefined ? { cameraReadyPageCount: pageCount } : {}),
              publishedAt,
              isOnlineFirst: onlineFirst,
            },
          });
          if (current) await bumpIssue(tx, current.id);

          await AuditService.record(tx, {
            userId: admin.id,
            userRole: admin.role ?? UserRole.ADMIN,
            action: 'PUBLICATION_PUBLISHED',
            entityType: 'Publication',
            entityId: publicationId,
            details: {
              paperId: paper.id,
              paperCode: paper.paperCode,
              doi: updated.doi,
              onlineFirst,
              ...(stored ? { sha256: stored.sha256, sizeBytes: stored.sizeBytes } : {}),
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
            onlineFirst,
            doi: updated.doi,
            mail: {
              to: author.email,
              name: personName(author.authorProfile, author.email),
              title: paper.title,
            },
          };
        },
      );
      await FileStorageService.cleanupFiles(replaced);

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
        isOnlineFirst: outcome.onlineFirst,
        doi: outcome.doi,
      };
    } catch (error) {
      await FileStorageService.cleanupFiles(stored?.fileKey);
      throw error;
    }
  }

  // ------------------------------------------------------------------------------------------
  // Retraction: the article keeps its place; the public sees a notice and no full text
  // ------------------------------------------------------------------------------------------
  public static async unpublish(
    publicationId: string,
    reason: string,
    admin: Actor,
    meta: RequestMeta = {},
  ) {
    return this.withLocked(publicationId, null, async (tx, { publication, paper, current }) => {
      if (!publication.publishedAt) {
        throw stateConflict('Only published articles can be retracted.');
      }
      if (publication.isUnpublished) {
        throw stateConflict('This article has already been retracted.');
      }

      const now = new Date();
      await tx.publication.update({
        where: { id: publicationId },
        data: { isUnpublished: true, unpublishReason: reason, unpublishedAt: now },
      });
      if (current) await bumpIssue(tx, current.id);
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'PUBLICATION_UNPUBLISHED',
        entityType: 'Publication',
        entityId: publicationId,
        details: {
          paperId: publication.paperId,
          paperCode: paper.paperCode,
          doi: publication.doi,
          reason,
        },
        ...meta,
      });
      await NotificationService.notify(tx, paper.submittingUserId, {
        type: NotificationType.EDITORIAL_DECISION,
        title: 'Your article has been retracted',
        message: `"${paper.title}" was retracted by the editors. Please contact the editorial office.`,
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
