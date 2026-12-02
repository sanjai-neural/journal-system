import { Router, type Request, type Response } from 'express';
import { validate } from '../../middlewares/validate.middleware.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { AuthorJournalsService } from './author-journals.service.js';
import { authorIssuesQuery, authorJournalParams } from './author-journals.validation.js';

/**
 * Mounted under /api/v1/author/journals (authentication + AUTHOR role already applied by the parent
 * author router). Design §4.4's four linked-list endpoints for "Paper position."
 */
export const authorJournalsRouter = Router();

const ok = (handler: (req: Request) => Promise<unknown>) =>
  asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await handler(req));
  });

authorJournalsRouter.get(
  '/',
  ok(() => AuthorJournalsService.listJournals()),
);
authorJournalsRouter.get(
  '/:journalId/volumes',
  validate({ params: authorJournalParams }),
  ok((req) => AuthorJournalsService.listVolumes(req.params.journalId)),
);
authorJournalsRouter.get(
  '/:journalId/issues',
  validate({ params: authorJournalParams, query: authorIssuesQuery }),
  ok((req) =>
    AuthorJournalsService.listIssues(
      req.params.journalId,
      req.query.volumeId as string | undefined,
    ),
  ),
);
authorJournalsRouter.get(
  '/:journalId/subject-categories',
  validate({ params: authorJournalParams }),
  ok((req) => AuthorJournalsService.listSubjectCategories(req.params.journalId)),
);
