import type { Notification } from '@prisma/client';
import type { NotificationDTO, NotificationListDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';

const toDTO = (n: Notification): NotificationDTO => ({
  id: n.id,
  type: n.type,
  title: n.title,
  message: n.message,
  actionUrl: n.actionUrl,
  isRead: n.isRead,
  readAt: n.readAt?.toISOString() ?? null,
  createdAt: n.createdAt.toISOString(),
});

/** In-app notification inbox. Every query is scoped to the authenticated user. */
export class NotificationsQueries {
  public static async list(
    userId: string,
    query: { page: number; pageSize: number; unreadOnly?: boolean },
  ): Promise<{ data: NotificationListDTO; meta: ReturnType<typeof buildPageMeta> }> {
    const where = { userId, ...(query.unreadOnly ? { isRead: false } : {}) };
    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [rows, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { userId, isRead: false } }),
    ]);
    return {
      data: { notifications: rows.map(toDTO), unreadCount },
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  public static async unreadCount(userId: string): Promise<number> {
    return prisma.notification.count({ where: { userId, isRead: false } });
  }

  public static async markRead(userId: string, notificationId: string): Promise<NotificationDTO> {
    const result = await prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { isRead: true, readAt: new Date() },
    });
    if (result.count === 0) {
      throw new AppError(
        'Notification not found',
        HttpStatus.NOT_FOUND,
        ErrorCode.NOTIFICATION_NOT_FOUND,
      );
    }
    return toDTO(await prisma.notification.findUniqueOrThrow({ where: { id: notificationId } }));
  }

  public static async markAllRead(userId: string): Promise<{ updated: number }> {
    const result = await prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return { updated: result.count };
  }
}
