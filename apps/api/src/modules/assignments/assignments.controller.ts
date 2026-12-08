import type { Request, Response } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { HttpStatus } from '../../constants/http.constants.js';
import { AssignmentsService } from './assignments.service.js';
import { ReviewQualityService } from './review-quality.service.js';
import { EvaluatorSuggestionService } from './evaluator-suggestion.service.js';

export class AssignmentsController {
  public static listEvaluators = asyncHandler(async (req: Request, res: Response) => {
    const result = await AssignmentsService.listEvaluators(
      req.query as unknown as Parameters<typeof AssignmentsService.listEvaluators>[0],
    );
    sendSuccess(res, result.items, { meta: result.meta });
  });

  public static listCandidates = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await AssignmentsService.listCandidates(req.params.paperId));
  });

  public static suggest = asyncHandler(async (req: Request, res: Response) => {
    const { limit } = req.query as unknown as { limit: number };
    sendSuccess(res, await EvaluatorSuggestionService.suggest(req.params.paperId, limit));
  });

  public static assign = asyncHandler(async (req: Request, res: Response) => {
    const data = await AssignmentsService.assignEvaluators(
      req.params.paperId,
      req.user!,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { status: HttpStatus.CREATED });
  });

  public static continueWithPanel = asyncHandler(async (req: Request, res: Response) => {
    const data = await AssignmentsService.continueWithPanel(
      req.params.paperId,
      req.user!,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { status: HttpStatus.CREATED });
  });

  public static reviewPanel = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await AssignmentsService.getReviewPanel(req.params.paperId));
  });

  public static replaceSlot = asyncHandler(async (req: Request, res: Response) => {
    const data = await AssignmentsService.replaceSlot(
      req.params.paperId,
      Number(req.params.slotNumber),
      req.user!,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { status: HttpStatus.CREATED });
  });

  public static assignSlot = asyncHandler(async (req: Request, res: Response) => {
    const data = await AssignmentsService.assignSlot(
      req.params.paperId,
      Number(req.params.slotNumber),
      req.user!,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data);
  });

  public static cancel = asyncHandler(async (req: Request, res: Response) => {
    const data = await AssignmentsService.cancelAssignment(
      req.params.assignmentId,
      req.user!,
      req.body.reason,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { message: 'Assignment cancelled.' });
  });

  public static resend = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(
      res,
      await AssignmentsService.resendInvitation(
        req.params.assignmentId,
        req.user!,
        getRequestMeta(req),
      ),
    );
  });

  public static remind = asyncHandler(async (req: Request, res: Response) => {
    const data = await AssignmentsService.remindAssignment(
      req.params.assignmentId,
      { id: req.user!.id, role: 'ADMIN' },
      getRequestMeta(req),
    );
    sendSuccess(res, data, { message: 'Reminder sent.' });
  });

  public static rateQuality = asyncHandler(async (req: Request, res: Response) => {
    const data = await ReviewQualityService.rate(
      req.params.assignmentId,
      { id: req.user!.id },
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { message: 'Review quality rating saved.' });
  });
}
