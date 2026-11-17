import type { Request, Response } from 'express';
import { asyncHandler } from '../../../utils/async-handler.js';
import { sendSuccess } from '../../../utils/http-response.js';
import { getRequestMeta } from '../../../utils/request-meta.js';
import { TwoFactorService } from './two-factor.service.js';

export class TwoFactorController {
  public static status = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await TwoFactorService.status(req.user!.id));
  });

  public static regenerateRecoveryCodes = asyncHandler(async (req: Request, res: Response) => {
    const recoveryCodes = await TwoFactorService.regenerateRecoveryCodes(
      req.user!.id,
      req.body.code,
      getRequestMeta(req),
    );
    sendSuccess(
      res,
      { recoveryCodes },
      { message: 'New recovery codes issued. Earlier codes no longer work.' },
    );
  });

  public static reset = asyncHandler(async (req: Request, res: Response) => {
    const result = await TwoFactorService.reset(
      req.params.userId,
      { id: req.user!.id },
      req.body.reason,
      getRequestMeta(req),
    );
    sendSuccess(
      res,
      {
        enrolmentCode: result.enrolmentCode,
        expiresAt: result.expiresAt.toISOString(),
        sessionsRevoked: result.sessionsRevoked,
      },
      {
        message:
          'Two-factor setup reset. Give the enrolment code to the administrator out of band.',
      },
    );
  });
}
