import type { Request, Response } from 'express';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { getRequestMeta } from '../../utils/request-meta.js';
import { AdminUsersService } from './admin-users.service.js';

export class AdminUsersController {
  public static list = asyncHandler(async (req: Request, res: Response) => {
    const result = await AdminUsersService.list(
      req.query as unknown as Parameters<typeof AdminUsersService.list>[0],
    );
    sendSuccess(res, result.items, { meta: result.meta });
  });

  public static deactivate = asyncHandler(async (req: Request, res: Response) => {
    const data = await AdminUsersService.deactivate(
      req.params.userId,
      { id: req.user!.id },
      req.body.reason,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { message: 'Account deactivated and sessions revoked.' });
  });

  public static reactivate = asyncHandler(async (req: Request, res: Response) => {
    const data = await AdminUsersService.reactivate(
      req.params.userId,
      { id: req.user!.id },
      req.body.reason,
      getRequestMeta(req),
    );
    sendSuccess(res, data, { message: 'Account reactivated.' });
  });

  public static vacatedSlots = asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await AdminUsersService.vacatedSlotsFor(req.params.userId));
  });
}
