import { Router, type Request, type Response } from 'express';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { requireRecentStepUp } from '../../middlewares/require-recent-step-up.js';
import { HttpStatus } from '../../constants/http.constants.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { sendSuccess } from '../../utils/http-response.js';
import { JournalsService } from './journals.service.js';
import { JournalSubjectCategoriesService } from './journal-subject-categories.service.js';
import {
  createJournalBody,
  createSubjectCategoryBody,
  journalListQuery,
  journalParams,
  subjectCategoryParams,
  updateJournalBody,
  updateSubjectCategoryBody,
  versionBody,
  versionQuery,
} from './journals.validation.js';

/** Mounted under /api/v1/admin/journals (authentication + ADMIN role applied by the parent router). */
export const adminJournalsRouter = Router();

const ok = (handler: (req: Request) => Promise<unknown>, options: { status?: number } = {}) =>
  asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await handler(req), options);
  });

adminJournalsRouter.get(
  '/',
  validate({ query: journalListQuery }),
  ok((req) => JournalsService.list(req.query as never)),
);
adminJournalsRouter.post(
  '/',
  validateCsrf,
  validate({ body: createJournalBody }),
  ok((req) => JournalsService.create(req.body, req.user!, getRequestMeta(req)), {
    status: HttpStatus.CREATED,
  }),
);
adminJournalsRouter.get(
  '/:journalId',
  validate({ params: journalParams }),
  ok((req) => JournalsService.get(req.params.journalId)),
);
adminJournalsRouter.patch(
  '/:journalId',
  validateCsrf,
  validate({ params: journalParams, body: updateJournalBody }),
  ok((req) =>
    JournalsService.update(req.params.journalId, req.body, req.user!, getRequestMeta(req)),
  ),
);
adminJournalsRouter.delete(
  '/:journalId',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: journalParams, query: versionQuery }),
  ok(
    async (req) => {
      await JournalsService.remove(
        req.params.journalId,
        Number(req.query.expectedVersion),
        req.user!,
        getRequestMeta(req),
      );
      return { deleted: true };
    },
    { status: HttpStatus.OK },
  ),
);
adminJournalsRouter.post(
  '/:journalId/archive',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: journalParams, body: versionBody }),
  ok((req) =>
    JournalsService.archive(
      req.params.journalId,
      req.body.expectedVersion,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminJournalsRouter.post(
  '/:journalId/unarchive',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: journalParams, body: versionBody }),
  ok((req) =>
    JournalsService.unarchive(
      req.params.journalId,
      req.body.expectedVersion,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);

// ---- Subject categories ----
adminJournalsRouter.get(
  '/:journalId/subject-categories',
  validate({ params: journalParams }),
  ok((req) => JournalSubjectCategoriesService.list(req.params.journalId)),
);
adminJournalsRouter.post(
  '/:journalId/subject-categories',
  validateCsrf,
  validate({ params: journalParams, body: createSubjectCategoryBody }),
  ok(
    (req) =>
      JournalSubjectCategoriesService.create(
        req.params.journalId,
        req.body,
        req.user!,
        getRequestMeta(req),
      ),
    { status: HttpStatus.CREATED },
  ),
);
adminJournalsRouter.patch(
  '/:journalId/subject-categories/:categoryId',
  validateCsrf,
  validate({ params: subjectCategoryParams, body: updateSubjectCategoryBody }),
  ok((req) =>
    JournalSubjectCategoriesService.update(
      req.params.journalId,
      req.params.categoryId,
      req.body,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
