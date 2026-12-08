import type { Request, Response } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { EditorialQueries, type AdminPaperListQuery } from './editorial.queries.js';
import { ScreeningService } from './screening.service.js';
import { DecisionsService } from './decisions.service.js';
import { DirectPublishService } from './direct-publish.service.js';
import { requireUser } from '../../middlewares/authenticate.js';
import { PaperWithdrawalService } from '../papers/paper-withdrawal.service.js';
import { HttpStatus } from '../../constants/http.constants.js';

export class EditorialController {
  public static listPapers = asyncHandler(async (req: Request, res: Response) => {
    const result = await EditorialQueries.listPapers(req.query as unknown as AdminPaperListQuery);
    sendSuccess(res, result.items, { meta: result.meta });
  });

  public static stageCounts = asyncHandler(async (_req: Request, res: Response) => {
    sendSuccess(res, await EditorialQueries.stageCounts());
  });

  public static getPaper = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await EditorialQueries.getPaperDetail(req.params.paperId));
  });

  public static startScreening = asyncHandler(async (req: Request, res: Response) => {
    const data = await ScreeningService.startScreening(
      req.params.paperId,
      req.user!,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { message: 'Screening started.' });
  });

  public static deskScreen = asyncHandler(async (req: Request, res: Response) => {
    const data = await ScreeningService.deskScreen(
      req.params.paperId,
      req.user!,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { message: 'Desk screening recorded.' });
  });

  public static reviews = asyncHandler(async (req: Request, res: Response) => {
    const roundNumber = req.query.roundNumber ? Number(req.query.roundNumber) : undefined;
    sendSuccess(res, await DecisionsService.getReviewsForDecision(req.params.paperId, roundNumber));
  });

  public static renderDecision = asyncHandler(async (req: Request, res: Response) => {
    const data = await DecisionsService.renderDecision(
      req.params.paperId,
      req.user!,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { status: HttpStatus.CREATED });
  });

  public static overrideDecision = asyncHandler(async (req: Request, res: Response) => {
    const data = await DecisionsService.overrideDecision(
      req.params.paperId,
      req.user!,
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data, {
      message: 'Decision successfully overridden and recorded in audit trail.',
    });
  });

  public static directPublish = asyncHandler(async (req: Request, res: Response) => {
    const data = await DirectPublishService.publishDirectly(
      req.params.paperId,
      requireUser(req),
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data, {
      status: HttpStatus.CREATED,
      message: 'Accepted by editorial decision and moved to production.',
    });
  });

  public static editorOnlyRound = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(
      res,
      await DecisionsService.startEditorOnlyRound(
        req.params.paperId,
        req.user!,
        getRequestMeta(req),
      ),
      {
        status: HttpStatus.CREATED,
      },
    );
  });

  public static resolveWithdrawal = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(
      res,
      await PaperWithdrawalService.resolveWithdrawal(
        req.params.paperId,
        req.user!,
        req.body,
        getRequestMeta(req),
      ),
    );
  });

  public static endReview = asyncHandler(async (req: Request, res: Response) => {
    const data = await DecisionsService.endReview(
      req.params.paperId,
      requireUser(req),
      req.body,
      getRequestMeta(req),
    );
    sendSuccess(res, data, {
      status: HttpStatus.CREATED,
      message: 'Review ended and the paper rejected.',
    });
  });
}
