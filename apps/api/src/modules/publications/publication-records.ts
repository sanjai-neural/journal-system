import { NotificationType, PaperStatus, Prisma, UserRole, type Paper } from '@prisma/client';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';

export interface RecordFields {
  doi?: string | null;
  articleNumber?: string | null;
  startPage?: number | null;
  endPage?: number | null;
}

/** An administrator, or the system publishing what one approved beforehand (automatic publication). */
export interface PublicationActor {
  id: string | null;
  role?: string;
}

export const duplicateDoi = () =>
  new AppError(
    'This DOI is already assigned to another publication.',
    HttpStatus.CONFLICT,
    ErrorCode.DOI_CONFLICT,
  );

/**
 * The ONE way a publication record comes to exist: ACCEPTED or PAID_AWAITING_PUBLICATION → IN_PRODUCTION (Rule 14, also enforced by database
 * triggers), with its audit entry and the author's notification. The caller holds the paper lock.
 */
export async function createPublicationRecord(
  tx: Prisma.TransactionClient,
  paper: Paper,
  fields: RecordFields,
  admin: PublicationActor,
  meta: RequestMeta = {},
) {
  if (
    paper.status !== PaperStatus.ACCEPTED &&
    paper.status !== PaperStatus.PAID_AWAITING_PUBLICATION
  ) {
    throw new AppError(
      `Only papers with an official ACCEPTED status can enter production (current status: ${paper.status}).`,
      HttpStatus.CONFLICT,
      ErrorCode.PUBLICATION_GATE_VIOLATION,
    );
  }
  const existing = await tx.publication.findUnique({
    where: { paperId: paper.id },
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

  await PaperStatusService.transition(tx, paper.id, PaperStatus.IN_PRODUCTION, {
    userId: admin.id,
    role: admin.role ?? UserRole.ADMIN,
    reason: 'Accepted paper moved to production',
    meta,
  });
  const publication = await tx.publication.create({
    data: {
      paperId: paper.id,
      doi: fields.doi ?? null,
      articleNumber: fields.articleNumber ?? null,
      startPage: fields.startPage ?? null,
      endPage: fields.endPage ?? null,
    },
  });

  await AuditService.record(tx, {
    userId: admin.id,
    userRole: admin.role ?? UserRole.ADMIN,
    action: 'PUBLICATION_CREATED',
    entityType: 'Publication',
    entityId: publication.id,
    details: { paperId: paper.id, paperCode: paper.paperCode, doi: publication.doi },
    ...meta,
  });
  await NotificationService.notify(tx, paper.submittingUserId, {
    type: NotificationType.EDITORIAL_DECISION,
    title: 'Your manuscript has entered production',
    message: `${paper.paperCode} is being prepared for publication.`,
    actionUrl: `/author/papers/${paper.id}`,
  });
  return publication;
}
