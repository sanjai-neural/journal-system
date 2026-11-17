import { Prisma, UserRole } from '@prisma/client';
import type { AdminUserListItemDTO, UserStatusChangeResultDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthRepository } from '../auth/auth.repository.js';
import { personName } from '../assignments/review-round.service.js';

/** Same key as trg_guard_last_active_admin, so the application and the database serialise on one lock. */
const ADMIN_GUARD_LOCK = 'journal-admin-guard';

/**
 * User management for administrators. There is deliberately no way to change a role or to create an administrator here:
 * roles are fixed at creation, and administrators exist only through the server-side bootstrap command.
 */
export class AdminUsersService {
  public static async list(query: {
    page: number;
    pageSize: number;
    q?: string;
    role?: UserRole;
    status: 'active' | 'inactive' | 'all';
  }) {
    const where: Prisma.UserWhereInput = {
      ...(query.role ? { role: query.role } : {}),
      ...(query.status === 'active'
        ? { isActive: true }
        : query.status === 'inactive'
          ? { isActive: false }
          : {}),
      ...(query.q
        ? {
            OR: [
              { email: { contains: query.q, mode: 'insensitive' } },
              { authorProfile: { firstName: { contains: query.q, mode: 'insensitive' } } },
              { authorProfile: { lastName: { contains: query.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const { skip, take } = toSkipTake(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take,
        // explicit select: never the password hash, tokens or sessions
        select: {
          id: true,
          email: true,
          role: true,
          isActive: true,
          isEmailVerified: true,
          createdAt: true,
          authorProfile: { select: { firstName: true, lastName: true, affiliation: true } },
          twoFactor: { select: { status: true } },
        },
      }),
      prisma.user.count({ where }),
    ]);
    const items: AdminUserListItemDTO[] = rows.map((u) => ({
      id: u.id,
      name: personName(u.authorProfile, u.email),
      email: u.email,
      role: u.role,
      isActive: u.isActive,
      isEmailVerified: u.isEmailVerified,
      affiliation: u.authorProfile?.affiliation ?? null,
      createdAt: u.createdAt.toISOString(),
      twoFactor: u.role === UserRole.ADMIN ? (u.twoFactor?.status ?? 'AWAITING_ENROLMENT') : null,
    }));
    return { items, meta: buildPageMeta(query.page, query.pageSize, total) };
  }

  /**
   * Deactivates an account: it can no longer sign in and every session is revoked in the same transaction.
   * Refused for yourself and for the last active administrator.
   */
  public static async deactivate(
    targetId: string,
    actor: { id: string },
    reason: string,
    meta: RequestMeta,
  ): Promise<UserStatusChangeResultDTO> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ADMIN_GUARD_LOCK}))`;
      const target = await tx.user.findUnique({
        where: { id: targetId },
        select: { id: true, role: true, isActive: true, email: true },
      });
      if (!target) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
      if (target.id === actor.id) {
        throw new AppError(
          'You cannot deactivate your own account.',
          403,
          'CANNOT_DEACTIVATE_SELF',
        );
      }
      if (!target.isActive)
        throw new AppError('This account is already deactivated.', 409, 'ALREADY_INACTIVE');
      if (target.role === UserRole.ADMIN) {
        const others = await tx.user.count({
          where: { role: UserRole.ADMIN, isActive: true, id: { not: target.id } },
        });
        if (others === 0) {
          throw new AppError(
            'The last active administrator cannot be deactivated.',
            409,
            'LAST_ACTIVE_ADMIN',
          );
        }
      }
      await tx.user.update({ where: { id: target.id }, data: { isActive: false } });
      const sessionsRevoked = await AuthRepository.revokeAllUserSessions(target.id, tx);
      await AuditService.record(tx, {
        userId: actor.id,
        userRole: UserRole.ADMIN,
        action: 'USER_DEACTIVATED',
        entityType: 'User',
        entityId: target.id,
        details: { targetEmail: target.email, targetRole: target.role, reason, sessionsRevoked },
        ...meta,
      });
      return { userId: target.id, isActive: false, sessionsRevoked };
    });
  }

  public static async reactivate(
    targetId: string,
    actor: { id: string },
    reason: string,
    meta: RequestMeta,
  ): Promise<UserStatusChangeResultDTO> {
    return prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: targetId },
        select: { id: true, role: true, isActive: true, email: true },
      });
      if (!target) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
      if (target.isActive)
        throw new AppError('This account is already active.', 409, 'ALREADY_ACTIVE');
      await tx.user.update({ where: { id: target.id }, data: { isActive: true } });
      await AuditService.record(tx, {
        userId: actor.id,
        userRole: UserRole.ADMIN,
        action: 'USER_REACTIVATED',
        entityType: 'User',
        entityId: target.id,
        details: { targetEmail: target.email, targetRole: target.role, reason },
        ...meta,
      });
      return { userId: target.id, isActive: true, sessionsRevoked: 0 };
    });
  }
}
