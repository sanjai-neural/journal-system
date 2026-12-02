import { Router, type Request, type Response } from 'express';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { requireRecentStepUp } from '../../middlewares/require-recent-step-up.js';
import { handleCoverUpload, type UploadRequest } from '../../middlewares/file-upload.middleware.js';
import { uploadRateLimiter } from '../../middlewares/rate-limit.middleware.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { sendSuccess } from '../../utils/http-response.js';
import { streamFile } from '../../utils/stream-file.js';
import { FileStorageService } from '../papers/file-storage.service.js';
import {
  addArticleBody,
  createIssueBody,
  createVolumeBody,
  issueArticleParams,
  issueParams,
  issuesQuery,
  pageApplyBody,
  pagePreviewBody,
  reorderBody,
  scheduleBody,
  settingsBody,
  settingsQuery,
  updateIssueBody,
  updateVolumeBody,
  versionBody,
  versionQuery,
  volumeParams,
} from './archive.validation.js';
import { ContentsService } from './contents.service.js';
import { IssuesService } from './issues.service.js';
import { releaseNow } from './release.service.js';
import { SettingsService } from './settings.service.js';
import { VolumesService } from './volumes.service.js';

/** Mounted under /api/v1/admin/archive (authentication + ADMIN role are applied by the parent router). */
export const adminArchiveRouter = Router();

/** The expected version of a request that carries it in the query string. */
const queryVersion = (req: Request): number => Number(req.query.expectedVersion);

const ok = (
  handler: (req: Request) => Promise<unknown>,
  options: { status?: number; message?: string } = {},
) =>
  asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await handler(req), options);
  });

// ---- Journal details ----
adminArchiveRouter.get(
  '/settings',
  validate({ query: settingsQuery }),
  ok((req) => SettingsService.get(req.query.journalId as string | undefined)),
);
adminArchiveRouter.put(
  '/settings',
  requireRecentStepUp(),
  validateCsrf,
  validate({ body: settingsBody }),
  ok((req) => SettingsService.update(req.body, req.user!, getRequestMeta(req)), {
    message: 'Journal details saved.',
  }),
);

// ---- Volumes ----
adminArchiveRouter.get(
  '/volumes',
  ok(() => VolumesService.list()),
);
adminArchiveRouter.post(
  '/volumes',
  validateCsrf,
  validate({ body: createVolumeBody }),
  ok((req) => VolumesService.create(req.body, req.user!, getRequestMeta(req)), {
    status: HttpStatus.CREATED,
  }),
);
adminArchiveRouter.patch(
  '/volumes/:volumeId',
  validateCsrf,
  validate({ params: volumeParams, body: updateVolumeBody }),
  ok((req) => VolumesService.update(req.params.volumeId, req.body, req.user!, getRequestMeta(req))),
);
adminArchiveRouter.post(
  '/volumes/:volumeId/close',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: volumeParams, body: versionBody }),
  ok((req) =>
    VolumesService.close(
      req.params.volumeId,
      req.body.expectedVersion,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminArchiveRouter.delete(
  '/volumes/:volumeId',
  validateCsrf,
  validate({ params: volumeParams, query: versionQuery }),
  ok((req) =>
    VolumesService.remove(req.params.volumeId, queryVersion(req), req.user!, getRequestMeta(req)),
  ),
);

// ---- Issues ----
adminArchiveRouter.get(
  '/issues',
  validate({ query: issuesQuery }),
  ok((req) => IssuesService.list(req.query as Parameters<typeof IssuesService.list>[0])),
);
adminArchiveRouter.post(
  '/issues',
  validateCsrf,
  validate({ body: createIssueBody }),
  ok((req) => IssuesService.create(req.body, req.user!, getRequestMeta(req)), {
    status: HttpStatus.CREATED,
  }),
);
adminArchiveRouter.get(
  '/issues/:issueId',
  validate({ params: issueParams }),
  ok((req) => IssuesService.get(req.params.issueId)),
);
adminArchiveRouter.patch(
  '/issues/:issueId',
  validateCsrf,
  validate({ params: issueParams, body: updateIssueBody }),
  ok((req) => IssuesService.update(req.params.issueId, req.body, req.user!, getRequestMeta(req))),
);
adminArchiveRouter.delete(
  '/issues/:issueId',
  validateCsrf,
  validate({ params: issueParams, query: versionQuery }),
  ok((req) =>
    IssuesService.remove(req.params.issueId, queryVersion(req), req.user!, getRequestMeta(req)),
  ),
);

// ---- Issue lifecycle ----
const transitions = {
  open: IssuesService.open.bind(IssuesService),
  unschedule: IssuesService.unschedule.bind(IssuesService),
};
for (const [name, run] of Object.entries(transitions)) {
  adminArchiveRouter.post(
    `/issues/:issueId/${name}`,
    validateCsrf,
    validate({ params: issueParams, body: versionBody }),
    ok((req) => run(req.params.issueId, req.body.expectedVersion, req.user!, getRequestMeta(req))),
  );
}
adminArchiveRouter.post(
  '/issues/:issueId/close',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: issueParams, body: versionBody }),
  ok((req) =>
    IssuesService.close(
      req.params.issueId,
      req.body.expectedVersion,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminArchiveRouter.post(
  '/issues/:issueId/schedule',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: issueParams, body: scheduleBody }),
  ok((req) => IssuesService.schedule(req.params.issueId, req.body, req.user!, getRequestMeta(req))),
);
adminArchiveRouter.post(
  '/issues/:issueId/release',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: issueParams, body: versionBody }),
  ok(
    async (req) => {
      await releaseNow(
        req.params.issueId,
        req.body.expectedVersion,
        req.user!,
        getRequestMeta(req),
      );
      return IssuesService.get(req.params.issueId);
    },
    { message: 'Issue released.' },
  ),
);

// ---- Issue contents ----
adminArchiveRouter.get(
  '/issues/:issueId/candidates',
  validate({ params: issueParams }),
  ok((req) => ContentsService.candidates(req.params.issueId)),
);
adminArchiveRouter.post(
  '/issues/:issueId/articles',
  validateCsrf,
  validate({ params: issueParams, body: addArticleBody }),
  ok((req) => ContentsService.add(req.params.issueId, req.body, req.user!, getRequestMeta(req))),
);
adminArchiveRouter.delete(
  '/issues/:issueId/articles/:publicationId',
  validateCsrf,
  validate({ params: issueArticleParams, query: versionQuery }),
  ok((req) =>
    ContentsService.remove(
      req.params.issueId,
      req.params.publicationId,
      queryVersion(req),
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminArchiveRouter.put(
  '/issues/:issueId/order',
  validateCsrf,
  validate({ params: issueParams, body: reorderBody }),
  ok((req) =>
    ContentsService.reorder(req.params.issueId, req.body, req.user!, getRequestMeta(req)),
  ),
);
adminArchiveRouter.get(
  '/issues/:issueId/preview',
  validate({ params: issueParams }),
  ok((req) => IssuesService.preview(req.params.issueId)),
);
adminArchiveRouter.post(
  '/issues/:issueId/page-ranges/preview',
  validateCsrf,
  validate({ params: issueParams, body: pagePreviewBody }),
  ok((req) => ContentsService.previewPageRanges(req.params.issueId, req.body.firstPage)),
);
adminArchiveRouter.post(
  '/issues/:issueId/page-ranges/apply',
  validateCsrf,
  validate({ params: issueParams, body: pageApplyBody }),
  ok((req) =>
    ContentsService.applyPageRanges(req.params.issueId, req.body, req.user!, getRequestMeta(req)),
  ),
);

// ---- Cover image (private storage; editors see it here, the public only after release) ----
adminArchiveRouter.get(
  '/issues/:issueId/cover',
  validate({ params: issueParams }),
  (req, res, next) => {
    IssuesService.coverKey(req.params.issueId)
      .then((key) =>
        streamFile(res, next, {
          absolutePath: FileStorageService.getAbsolutePath(key),
          mimeType: key.endsWith('.png') ? 'image/png' : 'image/jpeg',
          fileName: `cover.${key.split('.').pop()}`,
        }),
      )
      .catch(next);
  },
);
adminArchiveRouter.put(
  '/issues/:issueId/cover',
  validateCsrf,
  uploadRateLimiter,
  validate({ params: issueParams, query: versionQuery }),
  handleCoverUpload,
  ok((req) => {
    const file = (req as UploadRequest).upload?.files.cover;
    if (!file) {
      throw new AppError(
        'The cover image (field "cover") is required.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
      );
    }
    return IssuesService.setCover(
      req.params.issueId,
      queryVersion(req),
      { buffer: file.buffer },
      req.user!,
      getRequestMeta(req),
    );
  }),
);
adminArchiveRouter.delete(
  '/issues/:issueId/cover',
  validateCsrf,
  validate({ params: issueParams, query: versionQuery }),
  ok((req) =>
    IssuesService.setCover(
      req.params.issueId,
      queryVersion(req),
      null,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);

// ---- Papers waiting for an issue ----
adminArchiveRouter.get(
  '/unassigned',
  ok(() => ContentsService.unassigned()),
);
