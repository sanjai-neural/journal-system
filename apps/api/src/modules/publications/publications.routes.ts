import { Router } from 'express';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { requireRecentStepUp } from '../../middlewares/require-recent-step-up.js';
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
import {
  adminPublicationsQuery,
  archiveQuery,
  assignIssueBody,
  citationQuery,
  createPublicationBody,
  identifierParams,
  onlineFirstQuery,
  publicationIdParams,
  publicIssueParams,
  unpublishBody,
  updatePublicationBody,
} from './publications.validation.js';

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

/** Mounted under /api/v1/public — no authentication (open-access archive). */
export const publicArchiveRouter = Router();

publicArchiveRouter.use(publicArchiveRateLimiter);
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
