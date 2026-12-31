import type { Request, Response } from 'express';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { requireUser } from '../../middlewares/authenticate.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { UploadRequest } from '../../middlewares/file-upload.middleware.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { streamFile } from '../../utils/stream-file.js';
import { EvaluatorApplicationsService } from './evaluator-applications.service.js';
import { submitApplicationSchema } from './evaluator-applications.validation.js';

const idOf = (req: Request): string => req.params.applicationId;

export const EvaluatorApplicationsController = {
  /** POST /public/evaluator-applications — multipart: text fields, a `cv` file and a `photo` file. */
  submit: asyncHandler(async (req: Request, res: Response) => {
    const upload = (req as UploadRequest).upload;
    if (!upload) {
      throw new AppError(
        'No upload payload received.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.BAD_REQUEST,
      );
    }
    const input = submitApplicationSchema.parse(upload.fields);
    const cv = upload.files.cv;
    if (!cv) {
      throw new AppError(
        'Please attach your CV (PDF or DOCX).',
        HttpStatus.BAD_REQUEST,
        ErrorCode.CV_REQUIRED,
      );
    }
    const photo = upload.files.photo;
    if (!photo) {
      throw new AppError(
        'Please add a profile photo (JPG, PNG or WebP).',
        HttpStatus.BAD_REQUEST,
        ErrorCode.PHOTO_REQUIRED,
      );
    }
    const result = await EvaluatorApplicationsService.submit(input, cv, photo, getRequestMeta(req));
    sendSuccess(res, result, { status: HttpStatus.ACCEPTED });
  }),

  list: asyncHandler(async (req: Request, res: Response) => {
    const { data, meta } = await EvaluatorApplicationsService.list(
      req.query as unknown as Parameters<typeof EvaluatorApplicationsService.list>[0],
    );
    sendSuccess(res, data, { meta });
  }),

  get: asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await EvaluatorApplicationsService.getById(idOf(req)));
  }),

  downloadCv: (req: Request, res: Response, next: (err?: unknown) => void): void => {
    EvaluatorApplicationsService.downloadCv(idOf(req), requireUser(req), getRequestMeta(req))
      .then((file) =>
        streamFile(res, next, {
          absolutePath: file.filePath,
          mimeType: file.mimeType,
          fileName: file.fileName,
        }),
      )
      .catch(next);
  },

  photo: (req: Request, res: Response, next: (err?: unknown) => void): void => {
    EvaluatorApplicationsService.photoFile(idOf(req))
      .then((file) => streamFile(res, next, file))
      .catch(next);
  },

  approve: asyncHandler(async (req: Request, res: Response) => {
    const data = await EvaluatorApplicationsService.approve(
      idOf(req),
      requireUser(req),
      (req.body as { notes?: string }).notes,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { message: 'Application approved and invitation sent.' });
  }),

  reject: asyncHandler(async (req: Request, res: Response) => {
    const data = await EvaluatorApplicationsService.reject(
      idOf(req),
      requireUser(req),
      (req.body as { notes: string }).notes,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { message: 'Application rejected.' });
  }),
};
