import { randomUUID } from 'node:crypto';
import {
  NotificationType,
  PaperStatus,
  PaymentMode,
  PaymentStatus,
  UserRole,
  type PaperPayment,
  type PaymentOrder,
  type Prisma,
} from '@prisma/client';
import type {
  AdminPaymentDTO,
  AdminPaymentListItemDTO,
  AuthorPaymentDTO,
  CheckoutDTO,
  PaperPaymentDTO,
} from '@journal/shared-types';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { prisma } from '../../db/client.js';
import { logger } from '../../logger.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { formatInr } from '../../utils/money.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { ConflictService } from '../assignments/conflict.service.js';
import { personName } from '../assignments/review-round.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { assertJournalWorkflow } from '../papers/conference-guard.js';
import { AutomaticPublicationService } from '../publications/automatic-publication.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { loadKeys, readControls, shareControls } from './payment-config.js';
import { notifyRefundDue } from './payment-gate.js';
import { razorpayFor, signatureMatches } from './razorpay.client.js';

const stateConflict = (message: string) =>
  new AppError(message, HttpStatus.CONFLICT, ErrorCode.PAYMENT_STATE_CONFLICT);

const toDTO = (p: PaperPayment): PaperPaymentDTO => ({
  status: p.status,
  amountInr: p.amountInr,
  isTest: p.isTest,
  requestedAt: p.requestedAt.toISOString(),
  paidAt: p.paidAt?.toISOString() ?? null,
  waivedAt: p.waivedAt?.toISOString() ?? null,
});

type PaymentWithOrders = PaperPayment & { orders: PaymentOrder[] };

export const toAdminPaymentDTO = (p: PaymentWithOrders): AdminPaymentDTO => {
  const countsNow = p.status === PaymentStatus.PAID && !p.cancelledAt ? p.razorpayPaymentId : null;
  return {
    ...toDTO(p),
    razorpayPaymentId: p.razorpayPaymentId,
    waiverReason: p.waiverReason,
    refundsDue: p.orders
      .filter((o) => o.mode === PaymentMode.LIVE && o.paidAt && o.razorpayPaymentId !== countsNow)
      .map((o) => o.razorpayPaymentId!),
  };
};

/** Late confirmations (bank delays) arrive within Razorpay's three days; an older order is checked when the author looks. */
export const ORDER_WATCH_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Publication fees through Razorpay Orders. The author pays in Razorpay's own window, so no card or bank detail reaches
 * this server. The browser's return, the webhook and the background sweep all lead to `settle`, which asks Razorpay and
 * believes only its answer.
 */
export class PaymentsService {
  private static async ownPaper(paperId: string, userId: string) {
    const paper = await prisma.paper.findUnique({
      where: { id: paperId },
      select: {
        id: true,
        paperCode: true,
        status: true,
        submittingUserId: true,
        submissionTarget: true,
      },
    });
    if (!paper) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }
    if (paper.submittingUserId !== userId) {
      throw new AppError(
        'Access denied: You do not own this manuscript.',
        HttpStatus.FORBIDDEN,
        ErrorCode.PAPER_ACCESS_DENIED,
      );
    }
    assertJournalWorkflow(paper);
    return paper;
  }

  /** Serialises everything that touches one payment, so a double click cannot make two orders. */
  private static async lock(tx: Prisma.TransactionClient, paperId: string): Promise<PaperPayment> {
    await tx.$executeRaw`SELECT 1 FROM "PaperPayment" WHERE "paperId" = ${paperId} FOR UPDATE`;
    const payment = await tx.paperPayment.findUnique({ where: { paperId } });
    if (!payment) {
      throw new AppError(
        'No publication fee is due for this paper.',
        HttpStatus.NOT_FOUND,
        ErrorCode.PAYMENT_NOT_FOUND,
      );
    }
    if (payment.status !== PaymentStatus.REQUESTED) {
      throw stateConflict(
        payment.status === PaymentStatus.PAID
          ? 'This publication fee has already been paid.'
          : payment.status === PaymentStatus.WAIVED
            ? 'This publication fee has been waived.'
            : 'This publication fee is no longer due.',
      );
    }
    return payment;
  }

  /** Asks Razorpay whether an order was paid, and if so records it and starts publication. Safe to repeat. */
  public static async settle(order: PaymentOrder): Promise<void> {
    const razorpay = await razorpayFor(prisma, order.mode);
    const payments = await razorpay.orderPayments(order.razorpayOrderId);
    if (!payments) {
      await prisma.paymentOrder.updateMany({
        where: { id: order.id, paidAt: null },
        data: { openedAt: null },
      });
      return;
    }
    const captured = payments.find((p) => p.status === 'captured');
    if (!captured) return;
    if (
      captured.order_id !== order.razorpayOrderId ||
      captured.amount !== order.amountInr * 100 ||
      captured.currency !== 'INR'
    ) {
      logger.error(
        { orderId: order.razorpayOrderId, paymentId: captured.id },
        'A Razorpay payment does not match its order; it was not accepted',
      );
      return;
    }
    const paperId = await prisma.$transaction((tx) => this.recordPaid(tx, order, captured.id));
    if (paperId) await AutomaticPublicationService.run(paperId);
  }

  /** Returns the paper's id when this call made its fee paid; every repeat finds the order paid and does nothing. */
  private static async recordPaid(
    tx: Prisma.TransactionClient,
    order: PaymentOrder,
    razorpayPaymentId: string,
  ): Promise<string | null> {
    const { mode } = await shareControls(tx);
    const isTest = order.mode === PaymentMode.TEST;
    if (isTest && mode === PaymentMode.LIVE) return null; // pretend money never settles a real fee
    const { paperId } = await tx.paperPayment.findUniqueOrThrow({ where: { id: order.paymentId } });
    const paper = await PaperStatusService.lock(tx, paperId);
    const paidAt = new Date();
    const { count } = await tx.paymentOrder.updateMany({
      where: { id: order.id, paidAt: null },
      data: { paidAt, razorpayPaymentId },
    });
    if (count === 0) return null;

    // CANCELLED too: money that arrives after the paper left acceptance must be on record to be refunded
    const settled = await tx.paperPayment.updateMany({
      where: {
        id: order.paymentId,
        status: { in: [PaymentStatus.REQUESTED, PaymentStatus.CANCELLED] },
      },
      data: { status: PaymentStatus.PAID, paidAt, razorpayPaymentId, isTest },
    });
    const payment = await tx.paperPayment.findUniqueOrThrow({ where: { id: order.paymentId } });
    const due = settled.count === 1 && !payment.cancelledAt;
    await AuditService.record(tx, {
      userId: paper.submittingUserId,
      userRole: UserRole.AUTHOR,
      action: 'PAYMENT_RECEIVED',
      entityType: 'PaperPayment',
      entityId: payment.id,
      details: {
        paperId,
        paperCode: paper.paperCode,
        amountInr: order.amountInr,
        isTest,
        feeWasDue: due,
        razorpayOrderId: order.razorpayOrderId,
        razorpayPaymentId,
      },
    });
    if (!due) {
      if (!isTest) await notifyRefundDue(tx, paper, order.amountInr, razorpayPaymentId);
      return null;
    }

    if (paper.status === PaperStatus.ACCEPTED) {
      await PaperStatusService.transition(tx, paperId, PaperStatus.PAID_AWAITING_PUBLICATION, {
        role: 'SYSTEM',
        reason: 'Publication fee paid',
      });
    } else if (paper.statusBeforeWithdrawal === PaperStatus.ACCEPTED) {
      // a withdrawal request is waiting: if the editors decline it, the paper returns as a paid one
      await tx.paper.update({
        where: { id: paperId },
        data: { statusBeforeWithdrawal: PaperStatus.PAID_AWAITING_PUBLICATION },
      });
    }
    await NotificationService.notify(tx, paper.submittingUserId, {
      type: NotificationType.PAYMENT_UPDATE,
      title: 'Publication fee received',
      message: `We received ${formatInr(order.amountInr)} for ${paper.paperCode}. Thank you.`,
      actionUrl: `/author/papers/${paperId}`,
    });
    await NotificationService.notifyAdmins(tx, {
      type: NotificationType.PAYMENT_UPDATE,
      title: 'Publication fee paid',
      message: `${paper.paperCode}: ${formatInr(order.amountInr)} received${isTest ? ' (test payment)' : ''}. It is ready for publication.`,
      actionUrl: `/admin/papers/${paperId}`,
    });
    return paperId;
  }

  /** Orders that may have been paid without this server knowing. In Live mode test orders no longer matter. */
  private static async unsettledOrders(where: Prisma.PaymentOrderWhereInput) {
    const { mode } = await readControls(prisma);
    return prisma.paymentOrder.findMany({
      where: {
        paidAt: null,
        openedAt: { not: null },
        ...(mode === PaymentMode.LIVE ? { mode } : {}),
        ...where,
      },
      orderBy: { openedAt: 'asc' },
      // shortcut: 50 open orders per sweep, raise or page if a journal ever has more unpaid at once
      take: 50,
    });
  }

  private static async reconcile(paperId: string): Promise<void> {
    for (const order of await this.unsettledOrders({ payment: { paperId } })) {
      await this.settle(order);
    }
  }

  /** Backs up the webhook: finds payments nobody reported, and publications that were interrupted. */
  public static async sweep(now = new Date()): Promise<void> {
    const orders = await this.unsettledOrders({
      openedAt: { gt: new Date(now.getTime() - ORDER_WATCH_MS) },
    });
    for (const order of orders) {
      await this.settle(order).catch((error: unknown) =>
        logger.error({ orderId: order.razorpayOrderId, err: error }, 'Payment check failed'),
      );
    }
    await AutomaticPublicationService.resume();
  }

  public static async forAuthor(paperId: string, userId: string): Promise<AuthorPaymentDTO | null> {
    const paper = await this.ownPaper(paperId, userId);
    // Razorpay being down must not hide the fee from the author
    await this.reconcile(paperId).catch((error: unknown) =>
      logger.error({ paperId, err: error }, 'Payment check failed'),
    );
    const payment = await prisma.paperPayment.findUnique({ where: { paperId } });
    if (!payment) return null;
    const { enabled, mode } = await readControls(prisma);
    return {
      ...toDTO(payment),
      canPay:
        payment.status === PaymentStatus.REQUESTED &&
        paper.status === PaperStatus.ACCEPTED &&
        enabled &&
        (await loadKeys(prisma, mode)) !== null,
      testMode: mode === PaymentMode.TEST,
    };
  }

  /** What Razorpay's payment window needs. The amount is the one fixed at acceptance; the browser sends none. */
  public static async checkout(
    paperId: string,
    userId: string,
    meta: RequestMeta = {},
  ): Promise<CheckoutDTO> {
    await this.ownPaper(paperId, userId);
    await this.reconcile(paperId); // never open a payment window for a fee that has in fact been paid
    return prisma.$transaction(
      async (tx) => {
        const { enabled, mode } = await shareControls(tx);
        const payment = await this.lock(tx, paperId);
        const paper = await tx.paper.findUniqueOrThrow({
          where: { id: paperId },
          select: {
            status: true,
            paperCode: true,
            journal: { select: { name: true } },
            submittingUser: {
              select: {
                email: true,
                authorProfile: { select: { firstName: true, lastName: true } },
              },
            },
          },
        });
        if (paper.status !== PaperStatus.ACCEPTED) {
          throw stateConflict('The fee can only be paid while the paper is accepted.');
        }
        if (!enabled) {
          throw new AppError(
            'Online payment is paused. Please try again later or contact the editorial office.',
            HttpStatus.SERVICE_UNAVAILABLE,
            ErrorCode.PAYMENT_UNAVAILABLE,
          );
        }
        const razorpay = await razorpayFor(tx, mode);
        // Razorpay accepts one successful payment per order, so a second tab must get the same order
        const open = await tx.paymentOrder.findFirst({
          where: { paymentId: payment.id, mode, paidAt: null, openedAt: { not: null } },
          orderBy: { createdAt: 'desc' },
        });
        let orderId = open?.razorpayOrderId;
        if (open) {
          await tx.paymentOrder.update({ where: { id: open.id }, data: { openedAt: new Date() } });
        } else {
          const id = randomUUID();
          orderId = await razorpay.createOrder({
            receipt: id,
            amountInr: payment.amountInr,
            paperCode: paper.paperCode,
          });
          await tx.paymentOrder.create({
            data: {
              id,
              paymentId: payment.id,
              mode,
              razorpayOrderId: orderId,
              amountInr: payment.amountInr,
            },
          });
          await AuditService.record(tx, {
            userId,
            userRole: UserRole.AUTHOR,
            action: 'PAYMENT_ORDER_CREATED',
            entityType: 'PaperPayment',
            entityId: payment.id,
            details: {
              paperId,
              paperCode: paper.paperCode,
              amountInr: payment.amountInr,
              mode,
              razorpayOrderId: orderId,
            },
            ...meta,
          });
        }
        const { email, authorProfile } = paper.submittingUser;
        return {
          keyId: razorpay.keyId,
          orderId: orderId!,
          amountInr: payment.amountInr,
          journalName: paper.journal?.name ?? '',
          description: `Publication fee for ${paper.paperCode}`,
          payer: { name: personName(authorProfile, email), email },
          testMode: mode === PaymentMode.TEST,
        };
      },
      { timeout: 30_000 },
    );
  }

  /** The browser's return from Razorpay's window. A valid signature only starts the check with Razorpay itself. */
  public static async verify(
    paperId: string,
    userId: string,
    input: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string },
  ): Promise<AuthorPaymentDTO | null> {
    await this.ownPaper(paperId, userId);
    const order = await prisma.paymentOrder.findFirst({
      where: { razorpayOrderId: input.razorpayOrderId, payment: { paperId } },
    });
    if (!order) {
      throw new AppError(
        'This payment does not belong to this paper.',
        HttpStatus.NOT_FOUND,
        ErrorCode.PAYMENT_NOT_FOUND,
      );
    }
    const keys = await loadKeys(prisma, order.mode);
    const message = `${order.razorpayOrderId}|${input.razorpayPaymentId}`;
    if (!keys || !signatureMatches(keys.keySecret, message, input.razorpaySignature)) {
      logger.warn({ orderId: order.razorpayOrderId }, 'A checkout signature was not valid');
      throw new AppError(
        'The payment could not be verified. If money was taken, it will be found and recorded automatically.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.PAYMENT_SIGNATURE_INVALID,
      );
    }
    return this.forAuthor(paperId, userId);
  }

  public static async waive(
    paperId: string,
    admin: { id: string },
    reason: string,
    meta: RequestMeta = {},
  ): Promise<AdminPaymentDTO> {
    await this.reconcile(paperId); // never waive a fee that has in fact been paid
    return prisma.$transaction(
      async (tx) => {
        await ConflictService.assertAdminNoConflict(
          tx,
          paperId,
          admin.id,
          'waive the fee of this paper',
        );
        await shareControls(tx);
        const payment = await this.lock(tx, paperId);
        const waived = await tx.paperPayment.update({
          where: { id: payment.id },
          data: {
            status: PaymentStatus.WAIVED,
            waivedAt: new Date(),
            waivedById: admin.id,
            waiverReason: reason,
          },
          include: { orders: true, paper: { select: { paperCode: true, submittingUserId: true } } },
        });
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'PAYMENT_WAIVED',
          entityType: 'PaperPayment',
          entityId: payment.id,
          details: {
            paperId,
            paperCode: waived.paper.paperCode,
            amountInr: payment.amountInr,
            reason,
          },
          ...meta,
        });
        await NotificationService.notify(tx, waived.paper.submittingUserId, {
          type: NotificationType.PAYMENT_UPDATE,
          title: 'Publication fee waived',
          message: `${waived.paper.paperCode}: you do not need to pay the publication fee.`,
          actionUrl: `/author/papers/${paperId}`,
        });
        return toAdminPaymentDTO(waived);
      },
      { timeout: 30_000 },
    );
  }

  public static async list(): Promise<AdminPaymentListItemDTO[]> {
    const rows = await prisma.paperPayment.findMany({
      orderBy: { requestedAt: 'desc' },
      // shortcut: the newest 200 payments, add paging when a journal passes that
      take: 200,
      include: {
        orders: true,
        paper: {
          select: {
            paperCode: true,
            title: true,
            submittingUser: {
              select: {
                email: true,
                authorProfile: { select: { firstName: true, lastName: true } },
              },
            },
          },
        },
      },
    });
    return rows.map((p) => ({
      ...toAdminPaymentDTO(p),
      paperId: p.paperId,
      paperCode: p.paper.paperCode,
      title: p.paper.title,
      authorName: personName(p.paper.submittingUser.authorProfile, p.paper.submittingUser.email),
    }));
  }
}
