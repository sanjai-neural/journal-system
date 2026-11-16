import { NotificationType, UserRole, type Prisma, type PrismaClient } from '@prisma/client';

type Client = PrismaClient | Prisma.TransactionClient;

export interface NotificationInput {
  type: NotificationType;
  title: string;
  message: string;
  actionUrl?: string | null;
}

/**
 * Creates in-app notifications. Call with the active transaction client so notifications are
 * only persisted when the triggering state change commits.
 */
export class NotificationService {
  public static async notify(
    client: Client,
    userId: string,
    input: NotificationInput,
  ): Promise<void> {
    await client.notification.create({
      data: {
        userId,
        type: input.type,
        title: input.title.slice(0, 255),
        message: input.message,
        actionUrl: input.actionUrl ? input.actionUrl.slice(0, 500) : null,
      },
    });
  }

  public static async notifyMany(
    client: Client,
    userIds: string[],
    input: NotificationInput,
  ): Promise<void> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return;
    await client.notification.createMany({
      data: unique.map((userId) => ({
        userId,
        type: input.type,
        title: input.title.slice(0, 255),
        message: input.message,
        actionUrl: input.actionUrl ? input.actionUrl.slice(0, 500) : null,
      })),
    });
  }

  /** Notifies every active administrator (optionally excluding the acting admin). */
  public static async notifyAdmins(
    client: Client,
    input: NotificationInput,
    excludeUserId?: string,
  ): Promise<void> {
    const admins = await client.user.findMany({
      where: { role: UserRole.ADMIN, isActive: true },
      select: { id: true },
    });
    await this.notifyMany(
      client,
      admins.map((a) => a.id).filter((id) => id !== excludeUserId),
      input,
    );
  }
}
