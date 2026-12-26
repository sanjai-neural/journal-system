import { Router, type Request } from 'express';
import { PaymentMode, PublicationMode } from '@prisma/client';
import { z } from 'zod';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { requireRecentStepUp } from '../../middlewares/require-recent-step-up.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { PaymentSettingsService } from './payment-settings.service.js';

const modeParams = z.object({ mode: z.nativeEnum(PaymentMode) });
const updateBody = z.object({
  expectedVersion: z.number().int().min(1),
  enabled: z.boolean().optional(),
  mode: z.nativeEnum(PaymentMode).optional(),
  publicationMode: z.nativeEnum(PublicationMode).optional(),
  confirmation: z.string().max(10).optional(),
});
const keysBody = z.object({
  keyId: z
    .string()
    .trim()
    .max(100)
    .regex(/^rzp_(test|live)_[A-Za-z0-9]+$/, 'Copy the key ID exactly as Razorpay shows it.'),
  keySecret: z
    .string()
    .trim()
    .min(8, 'Copy the key secret exactly as Razorpay shows it.')
    .max(200)
    .regex(/^[\x21-\x7e]+$/, 'Copy the key secret exactly as Razorpay shows it.'),
});

const webhookBody = z.object({
  webhookSecret: z
    .string()
    .trim()
    .min(16, 'Use at least 16 characters.')
    .max(200)
    .regex(/^[\x21-\x7e]+$/, 'Use letters, digits and symbols only, without spaces.'),
});

/** Mounted under /api/v1/admin/payment-settings (authentication + ADMIN role applied by the parent router). */
export const adminPaymentSettingsRouter = Router();

const ok = (handler: (req: Request) => Promise<unknown>) =>
  asyncHandler(async (req, res) => {
    sendSuccess(res, await handler(req));
  });

adminPaymentSettingsRouter.get(
  '/',
  ok(() => PaymentSettingsService.get()),
);
adminPaymentSettingsRouter.put(
  '/',
  requireRecentStepUp(),
  validateCsrf,
  validate({ body: updateBody }),
  ok((req) => PaymentSettingsService.update(req.body, req.user!, getRequestMeta(req))),
);
adminPaymentSettingsRouter.put(
  '/keys/:mode',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: modeParams, body: keysBody }),
  ok((req) =>
    PaymentSettingsService.saveKeys(
      req.params.mode as PaymentMode,
      req.body,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminPaymentSettingsRouter.put(
  '/keys/:mode/webhook-secret',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: modeParams, body: webhookBody }),
  ok((req) =>
    PaymentSettingsService.saveWebhookSecret(
      req.params.mode as PaymentMode,
      req.body.webhookSecret,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminPaymentSettingsRouter.delete(
  '/keys/:mode',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: modeParams }),
  ok((req) =>
    PaymentSettingsService.removeKeys(
      req.params.mode as PaymentMode,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
