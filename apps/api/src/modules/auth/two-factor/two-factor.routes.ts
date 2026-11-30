import { Router } from 'express';
import { validateCsrf } from '../../../middlewares/csrf.middleware.js';
import { validate } from '../../../middlewares/validate.middleware.js';
import { requireRecentStepUp } from '../../../middlewares/require-recent-step-up.js';
import { TwoFactorController } from './two-factor.controller.js';
import {
  regenerateRecoveryBody,
  twoFactorResetBody,
  userIdParams,
} from './two-factor.validation.js';

/** Mounted inside the admin router, so authentication and the ADMIN role are already enforced for every route here. */
export const twoFactorAdminRouter = Router();

twoFactorAdminRouter.get('/2fa', TwoFactorController.status);
twoFactorAdminRouter.post(
  '/2fa/recovery-codes',
  requireRecentStepUp(),
  validateCsrf,
  validate({ body: regenerateRecoveryBody }),
  TwoFactorController.regenerateRecoveryCodes,
);
twoFactorAdminRouter.post(
  '/users/:userId/2fa/reset',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: userIdParams, body: twoFactorResetBody }),
  TwoFactorController.reset,
);
