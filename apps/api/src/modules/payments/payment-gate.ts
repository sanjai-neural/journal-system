import { NotificationType, PaymentStatus, type Paper, type Prisma } from '@prisma/client';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { formatInr } from '../../utils/money.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';

/**
 * Called for every move into ACCEPTED. The amount is fixed here: a later change of the journal's fee never alters it,
 * and a paper accepted while the journal had no fee is never charged.
 */
export async function requestFeeOnAcceptance(
  tx: Prisma.TransactionClient,
  paper: Paper,
  actor: { userId?: string | null; role: string; meta?: RequestMeta },
): Promise<void> {
  if (!paper.journalId) return; // a conference paper has no journal, so no fee
  const { publicationFeeInr } = await tx.journal.findUniqueOrThrow({
    where: { id: paper.journalId },
    select: { publicationFeeInr: true },
  });
  if (!publicationFeeInr) return;
  if (await tx.paperPayment.findUnique({ where: { paperId: paper.id }, select: { id: true } })) {
    return;
  }

  const payment = await tx.paperPayment.create({
    data: { paperId: paper.id, amountInr: publicationFeeInr },
  });
  await AuditService.record(tx, {
    userId: actor.userId ?? null,
    userRole: actor.role,
    action: 'PAYMENT_REQUESTED',
    entityType: 'PaperPayment',
    entityId: payment.id,
    details: { paperId: paper.id, paperCode: paper.paperCode, amountInr: publicationFeeInr },
    ...actor.meta,
  });
  await NotificationService.notify(tx, paper.submittingUserId, {
    type: NotificationType.PAYMENT_UPDATE,
    title: 'Publication fee due',
    message: `${paper.paperCode} is accepted. Please pay the publication fee of ${formatInr(publicationFeeInr)} so it can be published.`,
    actionUrl: `/author/papers/${paper.id}`,
  });
}

/** The amount still owed for a paper, or null when nothing is owed (no fee, paid or waived). */
export async function unpaidFee(
  client: Prisma.TransactionClient,
  paperId: string,
): Promise<number | null> {
  const payment = await client.paperPayment.findUnique({
    where: { paperId },
    select: { status: true, amountInr: true },
  });
  return payment?.status === PaymentStatus.REQUESTED ? payment.amountInr : null;
}

/** Rule 14: a requested fee must be paid or waived before production. Trigger "trg_guard_paper_fee_settled" backs it. */
export async function assertFeeSettled(
  tx: Prisma.TransactionClient,
  paperId: string,
): Promise<void> {
  const owed = await unpaidFee(tx, paperId);
  if (owed !== null) {
    throw new AppError(
      `The publication fee of ${formatInr(owed)} has not been paid. Wait for the payment, or waive the fee on the paper's page.`,
      HttpStatus.CONFLICT,
      ErrorCode.PAYMENT_REQUIRED,
    );
  }
}
