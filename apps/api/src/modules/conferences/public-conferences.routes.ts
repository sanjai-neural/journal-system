import { Router, type Request, type Response } from 'express';
import { validate } from '../../middlewares/validate.middleware.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { streamFile } from '../../utils/stream-file.js';
import { missing } from './common.js';
import { ErrorCode } from '../../constants/http.constants.js';
import { PublicConferencesService } from './public-conferences.service.js';
import { ConferenceFilesService } from './conference-files.service.js';
import { prisma } from '../../db/client.js';
import { isConferencePublic } from './conference-visibility.js';
import { conferenceSlugParams, publicConferenceListQuery } from './conferences.validation.js';

/** Mounted under /api/v1/public/conferences (no authentication). */
export const publicConferencesRouter = Router();

publicConferencesRouter.get(
  '/',
  validate({ query: publicConferenceListQuery }),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await PublicConferencesService.list(req.query as never);
    sendSuccess(res, data);
  }),
);

publicConferencesRouter.get(
  '/:slug',
  validate({ params: conferenceSlugParams }),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await PublicConferencesService.getBySlug(req.params.slug);
    sendSuccess(res, data);
  }),
);

publicConferencesRouter.get(
  '/:slug/files/:fileId',
  asyncHandler(async (req: Request, res: Response, next) => {
    const conference = await prisma.conference.findUnique({ where: { slug: req.params.slug } });
    if (!conference || !isConferencePublic(conference)) {
      throw missing('Conference not found', ErrorCode.CONFERENCE_NOT_FOUND);
    }
    const file = await ConferenceFilesService.read(conference.id, req.params.fileId);
    streamFile(res, next, {
      absolutePath: file.absolutePath,
      fileName: file.fileName,
      mimeType: file.contentType,
      cacheControl: 'public, max-age=3600',
    });
  }),
);
