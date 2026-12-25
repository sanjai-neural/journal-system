import { randomUUID } from 'node:crypto';
import {
  NotificationType,
  PaperStatus,
  PaymentStatus,
  UserRole,
  type PaperPayment,
  type Prisma,
} from '@prisma/client';
import type {
  AdminPaymentDTO,
  AdminPaymentListItemDTO,
  AuthorPaymentDTO,
  PaperPaymentDTO,
} from '@journal/shared-types';
import { env } from '../../config/env.js';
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
import {
  LINK_LIFETIME_SECONDS,
  razorpay,
  razorpayConfigured,
  razorpayTestMode,
  type PaymentLink,
} from './razorpay.client.js';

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

export const toAdminPaymentDTO = (p: PaperPayment): AdminPaymentDTO => ({
  ...toDTO(p),
  razorpayPaymentId: p.razorpayPaymentId,
  waiverReason: p.waiverReason,
});

/**
 * Publication fees through Razorpay Payment Links. The author pays on Razorpay's own page, so no card or bank detail
 * reaches this server, and a payment counts only when this server has asked Razorpay and been told "paid": nothing the
 * browser sends is believed.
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

  /** Serialises everything that touches one payment, so a double click cannot open two links. */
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
          : 'This publication fee has been waived.',
      );
    }
    return payment;
  }

  /** Records a payment Razorpay confirmed. Safe to call twice: only the first call finds the row still REQUESTED. */
  private static async recordPaid(
    tx: Prisma.TransactionClient,
    payment: PaperPayment,
    link: PaymentLink,
  ): Promise<void> {
    if (link.amount !== payment.amountInr * 100 || link.currency !== 'INR') {
      logger.error({ paymentId: payment.id, linkId: link.id }, 'Razorpay amount does not match');
      throw stateConflict('The amount paid does not match the fee. Please contact the office.');
    }
    const { count } = await tx.paperPayment.updateMany({
      where: { id: payment.id, status: PaymentStatus.REQUESTED, razorpayLinkId: link.id },
      data: {
        status: PaymentStatus.PAID,
        paidAt: new Date(),
        razorpayPaymentId: link.payments?.[0]?.payment_id ?? null,
      },
    });
    if (count === 0) return;

    const paper = await tx.paper.findUniqueOrThrow({
      where: { id: payment.paperId },
      select: { id: true, paperCode: true, submittingUserId: true },
    });
    await AuditService.record(tx, {
      userId: null,
      userRole: 'SYSTEM',
      action: 'PAYMENT_RECEIVED',
      entityType: 'PaperPayment',
      entityId: payment.id,
      details: {
        paperId: paper.id,
        paperCode: paper.paperCode,
        amountInr: payment.amountInr,
        isTest: payment.isTest,
        razorpayLinkId: link.id,
        razorpayPaymentId: link.payments?.[0]?.payment_id ?? null,
      },
    });
    const message = `${paper.paperCode}: the publication fee of ${formatInr(payment.amountInr)} has been paid.`;
    await NotificationService.notify(tx, paper.submittingUserId, {
      type: NotificationType.PAYMENT_UPDATE,
      title: 'Payment received',
      message,
      actionUrl: `/author/papers/${paper.id}`,
    });
    await NotificationService.notifyAdmins(tx, {
      type: NotificationType.PAYMENT_UPDATE,
      title: 'Publication fee paid',
      message,
      actionUrl: `/admin/papers/${paper.id}`,
    });
  }

  /** Asks Razorpay whether the paper's open link has been paid. */
  private static async reconcile(paperId: string): Promise<void> {
    const payment = await prisma.paperPayment.findUnique({ where: { paperId } });
    if (payment?.status !== PaymentStatus.REQUESTED || !payment.razorpayLinkId) return;
    const link = await razorpay.fetch(payment.razorpayLinkId);
    if (link?.status === 'paid') {
      await prisma.$transaction((tx) => this.recordPaid(tx, payment, link));
    }
  }

  /** Finds payments whose author closed the browser before coming back. Runs with the release sweep. */
  public static async reconcileOpenLinks(now = new Date()): Promise<void> {
    if (!razorpayConfigured()) return;
    const open = await prisma.paperPayment.findMany({
      where: {
        status: PaymentStatus.REQUESTED,
        // an hour past expiry; after longer downtime the author's own page visit still finds the payment
        razorpayLinkAt: { gt: new Date(now.getTime() - (LINK_LIFETIME_SECONDS + 3600) * 1000) },
      },
      orderBy: { razorpayLinkAt: 'asc' },
      // shortcut: 50 open links per sweep, raise or page if a journal ever has more unpaid at once
      take: 50,
      select: { paperId: true },
    });
    for (const { paperId } of open) {
      await this.reconcile(paperId).catch((error: unknown) =>
        logger.error({ paperId, err: error }, 'Payment check failed'),
      );
    }
  }

  public static async forAuthor(paperId: string, userId: string): Promise<AuthorPaymentDTO | null> {
    const paper = await this.ownPaper(paperId, userId);
    // Razorpay being down must not hide the fee from the author
    await this.reconcile(paperId).catch((error: unknown) =>
      logger.error({ paperId, err: error }, 'Payment check failed'),
    );
    const payment = await prisma.paperPayment.findUnique({ where: { paperId } });
    if (!payment) return null;
    return {
      ...toDTO(payment),
      canPay:
        payment.status === PaymentStatus.REQUESTED &&
        paper.status === PaperStatus.ACCEPTED &&
        razorpayConfigured(),
    };
  }

  /** The address of Razorpay's payment page, or null when Razorpay says the fee is already paid. */
  public static async start(
    paperId: string,
    userId: string,
    meta: RequestMeta = {},
  ): Promise<{ url: string | null }> {
    const paper = await this.ownPaper(paperId, userId);
    return prisma.$transaction(
      async (tx) => {
        const payment = await this.lock(tx, paperId);
        if (paper.status !== PaperStatus.ACCEPTED) {
          throw stateConflict('The fee can only be paid while the paper is accepted.');
        }
        if (payment.razorpayLinkId) {
          const open = await razorpay.fetch(payment.razorpayLinkId);
          if (open?.status === 'created') return { url: open.short_url };
          if (open?.status === 'paid') {
            await this.recordPaid(tx, payment, open);
            return { url: null };
          }
        }

        const user = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
        });
        const link = await razorpay.create({
          referenceId: randomUUID(),
          amountInr: payment.amountInr,
          description: `Publication fee for ${paper.paperCode}`,
          customer: { name: personName(user.authorProfile, user.email), email: user.email },
          returnUrl: `${env.FRONTEND_URL}/author/papers/${paperId}`,
        });
        await tx.paperPayment.update({
          where: { id: payment.id },
          data: {
            razorpayLinkId: link.id,
            razorpayLinkAt: new Date(),
            isTest: razorpayTestMode(),
          },
        });
        await AuditService.record(tx, {
          userId,
          userRole: UserRole.AUTHOR,
          action: 'PAYMENT_LINK_CREATED',
          entityType: 'PaperPayment',
          entityId: payment.id,
          details: { paperId, paperCode: paper.paperCode, razorpayLinkId: link.id },
          ...meta,
        });
        return { url: link.short_url };
      },
      { timeout: 30_000 },
    );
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
        const payment = await this.lock(tx, paperId);
        if (payment.razorpayLinkId) {
          const link = await razorpay.fetch(payment.razorpayLinkId);
          // close the payment page first: nobody may pay a fee that is no longer due
          if (link?.status === 'created') await razorpay.cancel(link.id);
          else if (link?.status === 'paid') {
            throw stateConflict('This publication fee has just been paid. Reload the page.');
          }
        }
        const waived = await tx.paperPayment.update({
          where: { id: payment.id },
          data: {
            status: PaymentStatus.WAIVED,
            waivedAt: new Date(),
            waivedById: admin.id,
            waiverReason: reason,
          },
          include: { paper: { select: { paperCode: true, submittingUserId: true } } },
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
