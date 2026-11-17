import {
  AssignmentStatus,
  NotificationType,
  PaperStatus,
  Prisma,
  RoundStatus,
  UserRole,
} from '@prisma/client';
import type {
  AdminUserListItemDTO,
  UserStatusChangeResultDTO,
  VacatedSlotDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthRepository } from '../auth/auth.repository.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { ACTIVE_ASSIGNMENT_STATUSES, personName } from '../assignments/review-round.service.js';

/** Paper states in which the existing replace-slot flow accepts a new evaluator (mirrors AssignmentsService.replaceSlot). */
const REPLACEABLE_PAPER_STATUSES: PaperStatus[] = [
  PaperStatus.AWAITING_REVIEWER_ASSIGNMENT,
  PaperStatus.REVISION_SUBMITTED,
  PaperStatus.UNDER_REVIEW,
];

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
    // for deactivated evaluators: how many slots they left that nobody has filled yet
    const inactiveEvaluators = rows
      .filter((u) => u.role === UserRole.EVALUATOR && !u.isActive)
      .map((u) => u.id);
    const pending = new Map<string, number>();
    for (const id of inactiveEvaluators)
      pending.set(id, (await this.vacatedSlots(prisma, id)).length);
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
      pendingReplacements:
        u.role === UserRole.EVALUATOR && !u.isActive ? (pending.get(u.id) ?? 0) : null,
    }));
    return { items, meta: buildPageMeta(query.page, query.pageSize, total) };
  }

  /**
   * Slots this evaluator left empty: cancelled assignments in rounds that are still open whose slot nobody else holds.
   * Read-only; used for the deactivation answer, the Users list and the replacement panel.
   */
  public static async vacatedSlots(
    client: Prisma.TransactionClient | typeof prisma,
    evaluatorId: string,
  ): Promise<VacatedSlotDTO[]> {
    const cancelled = await client.reviewAssignment.findMany({
      where: {
        evaluatorId,
        status: AssignmentStatus.CANCELLED,
        reviewRound: { status: { not: RoundStatus.COMPLETED } },
      },
      orderBy: [{ cancelledAt: 'desc' }, { id: 'asc' }],
      select: {
        id: true,
        slotNumber: true,
        cancelledAt: true,
        reviewRoundId: true,
        reviewRound: {
          select: {
            roundNumber: true,
            paper: { select: { id: true, paperCode: true, title: true, status: true } },
          },
        },
      },
    });
    if (cancelled.length === 0) return [];
    const holders = await client.reviewAssignment.findMany({
      where: {
        reviewRoundId: { in: cancelled.map((c) => c.reviewRoundId) },
        status: { in: ACTIVE_ASSIGNMENT_STATUSES },
      },
      select: { reviewRoundId: true, slotNumber: true },
    });
    const held = new Set(holders.map((h) => `${h.reviewRoundId}:${h.slotNumber}`));
    return cancelled
      .filter((c) => !held.has(`${c.reviewRoundId}:${c.slotNumber}`))
      .map((c) => ({
        assignmentId: c.id,
        paperId: c.reviewRound.paper.id,
        paperCode: c.reviewRound.paper.paperCode,
        paperTitle: c.reviewRound.paper.title,
        paperStatus: c.reviewRound.paper.status,
        roundNumber: c.reviewRound.roundNumber,
        slotNumber: c.slotNumber,
        cancelledAt: (c.cancelledAt ?? new Date(0)).toISOString(),
        canReplace: REPLACEABLE_PAPER_STATUSES.includes(c.reviewRound.paper.status),
      }));
  }

  /** The slots a deactivated (or otherwise departed) evaluator left empty. Admin-only read. */
  public static async vacatedSlotsFor(userId: string): Promise<VacatedSlotDTO[]> {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
    return this.vacatedSlots(prisma, userId);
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
      const cancelledAssignments =
        target.role === UserRole.EVALUATOR
          ? await this.cancelOpenAssignments(tx, target.id, actor, meta)
          : 0;
      await AuditService.record(tx, {
        userId: actor.id,
        userRole: UserRole.ADMIN,
        action: 'USER_DEACTIVATED',
        entityType: 'User',
        entityId: target.id,
        details: {
          targetEmail: target.email,
          targetRole: target.role,
          reason,
          sessionsRevoked,
          cancelledAssignments,
        },
        ...meta,
      });
      return {
        userId: target.id,
        isActive: false,
        sessionsRevoked,
        vacatedSlots: await this.vacatedSlots(tx, target.id),
      };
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
      return { userId: target.id, isActive: true, sessionsRevoked: 0, vacatedSlots: [] };
    });
  }

  /**
   * A deactivated evaluator can no longer sign in, and their invitation links are refused, so an assignment they still
   * hold could never be completed and its paper would wait for them forever. Cancel those assignments in the same
   * transaction (the record is kept, the invitation tokens are voided, every cancellation is audited) and tell the
   * administrators which papers now have an empty slot; the existing replace-slot flow fills each one.
   */
  private static async cancelOpenAssignments(
    tx: Prisma.TransactionClient,
    evaluatorId: string,
    actor: { id: string },
    meta: RequestMeta,
  ): Promise<number> {
    const open = await tx.reviewAssignment.findMany({
      where: {
        evaluatorId,
        status: {
          in: [AssignmentStatus.INVITED, AssignmentStatus.ACCEPTED, AssignmentStatus.IN_PROGRESS],
        },
      },
      select: {
        id: true,
        slotNumber: true,
        status: true,
        reviewRound: { select: { paperId: true, paper: { select: { paperCode: true } } } },
      },
      orderBy: { id: 'asc' },
    });
    // lock the affected papers in a fixed order, as every other assignment change does
    for (const paperId of [...new Set(open.map((a) => a.reviewRound.paperId))].sort()) {
      await PaperStatusService.lock(tx, paperId);
    }
    const slotsByPaper = new Map<string, { code: string; slots: number[] }>();
    for (const a of open) {
      const claimed = await tx.reviewAssignment.updateMany({
        where: {
          id: a.id,
          status: {
            in: [AssignmentStatus.INVITED, AssignmentStatus.ACCEPTED, AssignmentStatus.IN_PROGRESS],
          },
        },
        data: { status: AssignmentStatus.CANCELLED, cancelledAt: new Date() },
      });
      if (claimed.count !== 1) continue; // it moved on while we were waiting for the lock
      await tx.invitationToken.updateMany({
        where: { assignmentId: a.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await AuditService.record(tx, {
        userId: actor.id,
        userRole: UserRole.ADMIN,
        action: 'REVIEW_ASSIGNMENT_CANCELLED',
        entityType: 'ReviewAssignment',
        entityId: a.id,
        details: {
          paperId: a.reviewRound.paperId,
          paperCode: a.reviewRound.paper.paperCode,
          slotNumber: a.slotNumber,
          previousStatus: a.status,
          reason: 'The reviewer’s account was deactivated',
          viaDeactivation: true,
        },
        ...meta,
      });
      const entry = slotsByPaper.get(a.reviewRound.paperId) ?? {
        code: a.reviewRound.paper.paperCode,
        slots: [],
      };
      entry.slots.push(a.slotNumber);
      slotsByPaper.set(a.reviewRound.paperId, entry);
    }
    for (const [paperId, { code, slots }] of slotsByPaper) {
      await NotificationService.notifyAdmins(tx, {
        type: NotificationType.ASSIGNMENT_UPDATE,
        title: 'A reviewer was deactivated: a replacement is needed',
        message: `${code}: review slot ${slots.sort().join(' and ')} is empty because the reviewer’s account was deactivated.`,
        actionUrl: `/admin/papers/${paperId}`,
      });
    }
    return open.length === 0
      ? 0
      : [...slotsByPaper.values()].reduce((n, e) => n + e.slots.length, 0);
  }
}
