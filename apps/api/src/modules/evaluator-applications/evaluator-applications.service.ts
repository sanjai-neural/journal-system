import crypto from 'node:crypto';
import path from 'node:path';
import {
  ApplicationStatus,
  Prisma,
  type EvaluatorApplication,
  type UserRole,
} from '@prisma/client';
import type {
  ApplicationSubmissionResult,
  EvaluatorApplicationDetailDTO,
  EvaluatorApplicationListItemDTO,
  EvaluatorApplicationQueueDTO,
} from '@journal/shared-types';
import { env } from '../../config/env.js';
import { prisma } from '../../db/client.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { MAX_CV_BYTES, type UploadedFileData } from '../../middlewares/file-upload.middleware.js';
import { notificationEmails } from '../../services/email/notification-emails.js';
import { errorMessage } from '../../utils/error-message.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthService } from '../auth/auth.service.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import type { SubmitApplicationInput } from './evaluator-applications.validation.js';

/** A rejected applicant may apply again after this many days. */
export const REAPPLY_COOLDOWN_DAYS = 90;

/**
 * Identical for every well-formed submission, whatever happened to it. The response must never reveal whether an
 * address already has an account, a pending application, a recent rejection or an open invitation.
 */
export const APPLICATION_ACCEPTED_MESSAGE =
  'Thank you. Your application has been received. If this is a new application you will receive a confirmation e-mail shortly.';

const APPROVAL_NOTE =
  'Thank you for applying to join our reviewer panel. The editors have approved your application, and this is your personal invitation to activate your reviewer account.';

const ENTITY = 'EvaluatorApplication';

type ApplicationWithRelations = EvaluatorApplication & {
  reviewedBy: { authorProfile: { firstName: string; lastName: string } | null } | null;
  invitation: { expiresAt: Date; usedAt: Date | null } | null;
};

const iso = (date: Date | null): string | null => (date ? date.toISOString() : null);

export function toListItem(a: EvaluatorApplication): EvaluatorApplicationListItemDTO {
  return {
    id: a.id,
    firstName: a.firstName,
    lastName: a.lastName,
    email: a.email,
    affiliation: a.affiliation,
    discipline: a.discipline,
    keywords: a.keywords,
    status: a.status,
    createdAt: a.createdAt.toISOString(),
    reviewedAt: iso(a.reviewedAt),
  };
}

/** Never exposes the storage key (Rule 17) or the submitter's IP address. */
export function toDetail(a: ApplicationWithRelations): EvaluatorApplicationDetailDTO {
  const invitation = a.invitation
    ? {
        status: (a.invitation.usedAt
          ? 'ACCEPTED'
          : a.invitation.expiresAt.getTime() <= Date.now()
            ? 'EXPIRED'
            : 'PENDING') as 'PENDING' | 'ACCEPTED' | 'EXPIRED',
        expiresAt: a.invitation.expiresAt.toISOString(),
        usedAt: iso(a.invitation.usedAt),
      }
    : null;
  const profile = a.reviewedBy?.authorProfile;
  return {
    ...toListItem(a),
    orcid: a.orcid,
    conflictDeclaration: a.conflictDeclaration,
    declaredAt: a.declaredAt.toISOString(),
    cvFileName: a.cvFileName,
    cvFileSizeBytes: a.cvFileSizeBytes,
    hasPhoto: a.photoFileKey !== null,
    reviewerNotes: a.reviewerNotes,
    reviewedBy: profile ? { firstName: profile.firstName, lastName: profile.lastName } : null,
    invitation,
  };
}

const withRelations = {
  reviewedBy: { select: { authorProfile: { select: { firstName: true, lastName: true } } } },
  invitation: { select: { expiresAt: true, usedAt: true } },
} satisfies Prisma.EvaluatorApplicationInclude;

const isUniqueViolation = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** Stored display name only: no path separators, control characters or markup. */
const safeFileName = (name: string): string => {
  // drop control characters, then path separators and shell/markup-significant characters
  const printable = [...name]
    .filter((ch) => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) !== 0x7f)
    .join('');
  return (
    printable
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim()
      .slice(-120) || 'cv'
  );
};

export class EvaluatorApplicationsService {
  // ------------------------------------------------------------------ public submission

  /**
   * Accepts a public application.
   *
   * Order matters for privacy: the CV and photo are inspected (type, size, malware) and the queue ceiling is checked BEFORE
   * anything that depends on the e-mail address, so an attacker cannot tell known from unknown addresses by
   * submitting a deliberately broken request. Known addresses are then dropped silently with the same answer.
   */
  public static async submit(
    input: SubmitApplicationInput,
    cv: UploadedFileData,
    photo: UploadedFileData,
    meta: RequestMeta,
  ): Promise<ApplicationSubmissionResult> {
    const accepted = { message: APPLICATION_ACCEPTED_MESSAGE };

    // Honeypot: a hidden field only automated clients fill in. Pretend success, store nothing.
    if (input.website && input.website.trim() !== '') return accepted;

    const inspected = await FileStorageService.inspectApplicationCv(
      cv.buffer,
      cv.originalName,
      MAX_CV_BYTES,
    );
    const inspectedPhoto = await FileStorageService.inspectPhoto(photo.buffer);

    const open = await prisma.evaluatorApplication.count({
      where: { status: ApplicationStatus.PENDING },
    });
    if (open >= env.MAX_PENDING_APPLICATIONS) {
      throw new AppError(
        'Applications are temporarily closed. Please try again later.',
        HttpStatus.SERVICE_UNAVAILABLE,
        ErrorCode.APPLICATIONS_CLOSED,
      );
    }

    if (await this.isKnownAddress(input.email)) return accepted;

    const id = crypto.randomUUID();
    const { fileKey } = await FileStorageService.saveApplicationCv(id, cv.buffer, inspected.type);
    const photoFileKey = await FileStorageService.savePhoto(
      path.join('applications', id),
      inspectedPhoto,
    );
    // de-duplicate case-insensitively, keeping the first spelling the applicant used
    const seen = new Set<string>();
    const keywords = input.keywords.filter((k) => {
      const key = k.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    try {
      await prisma.$transaction(async (tx) => {
        await tx.evaluatorApplication.create({
          data: {
            id,
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email,
            affiliation: input.affiliation,
            discipline: input.discipline,
            keywords,
            orcid: input.orcid ?? null,
            cvFileKey: fileKey,
            cvFileName: safeFileName(cv.originalName),
            cvFileSizeBytes: inspected.sizeBytes,
            cvChecksum: inspected.sha256,
            photoFileKey,
            conflictDeclaration: true,
            submittedFromIp: meta.ipAddress?.slice(0, 45) ?? null,
          },
        });
        await AuditService.record(tx, {
          userRole: 'ANONYMOUS',
          action: 'EVALUATOR_APPLICATION_SUBMITTED',
          entityType: ENTITY,
          entityId: id,
          details: {
            discipline: input.discipline,
            keywordCount: keywords.length,
            cvBytes: inspected.sizeBytes,
          },
          ...meta,
        });
      });
    } catch (err) {
      await FileStorageService.removeApplicationFiles(id);
      // A concurrent identical submission won the race for the "one open application per address" index.
      if (isUniqueViolation(err)) return accepted;
      throw err;
    }

    // Confirmation goes out after the commit and never blocks or fails the submission.
    void this.sendConfirmation(id, input.email, input.firstName);
    return accepted;
  }

  /** True when the address already has an account, an open or approved application, or a recent rejection. */
  private static async isKnownAddress(email: string): Promise<boolean> {
    const cooldownStart = new Date(Date.now() - REAPPLY_COOLDOWN_DAYS * 24 * 60 * 60 * 1000);
    const [account, application] = await Promise.all([
      prisma.user.findUnique({ where: { email }, select: { id: true } }),
      prisma.evaluatorApplication.findFirst({
        where: {
          email,
          OR: [
            { status: { in: [ApplicationStatus.PENDING, ApplicationStatus.APPROVED] } },
            { status: ApplicationStatus.REJECTED, reviewedAt: { gt: cooldownStart } },
          ],
        },
        select: { id: true },
      }),
    ]);
    return account !== null || application !== null;
  }

  private static async sendConfirmation(
    id: string,
    email: string,
    firstName: string,
  ): Promise<void> {
    await this.sendAndAuditFailure(id, 'RECEIVED', () =>
      notificationEmails.evaluatorApplicationReceived(email, firstName),
    );
  }

  private static async sendAndAuditFailure(
    id: string,
    kind: 'RECEIVED' | 'DECLINED',
    send: () => Promise<{ success: boolean; error?: string }>,
  ): Promise<boolean> {
    try {
      const result = await send();
      if (!result.success) throw new Error(result.error ?? 'E-mail provider rejected the message');
      return true;
    } catch (err) {
      await AuditService.record(prisma, {
        userRole: 'SYSTEM',
        action: 'EVALUATOR_APPLICATION_EMAIL_FAILED',
        entityType: ENTITY,
        entityId: id,
        details: { kind, reason: errorMessage(err, 'E-mail dispatch failed') },
      }).catch(() => undefined);
      return false;
    }
  }

  // ------------------------------------------------------------------ admin queue

  public static async list(query: {
    status?: ApplicationStatus;
    q?: string;
    page: number;
    pageSize: number;
  }): Promise<{ data: EvaluatorApplicationQueueDTO; meta: ReturnType<typeof buildPageMeta> }> {
    const search = query.q?.trim();
    const where: Prisma.EvaluatorApplicationWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { affiliation: { contains: search, mode: 'insensitive' } },
              { discipline: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [total, items, grouped] = await Promise.all([
      prisma.evaluatorApplication.count({ where }),
      prisma.evaluatorApplication.findMany({
        where,
        // the open queue is worked first-in-first-out; history is shown newest first
        // `id` is a deterministic tie-breaker so pages never repeat or skip rows created in the same millisecond
        orderBy: [
          { createdAt: query.status === ApplicationStatus.PENDING ? 'asc' : 'desc' },
          { id: 'asc' },
        ],
        skip,
        take,
      }),
      prisma.evaluatorApplication.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
    for (const row of grouped) counts[row.status] = row._count._all;
    return {
      data: { items: items.map(toListItem), counts },
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  public static async getById(id: string): Promise<EvaluatorApplicationDetailDTO> {
    const application = await prisma.evaluatorApplication.findUnique({
      where: { id },
      include: withRelations,
    });
    if (!application) throw this.notFound();
    return toDetail(application);
  }

  /** Streams the CV only to an administrator; every download is audited. */
  public static async downloadCv(
    id: string,
    admin: { id: string; role: UserRole },
    meta: RequestMeta,
  ): Promise<{ filePath: string; mimeType: string; fileName: string }> {
    const application = await prisma.evaluatorApplication.findUnique({ where: { id } });
    if (!application) throw this.notFound();
    await AuditService.record(prisma, {
      userId: admin.id,
      userRole: admin.role,
      action: 'EVALUATOR_APPLICATION_CV_DOWNLOADED',
      entityType: ENTITY,
      entityId: id,
      details: { cvFileName: application.cvFileName },
      ...meta,
    });
    const isDocx = application.cvFileKey.endsWith('.docx');
    return {
      filePath: FileStorageService.getAbsolutePath(application.cvFileKey),
      mimeType: isDocx
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf',
      fileName:
        `application-${application.lastName}-${application.id.slice(0, 8)}.${isDocx ? 'docx' : 'pdf'}`.replace(
          /[^A-Za-z0-9._-]+/g,
          '_',
        ),
    };
  }

  /** The applicant's photo, for administrators only (the caller is the admin router). */
  public static async photoFile(id: string) {
    const row = await prisma.evaluatorApplication.findUnique({
      where: { id },
      select: { photoFileKey: true },
    });
    if (!row) throw this.notFound();
    if (!row.photoFileKey) {
      throw new AppError('No profile photo.', HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND);
    }
    const ext = path.extname(row.photoFileKey).slice(1);
    return {
      absolutePath: FileStorageService.getAbsolutePath(row.photoFileKey),
      mimeType: ext === 'jpg' ? 'image/jpeg' : `image/${ext}`,
      fileName: `applicant-photo.${ext}`,
    };
  }

  /**
   * Approve = create the normal single-use evaluator invitation and e-mail it. Everything runs under a row lock on the
   * application, so two admins approving at once cannot both create invitations (the second would silently revoke the
   * first). If the invitation cannot be created or delivered the application stays PENDING.
   */
  public static async approve(
    id: string,
    admin: { id: string; role: UserRole },
    notes: string | undefined,
    meta: RequestMeta,
  ): Promise<EvaluatorApplicationDetailDTO> {
    const decided = await prisma.$transaction(
      async (tx) => {
        const application = await this.lockPending(tx, id);
        const invitation = await AuthService.inviteEvaluator(
          { email: application.email, discipline: application.discipline, message: APPROVAL_NOTE },
          { id: admin.id, role: admin.role },
          meta,
          { recipientName: `${application.firstName} ${application.lastName}` },
        );
        const updated = await tx.evaluatorApplication.update({
          where: { id },
          data: {
            status: ApplicationStatus.APPROVED,
            reviewedById: admin.id,
            reviewedAt: new Date(),
            reviewerNotes: notes ?? null,
            invitationId: invitation.invitationId,
          },
          include: withRelations,
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: admin.role,
          action: 'EVALUATOR_APPLICATION_APPROVED',
          entityType: ENTITY,
          entityId: id,
          details: { invitationId: invitation.invitationId, hasNotes: Boolean(notes) },
          ...meta,
        });
        return updated;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    return toDetail(decided);
  }

  /** Reject = record the decision, then send a polite, notes-free e-mail. Internal notes are never e-mailed. */
  public static async reject(
    id: string,
    admin: { id: string; role: UserRole },
    notes: string,
    meta: RequestMeta,
  ): Promise<EvaluatorApplicationDetailDTO> {
    const decided = await prisma.$transaction(async (tx) => {
      await this.lockPending(tx, id);
      const updated = await tx.evaluatorApplication.update({
        where: { id },
        data: {
          status: ApplicationStatus.REJECTED,
          reviewedById: admin.id,
          reviewedAt: new Date(),
          reviewerNotes: notes,
        },
        include: withRelations,
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: admin.role,
        action: 'EVALUATOR_APPLICATION_REJECTED',
        entityType: ENTITY,
        entityId: id,
        details: { hasNotes: true },
        ...meta,
      });
      return updated;
    });

    await this.sendAndAuditFailure(id, 'DECLINED', () =>
      notificationEmails.evaluatorApplicationDeclined(decided.email, decided.firstName),
    );
    return toDetail(decided);
  }

  /** Locks the application row and proves it is still undecided. */
  private static async lockPending(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<EvaluatorApplication> {
    const rows = await tx.$queryRaw<{ status: ApplicationStatus }[]>`
      SELECT "status" FROM "EvaluatorApplication" WHERE "id" = ${id} FOR UPDATE`;
    if (rows.length === 0) throw this.notFound();
    if (rows[0].status !== ApplicationStatus.PENDING) {
      throw new AppError(
        `This application has already been ${rows[0].status.toLowerCase()}.`,
        HttpStatus.CONFLICT,
        ErrorCode.APPLICATION_ALREADY_DECIDED,
      );
    }
    return tx.evaluatorApplication.findUniqueOrThrow({ where: { id } });
  }

  private static notFound(): AppError {
    return new AppError(
      'Application not found.',
      HttpStatus.NOT_FOUND,
      ErrorCode.APPLICATION_NOT_FOUND,
    );
  }
}
