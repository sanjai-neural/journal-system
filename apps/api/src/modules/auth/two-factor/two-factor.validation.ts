import { z } from 'zod';
import { uuidSchema } from '../../../middlewares/validate.middleware.js';
import { sanitizedString } from '../../../utils/sanitize.js';

export const userIdParams = z.object({ userId: uuidSchema });
/** The reason goes into the immutable audit trail, so it must say something. */
export const twoFactorResetBody = z
  .object({ reason: sanitizedString({ min: 10, max: 500 }) })
  .strict();
export const regenerateRecoveryBody = z
  .object({
    code: z
      .string()
      .trim()
      .max(10, 'Enter the 6-digit code from your authenticator app.')
      .regex(/^\d{3} ?\d{3}$/, 'Enter the 6-digit code from your authenticator app.'),
  })
  .strict();
