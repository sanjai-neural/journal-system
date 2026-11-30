import { Router } from 'express';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { requireRecentStepUp } from '../../middlewares/require-recent-step-up.js';
import { AdminUsersController } from './admin-users.controller.js';
import {
  adminUsersQuery,
  reactivateBody,
  userIdParams,
  userStatusBody,
} from './admin-users.validation.js';

/** Mounted inside the admin router, so authentication and the ADMIN role are already enforced for every route here. */
export const adminUsersRouter = Router();

adminUsersRouter.get('/users', validate({ query: adminUsersQuery }), AdminUsersController.list);
adminUsersRouter.get(
  '/users/:userId/vacated-slots',
  validate({ params: userIdParams }),
  AdminUsersController.vacatedSlots,
);
adminUsersRouter.post(
  '/users/:userId/deactivate',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: userIdParams, body: userStatusBody }),
  AdminUsersController.deactivate,
);
adminUsersRouter.post(
  '/users/:userId/reactivate',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: userIdParams, body: reactivateBody }),
  AdminUsersController.reactivate,
);
