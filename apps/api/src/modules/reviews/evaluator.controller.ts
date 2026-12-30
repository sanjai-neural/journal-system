import type { NextFunction, Request, Response } from 'express';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import type { UploadRequest } from '../../middlewares/file-upload.middleware.js';
import { reviewerPhotoFile } from './reviewer-photo.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { AssignmentResponseService } from '../assignments/assignment-response.service.js';
import { ConferenceCommitteeService } from '../conferences/conference-committee.service.js';
import { ReviewsService } from './reviews.service.js';
import { streamFile } from '../../utils/stream-file.js';
import { EvaluatorProfileService } from './evaluator-profile.service.js';
import { EvaluatorHistoryService } from './evaluator-history.service.js';
import { DecisionLetterService } from '../papers/decision-letter.service.js';

export class EvaluatorController {
  // ---- Self-service profile, availability and workload ----
  public static getProfile = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await EvaluatorProfileService.getProfile(req.user!.id));
  });

  public static updateProfile = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(
      res,
      await EvaluatorProfileService.updateProfile(req.user!.id, req.body, getRequestMeta(req)),
      { message: 'Profile updated.' },
    );
  });

  public static photo = (req: Request, res: Response, next: NextFunction): void => {
    reviewerPhotoFile(req.user!.id)
      .then((file) => streamFile(res, next, file))
      .catch(next);
  };

  public static replacePhoto = asyncHandler(async (req: Request, res: Response) => {
    const photo = (req as UploadRequest).upload?.files.photo;
    if (!photo) {
      throw new AppError(
        'Please choose a profile photo.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.PHOTO_REQUIRED,
      );
    }
    sendSuccess(
      res,
      await EvaluatorProfileService.replacePhoto(req.user!.id, photo.buffer, getRequestMeta(req)),
      { message: 'Profile photo updated.' },
    );
  });

  public static workload = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await EvaluatorProfileService.getWorkload(req.user!.id));
  });

  public static history = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await EvaluatorHistoryService.getHistory(req.user!.id));
  });

  public static certificate = asyncHandler(async (req: Request, res: Response) => {
    const file = await EvaluatorHistoryService.buildCertificate(
      req.params.assignmentId,
      req.user!.id,
      getRequestMeta(req),
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Content-Length', String(file.buffer.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).end(file.buffer);
  });

  public static decisionLetter = asyncHandler(async (req: Request, res: Response) => {
    const file = await DecisionLetterService.buildForEvaluator(
      req.params.assignmentId,
      req.user!.id,
      Number(req.query.round),
      getRequestMeta(req),
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Content-Length', String(file.buffer.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).end(file.buffer);
  });

  // ---- Token (public) invitation flow ----
  public static getInvitation = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await AssignmentResponseService.getInvitationDetails(req.params.token));
  });

  public static respondByToken = asyncHandler(async (req: Request, res: Response) => {
    const data = await AssignmentResponseService.respondByToken(
      req.params.token,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data);
  });

  // ---- Authenticated evaluator actions ----
  public static respond = asyncHandler(async (req: Request, res: Response) => {
    const data = await AssignmentResponseService.respondAsEvaluator(
      req.params.assignmentId,
      req.user!.id,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data);
  });

  public static declareConflict = asyncHandler(async (req: Request, res: Response) => {
    const data = await AssignmentResponseService.declareConflict(
      req.params.assignmentId,
      req.user!.id,
      req.body.reason,
      getRequestMeta(req),
    );
    sendSuccess(res, data);
  });

  // ---- Program Committee invitations (C3) ----
  public static getCommitteeInvitation = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await ConferenceCommitteeService.getInvitationDetails(req.params.token));
  });

  public static respondToCommitteeInvitationByToken = asyncHandler(
    async (req: Request, res: Response) => {
      const data = await ConferenceCommitteeService.respondByToken(
        req.params.token,
        req.body,
        getRequestMeta(req),
      );
      sendSuccess(res, data);
    },
  );

  public static respondToCommitteeInvitation = asyncHandler(async (req: Request, res: Response) => {
    const data = await ConferenceCommitteeService.respondAsEvaluator(
      req.params.memberId,
      req.user!.id,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data);
  });

  // ---- Review workspace ----
  public static dashboard = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await ReviewsService.dashboard(req.user!.id));
  });

  public static listAssignments = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await ReviewsService.listAssignments(req.user!.id));
  });

  public static getAssignment = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await ReviewsService.getAssignment(req.params.assignmentId, req.user!.id));
  });

  public static manuscript = asyncHandler(async (req: Request, res: Response, next) => {
    const file = await ReviewsService.openManuscript(
      req.params.assignmentId,
      req.user!.id,
      getRequestMeta(req),
    );
    streamFile(res, next, {
      absolutePath: file.filePath,
      mimeType: file.mimeType,
      fileName: file.fileName,
    });
  });

  public static saveDraft = asyncHandler(async (req: Request, res: Response) => {
    const data = await ReviewsService.saveDraft(
      req.params.assignmentId,
      req.user!.id,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { message: 'Draft saved.' });
  });

  public static submitReview = asyncHandler(async (req: Request, res: Response) => {
    const data = await ReviewsService.submitReview(
      req.params.assignmentId,
      req.user!.id,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { status: 201 });
  });

  public static peerReview = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await ReviewsService.getPeerReview(req.params.assignmentId, req.user!.id));
  });
}
