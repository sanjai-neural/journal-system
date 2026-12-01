import { Router, type Request, type Response } from 'express';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { sendSuccess } from '../../utils/http-response.js';
import { ConferenceDecisionsService } from './conference-decisions.service.js';
import {
  conferenceDecisionParams,
  recordConferenceDecisionBody,
} from './conference-decisions.validation.js';

/** Mounted under /api/v1/admin/conference-papers (authentication + ADMIN role applied by the parent router). */
export const adminConferenceDecisionsRouter = Router();

const ok = (
  handler: (req: Request) => Promise<unknown>,
  options: { status?: number; message?: string } = {},
) =>
  asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await handler(req), options);
  });

adminConferenceDecisionsRouter.get(
  '/:paperId/decision',
  validate({ params: conferenceDecisionParams }),
  ok((req) => ConferenceDecisionsService.getStatus(req.params.paperId, req.user!)),
);
adminConferenceDecisionsRouter.post(
  '/:paperId/decision',
  validateCsrf,
  validate({ params: conferenceDecisionParams, body: recordConferenceDecisionBody }),
  ok(
    (req) =>
      ConferenceDecisionsService.record(
        req.params.paperId,
        req.body,
        req.user!,
        getRequestMeta(req),
      ),
    { status: 201 },
  ),
);
adminConferenceDecisionsRouter.delete(
  '/:paperId/decision',
  validateCsrf,
  validate({ params: conferenceDecisionParams }),
  ok(async (req) => {
    await ConferenceDecisionsService.clear(req.params.paperId, req.user!, getRequestMeta(req));
    return { cleared: true };
  }),
);
