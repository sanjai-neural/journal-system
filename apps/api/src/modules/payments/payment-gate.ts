import {
  NotificationType,
  PaymentStatus,
  type Paper,
  type PaperPayment,
  type Prisma,
} from '@prisma/client';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { formatInr } from '../../utils/money.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';

interface GateActor {
  userId?: string | null;
  role: string;
  meta?: RequestMeta;
}

/**
 * Called for every move into ACCEPTED. The amount is fixed here: a later change of the journal's fee never alters it,
 * and a paper accepted while the journal had no fee is never charged. A paper accepted again owes what it owed before.
 * Returns true when the fee has been paid already.
 */
export async function requestFeeOnAcceptance(
  tx: Prisma.TransactionClient,
  paper: Paper,
  actor: GateActor,
): Promise<boolean> {
  if (!paper.journalId) return false; // a conference paper has no journal, so no fee
  const earlier = await tx.paperPayment.findUnique({ where: { paperId: paper.id } });
  if (earlier) {
    if (!earlier.cancelledAt) return earlier.status === PaymentStatus.PAID;
    // unpaid: due again; paid meanwhile: the payment counts again and no refund is due
    await tx.paperPayment.update({
      where: { id: earlier.id },
      data: {
        cancelledAt: null,
        ...(earlier.status === PaymentStatus.CANCELLED ? { status: PaymentStatus.REQUESTED } : {}),
      },
    });
    await recordFee(tx, 'PAYMENT_REINSTATED', earlier, paper, actor);
    if (earlier.status === PaymentStatus.CANCELLED) {
      await notifyFeeDue(tx, paper, earlier.amountInr);
    }
    return earlier.status === PaymentStatus.PAID;
  }

  const { publicationFeeInr } = await tx.journal.findUniqueOrThrow({
    where: { id: paper.journalId },
    select: { publicationFeeInr: true },
  });
  if (!publicationFeeInr) return false;

  const payment = await tx.paperPayment.create({
    data: { paperId: paper.id, amountInr: publicationFeeInr },
  });
  await recordFee(tx, 'PAYMENT_REQUESTED', payment, paper, actor);
  await notifyFeeDue(tx, paper, publicationFeeInr);
  return false;
}

/**
 * Called when a paper leaves acceptance (withdrawn, or the decision overridden). An unpaid fee stops being due. A paid
 * one keeps its state, because the money did arrive, and administrators are told that a refund may be due. An approval
 * for automatic publication ends too: a paper accepted again later may have a different final text.
 */
export async function cancelFeeOnLeavingAcceptance(
  tx: Prisma.TransactionClient,
  paper: Paper,
  actor: GateActor,
): Promise<void> {
  // shortcut: its PDF stays in private storage, clean up if withdrawals after approval become common
  await tx.publicationPlan.deleteMany({ where: { paperId: paper.id } });
  const payment = await tx.paperPayment.findUnique({ where: { paperId: paper.id } });
  if (!payment || payment.cancelledAt || payment.status === PaymentStatus.WAIVED) return;
  const paid = payment.status === PaymentStatus.PAID;
  await tx.paperPayment.update({
    where: { id: payment.id },
    data: { cancelledAt: new Date(), ...(paid ? {} : { status: PaymentStatus.CANCELLED }) },
  });
  await recordFee(tx, 'PAYMENT_NO_LONGER_DUE', payment, paper, actor);
  if (paid && !payment.isTest) {
    await notifyRefundDue(tx, paper, payment.amountInr, payment.razorpayPaymentId!);
  }
}

export async function notifyRefundDue(
  tx: Prisma.TransactionClient,
  paper: { id: string; paperCode: string },
  amountInr: number,
  razorpayPaymentId: string,
): Promise<void> {
  await NotificationService.notifyAdmins(tx, {
    type: NotificationType.PAYMENT_UPDATE,
    title: 'A refund may be due',
    message: `${paper.paperCode}: ${formatInr(amountInr)} was paid, but no fee is due for this paper now. If the author should get it back, refund payment ${razorpayPaymentId} in the Razorpay dashboard.`,
    actionUrl: `/admin/papers/${paper.id}`,
  });
}

export async function notifyFeeDue(
  tx: Prisma.TransactionClient,
  paper: { id: string; paperCode: string; submittingUserId: string },
  amountInr: number,
): Promise<void> {
  await NotificationService.notify(tx, paper.submittingUserId, {
    type: NotificationType.PAYMENT_UPDATE,
    title: 'Publication fee due',
    message: `${paper.paperCode} is accepted. Please pay the publication fee of ${formatInr(amountInr)} so it can be published.`,
    actionUrl: `/author/papers/${paper.id}`,
  });
}

async function recordFee(
  tx: Prisma.TransactionClient,
  action: string,
  payment: PaperPayment,
  paper: Paper,
  actor: GateActor,
): Promise<void> {
  await AuditService.record(tx, {
    userId: actor.userId ?? null,
    userRole: actor.role,
    action,
    entityType: 'PaperPayment',
    entityId: payment.id,
    details: {
      paperId: paper.id,
      paperCode: paper.paperCode,
      amountInr: payment.amountInr,
      previousStatus: payment.status,
    },
    ...actor.meta,
  });
}

/** The amount that still holds a paper back, or null when nothing does (no fee, paid or waived). */
export async function unpaidFee(
  client: Prisma.TransactionClient,
  paperId: string,
): Promise<number | null> {
  const payment = await client.paperPayment.findUnique({
    where: { paperId },
    select: { status: true, amountInr: true },
  });
  const settled =
    !payment || payment.status === PaymentStatus.PAID || payment.status === PaymentStatus.WAIVED;
  return settled ? null : payment.amountInr;
}

/** PAID_AWAITING_PUBLICATION means a payment Razorpay confirmed; a waived or missing fee is not one. */
export async function assertFeePaid(tx: Prisma.TransactionClient, paperId: string): Promise<void> {
  const payment = await tx.paperPayment.findUnique({
    where: { paperId },
    select: { status: true },
  });
  if (payment?.status !== PaymentStatus.PAID) {
    throw new AppError(
      'The publication fee of this paper has not been paid.',
      HttpStatus.CONFLICT,
      ErrorCode.PAYMENT_REQUIRED,
    );
  }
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
