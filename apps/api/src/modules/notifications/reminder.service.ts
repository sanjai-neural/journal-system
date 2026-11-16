import { AssignmentStatus, NotificationType, PaperStatus, RoundStatus } from '@prisma/client';
import type { ReminderSweepResultDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { env } from '../../config/env.js';
import { addDays } from '../../utils/dates.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from './notification.service.js';
import { AssignmentsService } from '../assignments/assignments.service.js';

const SYSTEM = { id: null, role: 'SYSTEM' } as const;
const HELD: PaperStatus[] = [PaperStatus.WITHDRAWAL_REQUESTED, PaperStatus.WITHDRAWN];

/**
 * Deadline & invitation housekeeping. Every action is IDEMPOTENT: a prior audit record (REVIEW_REMINDER_SENT,
 * REVIEW_OVERDUE_NOTICED, REVIEW_INVITATION_EXPIRED, REVISION_REMINDER_SENT) prevents duplicates, so the sweep
 * can safely run on a timer, on demand from the admin UI, or on multiple instances.
 */
export class ReminderService {
  private static async alreadyLogged(
    action: string,
    entityId: string,
    kind?: string,
  ): Promise<boolean> {
    const found = await prisma.auditLog.findFirst({
      where: {
        action,
        entityId,
        ...(kind ? { details: { path: ['kind'], equals: kind } } : {}),
      },
      select: { id: true },
    });
    return Boolean(found);
  }

  public static async runSweep(now = new Date()): Promise<ReminderSweepResultDTO> {
    const horizon = addDays(now, env.REMINDER_LEAD_DAYS);
    const result: ReminderSweepResultDTO = {
      invitationReminders: 0,
      reviewReminders: 0,
      overdueNotices: 0,
      expiredInvitations: 0,
      revisionReminders: 0,
    };

    // 1. Pending invitations: remind shortly before the window closes; notify editors once when it lapsed
    const invited = await prisma.reviewAssignment.findMany({
      where: {
        status: AssignmentStatus.INVITED,
        reviewRound: { paper: { status: { notIn: HELD } } },
      },
      include: {
        invitationTokens: {
          where: { purpose: 'REVIEW_INVITATION' },
          orderBy: { expiresAt: 'desc' },
          take: 1,
        },
        reviewRound: { select: { paper: { select: { id: true, paperCode: true } } } },
      },
    });
    for (const assignment of invited) {
      const token = assignment.invitationTokens[0];
      if (!token) continue;
      const paper = assignment.reviewRound.paper;
      if (token.expiresAt <= now) {
        if (await this.alreadyLogged('REVIEW_INVITATION_EXPIRED', assignment.id)) continue;
        await prisma.$transaction(async (tx) => {
          await AuditService.record(tx, {
            userRole: 'SYSTEM',
            action: 'REVIEW_INVITATION_EXPIRED',
            entityType: 'ReviewAssignment',
            entityId: assignment.id,
            details: { paperCode: paper.paperCode, slotNumber: assignment.slotNumber },
          });
          await NotificationService.notifyAdmins(tx, {
            type: NotificationType.ASSIGNMENT_UPDATE,
            title: 'Review invitation expired',
            message: `The Slot ${assignment.slotNumber} invitation for ${paper.paperCode} expired without a response. Re-send it or assign a replacement.`,
            actionUrl: `/admin/papers/${paper.id}`,
          });
        });
        result.expiredInvitations++;
      } else if (
        token.expiresAt <= horizon &&
        !(await this.alreadyLogged('REVIEW_REMINDER_SENT', assignment.id, 'INVITATION'))
      ) {
        await AssignmentsService.remindAssignment(assignment.id, SYSTEM);
        result.invitationReminders++;
      }
    }

    // 2. Running reviews: remind before the deadline; flag overdue reviews to editors once
    const running = await prisma.reviewAssignment.findMany({
      where: {
        status: { in: [AssignmentStatus.ACCEPTED, AssignmentStatus.IN_PROGRESS] },
        reviewRound: { status: RoundStatus.IN_PROGRESS, paper: { status: { notIn: HELD } } },
      },
      include: {
        reviewRound: { select: { paper: { select: { id: true, paperCode: true } } } },
        evaluator: { select: { evaluatorExpertise: { select: { reminderLeadDays: true } } } },
      },
    });
    for (const assignment of running) {
      // each evaluator may ask for earlier or later reminders than the journal default
      const reviewHorizon = addDays(
        now,
        assignment.evaluator.evaluatorExpertise?.reminderLeadDays ?? env.REMINDER_LEAD_DAYS,
      );
      const paper = assignment.reviewRound.paper;
      if (assignment.deadlineAt < now) {
        if (await this.alreadyLogged('REVIEW_OVERDUE_NOTICED', assignment.id)) continue;
        await prisma.$transaction(async (tx) => {
          await AuditService.record(tx, {
            userRole: 'SYSTEM',
            action: 'REVIEW_OVERDUE_NOTICED',
            entityType: 'ReviewAssignment',
            entityId: assignment.id,
            details: {
              paperCode: paper.paperCode,
              slotNumber: assignment.slotNumber,
              deadlineAt: assignment.deadlineAt.toISOString(),
            },
          });
          await NotificationService.notifyAdmins(tx, {
            type: NotificationType.ASSIGNMENT_UPDATE,
            title: 'Review overdue',
            message: `The Slot ${assignment.slotNumber} evaluation for ${paper.paperCode} is past its deadline.`,
            actionUrl: `/admin/papers/${paper.id}`,
          });
        });
        result.overdueNotices++;
      } else if (
        assignment.deadlineAt <= reviewHorizon &&
        !(await this.alreadyLogged('REVIEW_REMINDER_SENT', assignment.id, 'REVIEW'))
      ) {
        await AssignmentsService.remindAssignment(assignment.id, SYSTEM);
        result.reviewReminders++;
      }
    }

    // 3. Authors who still owe a revision
    const revisions = await prisma.paper.findMany({
      where: {
        status: PaperStatus.REVISION_REQUIRED,
        revisionDeadline: { not: null, lte: horizon },
      },
      select: {
        id: true,
        paperCode: true,
        title: true,
        submittingUserId: true,
        revisionDeadline: true,
      },
    });
    for (const paper of revisions) {
      if (await this.alreadyLogged('REVISION_REMINDER_SENT', paper.id)) continue;
      const overdue = (paper.revisionDeadline as Date) < now;
      await prisma.$transaction(async (tx) => {
        await NotificationService.notify(tx, paper.submittingUserId, {
          type: NotificationType.REVISION_REQUESTED,
          title: overdue ? 'Revision deadline has passed' : 'Revision deadline approaching',
          message: `${paper.paperCode}: your revision is due ${(paper.revisionDeadline as Date).toISOString().slice(0, 10)}.`,
          actionUrl: `/author/papers/${paper.id}`,
        });
        await AuditService.record(tx, {
          userRole: 'SYSTEM',
          action: 'REVISION_REMINDER_SENT',
          entityType: 'Paper',
          entityId: paper.id,
          details: { paperCode: paper.paperCode, overdue },
        });
      });
      result.revisionReminders++;
    }

    return result;
  }
}
