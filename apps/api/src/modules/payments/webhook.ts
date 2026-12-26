import { createHash } from 'node:crypto';
import express, { Router } from 'express';
import { PaymentMode } from '@prisma/client';
import { z } from 'zod';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { prisma } from '../../db/client.js';
import { logger } from '../../logger.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { loadWebhookSecret } from './payment-config.js';
import { PaymentsService } from './payments.service.js';
import { signatureMatches } from './razorpay.client.js';

interface RazorpayEvent {
  event?: unknown;
  payload?: {
    payment?: { entity?: { order_id?: unknown } };
    order?: { entity?: { id?: unknown } };
  };
}
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.length <= 100 ? value : null;

/**
 * Razorpay's messages, one address per mode. The signature covers the exact bytes sent, so this router is mounted before
 * the JSON parser. A message only says which order to look at: Razorpay is then asked, as everywhere else. An error answer
 * makes Razorpay send the message again, so a message is noted as handled only at the end.
 */
export const razorpayWebhookRouter = Router();

razorpayWebhookRouter.post(
  '/:mode',
  validate({ params: z.object({ mode: z.enum(['test', 'live']) }) }),
  express.raw({ type: () => true, limit: '256kb' }),
  asyncHandler(async (req, res) => {
    const mode = req.params.mode === 'live' ? PaymentMode.LIVE : PaymentMode.TEST;
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const secret = await loadWebhookSecret(prisma, mode);
    if (!secret || !signatureMatches(secret, body, req.get('x-razorpay-signature') ?? '')) {
      logger.warn({ mode, configured: secret !== null }, 'A webhook message was refused');
      throw new AppError(
        'Invalid signature',
        HttpStatus.BAD_REQUEST,
        ErrorCode.PAYMENT_SIGNATURE_INVALID,
      );
    }
    const eventId =
      text(req.get('x-razorpay-event-id')) ?? createHash('sha256').update(body).digest('hex');
    if (
      !(await prisma.paymentWebhookEvent.findUnique({ where: { mode_eventId: { mode, eventId } } }))
    ) {
      const message = JSON.parse(body.toString('utf8')) as RazorpayEvent;
      const razorpayOrderId =
        text(message.payload?.payment?.entity?.order_id) ??
        text(message.payload?.order?.entity?.id);
      const order = razorpayOrderId
        ? await prisma.paymentOrder.findFirst({ where: { razorpayOrderId, mode, paidAt: null } })
        : null;
      if (order) await PaymentsService.settle(order);
      await prisma.paymentWebhookEvent.createMany({
        data: { mode, eventId, type: text(message.event) ?? 'unknown', razorpayOrderId },
        skipDuplicates: true,
      });
    }
    sendSuccess(res, { received: true });
  }),
);
