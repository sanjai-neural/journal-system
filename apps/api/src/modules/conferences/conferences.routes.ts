import { Router, type Request, type Response } from 'express';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { requireRecentStepUp } from '../../middlewares/require-recent-step-up.js';
import {
  handleConferenceFileUpload,
  type UploadRequest,
} from '../../middlewares/file-upload.middleware.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { sendSuccess } from '../../utils/http-response.js';
import { streamFile } from '../../utils/stream-file.js';
import { ConferencesService } from './conferences.service.js';
import { TracksService } from './tracks.service.js';
import { ConferenceFilesService } from './conference-files.service.js';
import { DeadlineExtensionsService } from './deadline-extensions.service.js';
import { ConferencePapersService } from './conference-papers.service.js';
import { ConferenceCommitteeService } from './conference-committee.service.js';
import { ConferenceReleaseService } from './conference-release.service.js';
import {
  listFailedConferenceDecisionEmails,
  retryFailedConferenceDecisionEmails,
} from './conference-release-email.service.js';
import {
  committeeMemberParams,
  conferenceFileParams,
  conferenceListQuery,
  conferenceParams,
  conferencePapersQuery,
  createConferenceBody,
  createExtensionBody,
  createTrackBody,
  extensionParams,
  inviteCommitteeMemberBody,
  reopenBody,
  reorderTracksBody,
  revokeExtensionBody,
  trackParams,
  updateConferenceBody,
  updateTrackBody,
  uploadConferenceFileFields,
  versionBody,
} from './conferences.validation.js';
import { versionQuery } from '../archive/archive.validation.js';

/** Mounted under /api/v1/admin/conferences (authentication + ADMIN role applied by the parent router). */
export const adminConferencesRouter = Router();

const ok = (
  handler: (req: Request) => Promise<unknown>,
  options: { status?: number; message?: string } = {},
) =>
  asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await handler(req), options);
  });

adminConferencesRouter.get(
  '/',
  validate({ query: conferenceListQuery }),
  ok((req) => ConferencesService.list(req.query as never)),
);
adminConferencesRouter.post(
  '/',
  validateCsrf,
  validate({ body: createConferenceBody }),
  ok((req) => ConferencesService.create(req.body, req.user!, getRequestMeta(req)), {
    status: HttpStatus.CREATED,
  }),
);
adminConferencesRouter.get(
  '/:conferenceId',
  validate({ params: conferenceParams }),
  ok((req) => ConferencesService.get(req.params.conferenceId)),
);
adminConferencesRouter.patch(
  '/:conferenceId',
  validateCsrf,
  validate({ params: conferenceParams, body: updateConferenceBody }),
  ok((req) =>
    ConferencesService.update(req.params.conferenceId, req.body, req.user!, getRequestMeta(req)),
  ),
);
adminConferencesRouter.delete(
  '/:conferenceId',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: conferenceParams, query: versionQuery }),
  ok(
    async (req) => {
      await ConferencesService.remove(
        req.params.conferenceId,
        Number(req.query.expectedVersion),
        req.user!,
        getRequestMeta(req),
      );
      return { deleted: true };
    },
    { status: HttpStatus.OK },
  ),
);

adminConferencesRouter.post(
  '/:conferenceId/publish',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: conferenceParams, body: versionBody }),
  ok((req) =>
    ConferencesService.publish(
      req.params.conferenceId,
      req.body.expectedVersion,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminConferencesRouter.post(
  '/:conferenceId/close-submissions',
  validateCsrf,
  validate({ params: conferenceParams, body: versionBody }),
  ok((req) =>
    ConferencesService.closeSubmissions(
      req.params.conferenceId,
      req.body.expectedVersion,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminConferencesRouter.post(
  '/:conferenceId/reopen-submissions',
  validateCsrf,
  validate({ params: conferenceParams, body: reopenBody }),
  ok((req) =>
    ConferencesService.reopenSubmissions(
      req.params.conferenceId,
      req.body.expectedVersion,
      req.body.newSubmissionDeadline?.toISOString(),
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminConferencesRouter.post(
  '/:conferenceId/archive',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: conferenceParams, body: versionBody }),
  ok((req) =>
    ConferencesService.archive(
      req.params.conferenceId,
      req.body.expectedVersion,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);

// ---- Program Committee (C3) ----
adminConferencesRouter.get(
  '/:conferenceId/committee',
  validate({ params: conferenceParams }),
  ok((req) => ConferenceCommitteeService.list(req.params.conferenceId)),
);
adminConferencesRouter.post(
  '/:conferenceId/committee',
  validateCsrf,
  validate({ params: conferenceParams, body: inviteCommitteeMemberBody }),
  ok(
    (req) =>
      ConferenceCommitteeService.invite(
        req.params.conferenceId,
        req.body,
        req.user!,
        getRequestMeta(req),
      ),
    { status: HttpStatus.CREATED },
  ),
);
adminConferencesRouter.post(
  '/:conferenceId/committee/:memberId/cancel',
  validateCsrf,
  validate({ params: committeeMemberParams }),
  ok(async (req) => {
    await ConferenceCommitteeService.cancel(
      req.params.conferenceId,
      req.params.memberId,
      req.user!,
      getRequestMeta(req),
    );
    return { cancelled: true };
  }),
);
adminConferencesRouter.post(
  '/:conferenceId/start-review',
  validateCsrf,
  validate({ params: conferenceParams, body: versionBody }),
  ok((req) =>
    ConferencesService.startReview(
      req.params.conferenceId,
      req.body.expectedVersion,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);

// ---- Batch decision release (C3c) ----
adminConferencesRouter.get(
  '/:conferenceId/release-preview',
  validate({ params: conferenceParams }),
  ok((req) => ConferenceReleaseService.getPreview(req.params.conferenceId)),
);
adminConferencesRouter.post(
  '/:conferenceId/release-decisions',
  requireRecentStepUp(),
  validateCsrf,
  validate({ params: conferenceParams, body: versionBody }),
  ok((req) =>
    ConferenceReleaseService.release(
      req.params.conferenceId,
      req.body.expectedVersion,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminConferencesRouter.get(
  '/:conferenceId/failed-release-emails',
  validate({ params: conferenceParams }),
  ok((req) => listFailedConferenceDecisionEmails(req.params.conferenceId)),
);
adminConferencesRouter.post(
  '/:conferenceId/retry-failed-release-emails',
  validateCsrf,
  validate({ params: conferenceParams }),
  ok((req) =>
    retryFailedConferenceDecisionEmails(req.params.conferenceId, req.user!, getRequestMeta(req)),
  ),
);

// ---- Tracks ----
adminConferencesRouter.get(
  '/:conferenceId/tracks',
  validate({ params: conferenceParams }),
  ok((req) => TracksService.list(req.params.conferenceId)),
);
adminConferencesRouter.post(
  '/:conferenceId/tracks',
  validateCsrf,
  validate({ params: conferenceParams, body: createTrackBody }),
  ok(
    (req) =>
      TracksService.create(req.params.conferenceId, req.body, req.user!, getRequestMeta(req)),
    {
      status: HttpStatus.CREATED,
    },
  ),
);
adminConferencesRouter.patch(
  '/:conferenceId/tracks/:trackId',
  validateCsrf,
  validate({ params: trackParams, body: updateTrackBody }),
  ok((req) =>
    TracksService.update(
      req.params.conferenceId,
      req.params.trackId,
      req.body,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminConferencesRouter.put(
  '/:conferenceId/tracks/reorder',
  validateCsrf,
  validate({ params: conferenceParams, body: reorderTracksBody }),
  ok((req) =>
    TracksService.reorder(
      req.params.conferenceId,
      req.body.trackIds,
      req.user!,
      getRequestMeta(req),
    ),
  ),
);
adminConferencesRouter.delete(
  '/:conferenceId/tracks/:trackId',
  validateCsrf,
  validate({ params: trackParams }),
  ok(async (req) => {
    await TracksService.remove(
      req.params.conferenceId,
      req.params.trackId,
      req.user!,
      getRequestMeta(req),
    );
    return { deleted: true };
  }),
);

// ---- Files ----
adminConferencesRouter.get(
  '/:conferenceId/files',
  validate({ params: conferenceParams }),
  ok((req) => ConferenceFilesService.list(req.params.conferenceId)),
);
adminConferencesRouter.post(
  '/:conferenceId/files',
  validate({ params: conferenceParams }),
  handleConferenceFileUpload,
  validateCsrf,
  asyncHandler(async (req: UploadRequest, res: Response) => {
    const parsed = uploadConferenceFileFields.parse(req.upload?.fields ?? {});
    const file = req.upload?.files.file;
    if (!file) {
      throw new AppError(
        'A file is required.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.NO_MANUSCRIPT_UPLOADED,
      );
    }
    const result = await ConferenceFilesService.upload(
      req.params.conferenceId,
      parsed.kind,
      parsed.title,
      { buffer: file.buffer, originalName: file.originalName },
      req.user!,
      getRequestMeta(req),
    );
    sendSuccess(res, result, { status: HttpStatus.CREATED });
  }),
);
adminConferencesRouter.get(
  '/:conferenceId/files/:fileId',
  validate({ params: conferenceFileParams }),
  asyncHandler(async (req: Request, res: Response, next) => {
    const file = await ConferenceFilesService.read(req.params.conferenceId, req.params.fileId);
    streamFile(res, next, {
      absolutePath: file.absolutePath,
      fileName: file.fileName,
      mimeType: file.contentType,
      cacheControl: 'private, no-store',
    });
  }),
);
adminConferencesRouter.delete(
  '/:conferenceId/files/:fileId',
  validateCsrf,
  validate({ params: conferenceFileParams }),
  ok(async (req) => {
    await ConferenceFilesService.remove(
      req.params.conferenceId,
      req.params.fileId,
      req.user!,
      getRequestMeta(req),
    );
    return { deleted: true };
  }),
);

// ---- Deadline extensions ----
adminConferencesRouter.get(
  '/:conferenceId/deadline-extensions',
  validate({ params: conferenceParams }),
  ok((req) => DeadlineExtensionsService.list(req.params.conferenceId)),
);
adminConferencesRouter.post(
  '/:conferenceId/deadline-extensions',
  validateCsrf,
  validate({ params: conferenceParams, body: createExtensionBody }),
  ok(
    (req) =>
      DeadlineExtensionsService.create(
        req.params.conferenceId,
        req.body,
        req.user!,
        getRequestMeta(req),
      ),
    { status: HttpStatus.CREATED },
  ),
);
adminConferencesRouter.post(
  '/:conferenceId/deadline-extensions/:extensionId/revoke',
  validateCsrf,
  validate({ params: extensionParams, body: revokeExtensionBody }),
  ok(async (req) => {
    await DeadlineExtensionsService.revoke(
      req.params.conferenceId,
      req.params.extensionId,
      req.body.reason ?? undefined,
      req.user!,
      getRequestMeta(req),
    );
    return { revoked: true };
  }),
);

// ---- Submissions queue (screening) ----
adminConferencesRouter.get(
  '/:conferenceId/papers',
  validate({ params: conferenceParams, query: conferencePapersQuery }),
  ok((req) => ConferencePapersService.list(req.params.conferenceId, req.query as never)),
);
