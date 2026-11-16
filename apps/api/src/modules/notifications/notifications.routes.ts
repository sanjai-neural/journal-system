import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middlewares/authenticate.js';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import { uuidSchema, validate } from '../../middlewares/validate.middleware.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { asyncHandler } from '../../utils/async-handler.js';
import { sendSuccess } from '../../utils/http-response.js';
import { NotificationsQueries } from './notifications.queries.js';

export const notificationsRouter = Router();

// Every authenticated role (AUTHOR / EVALUATOR / ADMIN) has an inbox; all data is scoped to req.user.
notificationsRouter.use(authenticate);

const listQuery = paginationQuerySchema.extend({
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

notificationsRouter.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const result = await NotificationsQueries.list(
      req.user!.id,
      req.query as unknown as { page: number; pageSize: number; unreadOnly?: boolean },
    );
    sendSuccess(res, result.data, { meta: result.meta });
  }),
);

notificationsRouter.get(
  '/unread-count',
  asyncHandler(async (req, res) => {
    sendSuccess(res, { unreadCount: await NotificationsQueries.unreadCount(req.user!.id) });
  }),
);

notificationsRouter.post(
  '/read-all',
  validateCsrf,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await NotificationsQueries.markAllRead(req.user!.id));
  }),
);

notificationsRouter.post(
  '/:notificationId/read',
  validateCsrf,
  validate({ params: z.object({ notificationId: uuidSchema }) }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await NotificationsQueries.markRead(req.user!.id, req.params.notificationId));
  }),
);
