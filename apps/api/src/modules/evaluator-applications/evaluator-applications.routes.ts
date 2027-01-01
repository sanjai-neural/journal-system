import { Router } from 'express';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { handleApplicationUpload } from '../../middlewares/file-upload.middleware.js';
import { requireRecentStepUp } from '../../middlewares/require-recent-step-up.js';
import {
  downloadRateLimiter,
  evaluatorApplicationRateLimiter,
} from '../../middlewares/rate-limit.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { EvaluatorApplicationsController as Controller } from './evaluator-applications.controller.js';
import {
  applicationIdParams,
  approveApplicationBody,
  listApplicationsQuery,
  rejectApplicationBody,
} from './evaluator-applications.validation.js';

/** Public: anyone may apply. Mounted at /api/v1/public/evaluator-applications. */
export const publicEvaluatorApplicationsRouter = Router();
publicEvaluatorApplicationsRouter.post(
  '/',
  evaluatorApplicationRateLimiter,
  handleApplicationUpload,
  Controller.submit,
);

/** Admin queue. Mounted under the admin router, which already enforces authentication and the ADMIN role. */
export const adminEvaluatorApplicationsRouter = Router();
adminEvaluatorApplicationsRouter.get(
  '/',
  validate({ query: listApplicationsQuery }),
  Controller.list,
);
adminEvaluatorApplicationsRouter.get(
  '/:applicationId',
  validate({ params: applicationIdParams }),
  Controller.get,
);
adminEvaluatorApplicationsRouter.get(
  '/:applicationId/cv',
  downloadRateLimiter,
  validate({ params: applicationIdParams }),
  Controller.downloadCv,
);
adminEvaluatorApplicationsRouter.get(
  '/:applicationId/photo',
  validate({ params: applicationIdParams }),
  Controller.photo,
);
adminEvaluatorApplicationsRouter.post(
  '/:applicationId/approve',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: applicationIdParams, body: approveApplicationBody }),
  Controller.approve,
);
adminEvaluatorApplicationsRouter.post(
  '/:applicationId/reject',
  validateCsrf,
  validate({ params: applicationIdParams, body: rejectApplicationBody }),
  Controller.reject,
);
