import { Router } from 'express';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { requireRecentStepUp } from '../../middlewares/require-recent-step-up.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import {
  handleCameraReadyUpload,
  handleOptionalCameraReadyUpload,
} from '../../middlewares/file-upload.middleware.js';
import {
  downloadRateLimiter,
  publicArchiveRateLimiter,
  uploadRateLimiter,
} from '../../middlewares/rate-limit.middleware.js';
import { PublicationsController } from './publications.controller.js';
import { PublicJournalsService } from '../journals/public-journals.service.js';
import {
  adminPublicationsQuery,
  archiveQuery,
  assignIssueBody,
  citationQuery,
  createPublicationBody,
  identifierParams,
  journalSlugParams,
  onlineFirstQuery,
  publicationIdParams,
  publicIssueParams,
  unpublishBody,
  updatePublicationBody,
} from './publications.validation.js';
import {
  attachDefaultJournal,
  attachJournalFromSlug,
} from '../journals/journal-context.middleware.js';

/** Mounted under /api/v1/admin (authentication + ADMIN role are applied by the parent router). */
export const adminPublicationsRouter = Router();

adminPublicationsRouter.get('/production-queue', PublicationsController.productionQueue);
adminPublicationsRouter.get(
  '/publications',
  validate({ query: adminPublicationsQuery }),
  PublicationsController.list,
);
adminPublicationsRouter.post(
  '/publications',
  validateCsrf,
  validate({ body: createPublicationBody }),
  PublicationsController.create,
);
adminPublicationsRouter.get(
  '/publications/:publicationId',
  validate({ params: publicationIdParams }),
  PublicationsController.get,
);
adminPublicationsRouter.patch(
  '/publications/:publicationId',
  validateCsrf,
  validate({ params: publicationIdParams, body: updatePublicationBody }),
  PublicationsController.update,
);
adminPublicationsRouter.post(
  '/publications/:publicationId/publish',
  requireRecentStepUp(),
  validateCsrf,
  uploadRateLimiter,
  validate({ params: publicationIdParams }),
  handleCameraReadyUpload,
  PublicationsController.publish,
);
adminPublicationsRouter.put(
  '/publications/:publicationId/camera-ready',
  validateCsrf,
  uploadRateLimiter,
  validate({ params: publicationIdParams }),
  handleCameraReadyUpload,
  PublicationsController.uploadCameraReady,
);
adminPublicationsRouter.post(
  '/publications/:publicationId/publish-online-first',
  requireRecentStepUp(),
  validateCsrf,
  uploadRateLimiter,
  validate({ params: publicationIdParams }),
  handleOptionalCameraReadyUpload,
  PublicationsController.publishOnlineFirst,
);
adminPublicationsRouter.post(
  '/publications/:publicationId/assign-issue',
  validateCsrf,
  validate({ params: publicationIdParams, body: assignIssueBody }),
  PublicationsController.assignIssue,
);
adminPublicationsRouter.post(
  '/publications/:publicationId/unpublish',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: publicationIdParams, body: unpublishBody }),
  PublicationsController.unpublish,
);

/**
 * Mounted under /api/v1/public — no authentication (open-access archive). The default journal's alias: the
 * exact routes this chunk found already here, now scoped to the default journal (AGENTS.md §3.6, chunk 2) so
 * no bookmarked link breaks.
 */
export const publicArchiveRouter = Router();

publicArchiveRouter.use(publicArchiveRateLimiter);
publicArchiveRouter.use(attachDefaultJournal);
publicArchiveRouter.get(
  '/archive/papers',
  validate({ query: archiveQuery }),
  PublicationsController.archiveSearch,
);
publicArchiveRouter.get('/archive/volumes', PublicationsController.archiveVolumes);
publicArchiveRouter.get('/archive/issues', PublicationsController.archiveIssues);
publicArchiveRouter.get(
  '/archive/issues/:issueId',
  validate({ params: publicIssueParams }),
  PublicationsController.archiveIssue,
);
publicArchiveRouter.get(
  '/archive/issues/:issueId/cover',
  validate({ params: publicIssueParams }),
  PublicationsController.archiveIssueCover,
);
publicArchiveRouter.get('/archive/current-issue', PublicationsController.archiveCurrentIssue);
publicArchiveRouter.get(
  '/archive/online-first',
  validate({ query: onlineFirstQuery }),
  PublicationsController.archiveOnlineFirst,
);
publicArchiveRouter.get(
  '/archive/papers/:identifier',
  validate({ params: identifierParams }),
  PublicationsController.archiveDetail,
);
publicArchiveRouter.get(
  '/archive/papers/:identifier/citation',
  validate({ params: identifierParams, query: citationQuery }),
  PublicationsController.archiveCitation,
);
publicArchiveRouter.get(
  '/archive/papers/:identifier/download',
  downloadRateLimiter,
  validate({ params: identifierParams }),
  PublicationsController.archiveDownload,
);

/**
 * Mounted under /api/v1/public/journals — no authentication. Multi-journal support (AGENTS.md §3.6, chunk
 * 2): the author-facing/public linked-list routes proper (design §4.4/§7) are a later chunk; this is only
 * the minimal public journal list plus every bare /archive/... route above, mirrored per journal by slug.
 */
export const publicJournalsRouter = Router();

publicJournalsRouter.use(publicArchiveRateLimiter);
publicJournalsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await PublicJournalsService.list());
  }),
);
publicJournalsRouter.get(
  '/:journalSlug/archive/papers',
  validate({ params: journalSlugParams, query: archiveQuery }),
  attachJournalFromSlug(),
  PublicationsController.archiveSearch,
);
publicJournalsRouter.get(
  '/:journalSlug/archive/volumes',
  validate({ params: journalSlugParams }),
  attachJournalFromSlug(),
  PublicationsController.archiveVolumes,
);
publicJournalsRouter.get(
  '/:journalSlug/archive/issues',
  validate({ params: journalSlugParams }),
  attachJournalFromSlug(),
  PublicationsController.archiveIssues,
);
publicJournalsRouter.get(
  '/:journalSlug/archive/issues/:issueId',
  validate({ params: journalSlugParams.merge(publicIssueParams) }),
  attachJournalFromSlug(),
  PublicationsController.archiveIssue,
);
publicJournalsRouter.get(
  '/:journalSlug/archive/issues/:issueId/cover',
  validate({ params: journalSlugParams.merge(publicIssueParams) }),
  attachJournalFromSlug(),
  PublicationsController.archiveIssueCover,
);
publicJournalsRouter.get(
  '/:journalSlug/archive/current-issue',
  validate({ params: journalSlugParams }),
  attachJournalFromSlug(),
  PublicationsController.archiveCurrentIssue,
);
publicJournalsRouter.get(
  '/:journalSlug/archive/online-first',
  validate({ params: journalSlugParams, query: onlineFirstQuery }),
  attachJournalFromSlug(),
  PublicationsController.archiveOnlineFirst,
);
publicJournalsRouter.get(
  '/:journalSlug/archive/papers/:identifier',
  validate({ params: journalSlugParams.merge(identifierParams) }),
  attachJournalFromSlug(),
  PublicationsController.archiveDetail,
);
publicJournalsRouter.get(
  '/:journalSlug/archive/papers/:identifier/citation',
  validate({ params: journalSlugParams.merge(identifierParams), query: citationQuery }),
  attachJournalFromSlug(),
  PublicationsController.archiveCitation,
);
publicJournalsRouter.get(
  '/:journalSlug/archive/papers/:identifier/download',
  downloadRateLimiter,
  validate({ params: journalSlugParams.merge(identifierParams) }),
  attachJournalFromSlug(),
  PublicationsController.archiveDownload,
);
