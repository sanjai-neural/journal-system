import {
  NotificationType,
  PaperStatus,
  PaymentMode,
  PaymentStatus,
  PublicationMode,
  UserRole,
  type Prisma,
} from '@prisma/client';
import type {
  PaymentSettingsDTO,
  SavePaymentKeysPayload,
  UpdatePaymentSettingsPayload,
} from '@journal/shared-types';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { assertVersion, type Actor } from '../journals/common.js';
import { NotificationService } from '../notifications/notification.service.js';
import {
  encryptionReady,
  loadKeys,
  loadWebhookSecret,
  lockControls,
  readControls,
  saveControls,
  sealKeySecret,
  sealWebhookSecret,
} from './payment-config.js';
import { notifyFeeDue } from './payment-gate.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { ORDER_WATCH_MS } from './payments.service.js';
import { keysAccepted, razorpayWith } from './razorpay.client.js';

const invalid = (field: string, message: string) =>
  new AppError(message, HttpStatus.UNPROCESSABLE_ENTITY, ErrorCode.VALIDATION_ERROR, [
    { field, message },
  ]);
const stateConflict = (message: string) =>
  new AppError(message, HttpStatus.CONFLICT, ErrorCode.PAYMENT_STATE_CONFLICT);

/** An order of this mode that may still turn out to be paid, if there is one. */
const findOpenOrder = (tx: Prisma.TransactionClient, mode: PaymentMode) =>
  tx.paymentOrder.findFirst({
    where: { mode, paidAt: null, openedAt: { gt: new Date(Date.now() - ORDER_WATCH_MS) } },
    orderBy: { openedAt: 'desc' },
    select: { razorpayOrderId: true },
  });

/** The payment controls and the Razorpay keys (AGENTS.md §3.7). Every change is audited and told to every administrator. */
export class PaymentSettingsService {
  public static async get(): Promise<PaymentSettingsDTO> {
    const { enabled, mode, publicationMode, version } = await readControls(prisma);
    const rows = await prisma.paymentCredential.findMany();
    const keysOf = async (of: PaymentMode) => {
      const row = rows.find((r) => r.mode === of);
      const lastWebhook = await prisma.paymentWebhookEvent.findFirst({
        where: { mode: of },
        orderBy: { receivedAt: 'desc' },
        select: { receivedAt: true },
      });
      return row
        ? {
            keyId: row.keyId,
            readable: (await loadKeys(prisma, of)) !== null,
            savedAt: row.updatedAt.toISOString(),
            webhookReady: (await loadWebhookSecret(prisma, of)) !== null,
            lastWebhookAt: lastWebhook?.receivedAt.toISOString() ?? null,
          }
        : null;
    };
    return {
      encryptionReady: encryptionReady(),
      enabled,
      mode,
      publicationMode,
      version,
      keys: { TEST: await keysOf(PaymentMode.TEST), LIVE: await keysOf(PaymentMode.LIVE) },
    };
  }

  private static async announce(
    tx: Prisma.TransactionClient,
    admin: Actor,
    action: string,
    message: string,
    details: Prisma.InputJsonObject,
    meta: RequestMeta,
  ): Promise<void> {
    await AuditService.record(tx, {
      userId: admin.id,
      userRole: UserRole.ADMIN,
      action,
      entityType: 'PaymentSettings',
      entityId: 'default',
      details,
      ...meta,
    });
    // the acting administrator too: it is how they learn of a change made in their name
    await NotificationService.notifyAdmins(tx, {
      type: NotificationType.PAYMENT_UPDATE,
      title: 'Payment settings changed',
      message: `${message} If you did not expect this, check the audit log.`,
      actionUrl: '/admin/payments',
    });
  }

  public static async saveKeys(
    mode: PaymentMode,
    keys: SavePaymentKeysPayload,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<PaymentSettingsDTO> {
    if (!encryptionReady()) {
      throw invalid(
        'keySecret',
        'Set PAYMENT_ENCRYPTION_SECRET on the server first (at least 32 characters, used for nothing else).',
      );
    }
    if (!keys.keyId.startsWith(`rzp_${mode.toLowerCase()}_`)) {
      throw invalid(
        'keyId',
        mode === PaymentMode.TEST
          ? 'This is not a test key. Test key IDs start with rzp_test_.'
          : 'This is not a live key. Live key IDs start with rzp_live_.',
      );
    }
    if (!(await keysAccepted(keys))) {
      throw invalid(
        'keySecret',
        'Razorpay did not accept this key ID and secret. Copy both again from Razorpay.',
      );
    }

    await prisma.$transaction(
      async (tx) => {
        await lockControls(tx);
        const previous = await tx.paymentCredential.findUnique({ where: { mode } });
        const open = await findOpenOrder(tx, mode);
        if (open && !(await razorpayWith(keys).orderPayments(open.razorpayOrderId))) {
          throw stateConflict(
            'These keys belong to another Razorpay account, and an author started paying with the current one. Try again after three days.',
          );
        }
        const data = {
          keyId: keys.keyId,
          keySecretCiphertext: sealKeySecret(mode, keys.keySecret),
        };
        await tx.paymentCredential.upsert({
          where: { mode },
          create: { mode, ...data },
          update: data,
        });
        await this.announce(
          tx,
          admin,
          'PAYMENT_KEYS_SAVED',
          `The Razorpay ${mode.toLowerCase()} keys were ${previous ? 'replaced' : 'added'}.`,
          { mode, keyId: keys.keyId, previousKeyId: previous?.keyId ?? null },
          meta,
        );
      },
      { timeout: 30_000 },
    );
    return this.get();
  }

  /** The value also typed into Razorpay's webhook form; it proves that a message comes from Razorpay. */
  public static async saveWebhookSecret(
    mode: PaymentMode,
    webhookSecret: string,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<PaymentSettingsDTO> {
    await prisma.$transaction(async (tx) => {
      await lockControls(tx);
      const keys = await loadKeys(tx, mode);
      if (!keys) throw stateConflict(`Save your Razorpay ${mode.toLowerCase()} keys first.`);
      if (webhookSecret === keys.keySecret) {
        throw invalid('webhookSecret', 'Use a new value, not the key secret.');
      }
      await tx.paymentCredential.update({
        where: { mode },
        data: { webhookSecretCiphertext: sealWebhookSecret(mode, webhookSecret) },
      });
      await this.announce(
        tx,
        admin,
        'PAYMENT_WEBHOOK_SECRET_SAVED',
        `The Razorpay ${mode.toLowerCase()} webhook secret was saved.`,
        { mode },
        meta,
      );
    });
    return this.get();
  }

  public static async removeKeys(
    mode: PaymentMode,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<PaymentSettingsDTO> {
    await prisma.$transaction(async (tx) => {
      const controls = await lockControls(tx);
      const row = await tx.paymentCredential.findUnique({ where: { mode } });
      if (!row) return;
      if (controls.enabled && controls.mode === mode) {
        throw stateConflict('These keys are in use. Turn payments off first.');
      }
      if (await findOpenOrder(tx, mode)) {
        throw stateConflict(
          'An author started paying with these keys, so a payment could be missed. Try again after three days.',
        );
      }
      await tx.paymentCredential.delete({ where: { mode } });
      await tx.paymentOrder.updateMany({
        where: { mode, paidAt: null },
        data: { openedAt: null },
      });
      await this.announce(
        tx,
        admin,
        'PAYMENT_KEYS_REMOVED',
        `The Razorpay ${mode.toLowerCase()} keys were removed.`,
        { mode, keyId: row.keyId },
        meta,
      );
    });
    return this.get();
  }

  public static async update(
    body: UpdatePaymentSettingsPayload,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<PaymentSettingsDTO> {
    await prisma.$transaction(
      async (tx) => {
        const before = await lockControls(tx);
        assertVersion(before.version, body.expectedVersion);
        const mode = body.mode ?? before.mode;
        const enabled = body.enabled ?? before.enabled;
        const publicationMode = body.publicationMode ?? before.publicationMode;
        if (
          mode === before.mode &&
          enabled === before.enabled &&
          publicationMode === before.publicationMode
        ) {
          return;
        }

        const goingLive = mode === PaymentMode.LIVE && before.mode !== PaymentMode.LIVE;
        if (goingLive && body.confirmation !== 'LIVE') {
          throw invalid('confirmation', 'Type LIVE to confirm that real money will be taken.');
        }
        if ((enabled || goingLive) && !(await loadKeys(tx, mode))) {
          throw stateConflict(`Save your Razorpay ${mode.toLowerCase()} keys first.`);
        }
        if (
          (enabled || goingLive) &&
          mode === PaymentMode.LIVE &&
          !(await loadWebhookSecret(tx, mode))
        ) {
          throw stateConflict('Save the Live webhook secret first.');
        }
        await saveControls(tx, { enabled, mode, publicationMode });
        const discarded = goingLive ? await this.discardTestPayments(tx, admin, meta) : 0;
        await this.announce(
          tx,
          admin,
          'PAYMENT_SETTINGS_CHANGED',
          `Online payment is now ${enabled ? 'on' : 'off'}, in ${mode === PaymentMode.LIVE ? 'Live' : 'Test'} mode. Publication after payment is ${publicationMode === PublicationMode.AUTOMATIC ? 'automatic' : 'manual'}.`,
          {
            from: {
              enabled: before.enabled,
              mode: before.mode,
              publicationMode: before.publicationMode,
            },
            to: { enabled, mode, publicationMode },
            testPaymentsDiscarded: discarded,
          },
          meta,
        );
      },
      { timeout: 30_000 },
    );
    return this.get();
  }

  /** Pretend money settles nothing once real money is taken: those fees are due again (or stay cancelled). */
  private static async discardTestPayments(
    tx: Prisma.TransactionClient,
    admin: Actor,
    meta: RequestMeta,
  ): Promise<number> {
    const rows = await tx.paperPayment.findMany({
      where: {
        status: PaymentStatus.PAID,
        isTest: true,
        paper: { status: { notIn: [PaperStatus.IN_PRODUCTION, PaperStatus.PUBLISHED] } },
      },
      include: { paper: { select: { id: true, paperCode: true, submittingUserId: true } } },
    });
    for (const row of rows) {
      const paper = await PaperStatusService.lock(tx, row.paperId);
      const status = row.cancelledAt ? PaymentStatus.CANCELLED : PaymentStatus.REQUESTED;
      await tx.paperPayment.update({
        where: { id: row.id },
        data: {
          status,
          isTest: false,
          paidAt: null,
          razorpayPaymentId: null,
        },
      });
      if (paper.status === PaperStatus.PAID_AWAITING_PUBLICATION) {
        await PaperStatusService.transition(tx, row.paperId, PaperStatus.ACCEPTED, {
          userId: admin.id,
          role: UserRole.ADMIN,
          reason: 'A test payment does not count in Live mode',
          paymentReversed: true,
          meta,
        });
      } else if (paper.statusBeforeWithdrawal === PaperStatus.PAID_AWAITING_PUBLICATION) {
        await tx.paper.update({
          where: { id: row.paperId },
          data: { statusBeforeWithdrawal: PaperStatus.ACCEPTED },
        });
      }
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'PAYMENT_TEST_DISCARDED',
        entityType: 'PaperPayment',
        entityId: row.id,
        details: {
          paperId: row.paperId,
          paperCode: row.paper.paperCode,
          amountInr: row.amountInr,
          razorpayPaymentId: row.razorpayPaymentId,
          status,
        },
        ...meta,
      });
      if (status === PaymentStatus.REQUESTED) await notifyFeeDue(tx, row.paper, row.amountInr);
    }
    return rows.length;
  }
}
