import { AssignmentStatus, NotificationType, PaperStatus, UserRole } from '@prisma/client';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from './paper-status.service.js';
import { WITHDRAWABLE_STATUSES } from './paper-status.machine.js';
import { personName, WORKLOAD_ASSIGNMENT_STATUSES } from '../assignments/review-round.service.js';
import { notificationEmails } from '../../services/email/notification-emails.js';

export class PaperWithdrawalService {
  /** Author requests withdrawal; the editors must confirm (PRD §3). */
  public static async requestWithdrawal(
    paperId: string,
    userId: string,
    reason: string,
    meta: RequestMeta = {},
  ) {
    return prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      if (paper.submittingUserId !== userId) {
        throw new AppError(
          'Access denied: You do not own this manuscript.',
          HttpStatus.FORBIDDEN,
          ErrorCode.PAPER_ACCESS_DENIED,
        );
      }
      if (!WITHDRAWABLE_STATUSES.includes(paper.status)) {
        throw new AppError(
          paper.status === PaperStatus.WITHDRAWAL_REQUESTED
            ? 'A withdrawal request is already awaiting editorial confirmation.'
            : `A manuscript in status ${paper.status} cannot be withdrawn.`,
          HttpStatus.CONFLICT,
          ErrorCode.WITHDRAWAL_NOT_ALLOWED,
        );
      }

      const now = new Date();
      await PaperStatusService.transition(tx, paperId, PaperStatus.WITHDRAWAL_REQUESTED, {
        userId,
        role: UserRole.AUTHOR,
        reason,
        data: {
          statusBeforeWithdrawal: paper.status,
          withdrawalReason: reason,
          withdrawalRequestedAt: now,
        },
        details: { previousStatus: paper.status },
        meta,
      });
      await AuditService.record(tx, {
        userId,
        userRole: UserRole.AUTHOR,
        action: 'WITHDRAWAL_REQUESTED',
        entityType: 'Paper',
        entityId: paperId,
        details: { paperCode: paper.paperCode, previousStatus: paper.status, reason },
        ...meta,
      });
      await NotificationService.notifyAdmins(tx, {
        type: NotificationType.WITHDRAWAL_UPDATE,
        title: 'Withdrawal requested',
        message: `The author of ${paper.paperCode} requested withdrawal of the manuscript.`,
        actionUrl: `/admin/papers/${paperId}`,
      });
      return {
        status: PaperStatus.WITHDRAWAL_REQUESTED,
        message: 'Withdrawal request submitted for editorial confirmation.',
      };
    });
  }

  /**
   * Editors confirm or decline the request.
   *  APPROVE → WITHDRAWN and every open evaluator assignment is cancelled.
   *  REJECT  → the paper returns to the status it held before the request.
   */
  public static async resolveWithdrawal(
    paperId: string,
    admin: { id: string },
    body: { action: 'APPROVE' | 'REJECT'; note?: string },
    meta: RequestMeta = {},
  ) {
    const outcome = await prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      if (paper.status !== PaperStatus.WITHDRAWAL_REQUESTED || !paper.statusBeforeWithdrawal) {
        throw new AppError(
          'There is no pending withdrawal request for this manuscript.',
          HttpStatus.CONFLICT,
          ErrorCode.WITHDRAWAL_NOT_ALLOWED,
        );
      }

      const approve = body.action === 'APPROVE';
      const evaluatorMails: Array<{ to: string; name: string; paperTitle: string }> = [];

      if (approve) {
        await PaperStatusService.transition(tx, paperId, PaperStatus.WITHDRAWN, {
          userId: admin.id,
          role: UserRole.ADMIN,
          reason: body.note ?? 'Withdrawal approved',
          data: { withdrawnAt: new Date() },
          meta,
        });

        const open = await tx.reviewAssignment.findMany({
          where: { reviewRound: { paperId }, status: { in: WORKLOAD_ASSIGNMENT_STATUSES } },
          include: {
            evaluator: {
              select: {
                id: true,
                email: true,
                authorProfile: { select: { firstName: true, lastName: true } },
              },
            },
          },
        });
        for (const assignment of open) {
          await tx.reviewAssignment.update({
            where: { id: assignment.id },
            data: { status: AssignmentStatus.CANCELLED, cancelledAt: new Date() },
          });
          await tx.invitationToken.updateMany({
            where: { assignmentId: assignment.id, usedAt: null },
            data: { usedAt: new Date() },
          });
          await NotificationService.notify(tx, assignment.evaluatorId, {
            type: NotificationType.ASSIGNMENT_UPDATE,
            title: 'Review assignment withdrawn',
            message: `The manuscript "${paper.title}" was withdrawn; your assignment is closed.`,
            actionUrl: '/evaluator/assignments',
          });
          evaluatorMails.push({
            to: assignment.evaluator.email,
            name: personName(assignment.evaluator.authorProfile, assignment.evaluator.email),
            paperTitle: paper.title,
          });
          await AuditService.record(tx, {
            userId: admin.id,
            userRole: UserRole.ADMIN,
            action: 'REVIEW_ASSIGNMENT_CANCELLED',
            entityType: 'ReviewAssignment',
            entityId: assignment.id,
            details: {
              paperCode: paper.paperCode,
              reason: 'Manuscript withdrawn',
              previousStatus: assignment.status,
            },
            ...meta,
          });
        }
      } else {
        await PaperStatusService.transition(tx, paperId, paper.statusBeforeWithdrawal, {
          userId: admin.id,
          role: UserRole.ADMIN,
          reason: body.note ?? 'Withdrawal request declined',
          restoreFromWithdrawal: true,
          data: {
            statusBeforeWithdrawal: null,
            withdrawalReason: null,
            withdrawalRequestedAt: null,
          },
          meta,
        });
      }

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: approve ? 'PAPER_WITHDRAWN' : 'WITHDRAWAL_REJECTED',
        entityType: 'Paper',
        entityId: paperId,
        details: {
          paperCode: paper.paperCode,
          note: body.note ?? null,
          restoredStatus: approve ? null : paper.statusBeforeWithdrawal,
        },
        ...meta,
      });

      await NotificationService.notify(tx, paper.submittingUserId, {
        type: NotificationType.WITHDRAWAL_UPDATE,
        title: approve ? 'Withdrawal approved' : 'Withdrawal request declined',
        message: approve
          ? `${paper.paperCode} has been withdrawn from the editorial process.`
          : `Your withdrawal request for ${paper.paperCode} was declined; the manuscript remains in the process.`,
        actionUrl: `/author/papers/${paperId}`,
      });

      const author = await tx.user.findUniqueOrThrow({
        where: { id: paper.submittingUserId },
        select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
      });

      // Conference paper: the e-mail's brand name is the conference's own, never the journal's (AGENTS.md §3.4).
      const conferenceName = paper.conferenceId
        ? (
            await tx.conference.findUnique({
              where: { id: paper.conferenceId },
              select: { name: true },
            })
          )?.name
        : undefined;

      return {
        status: approve ? PaperStatus.WITHDRAWN : paper.statusBeforeWithdrawal,
        approve,
        evaluatorMails,
        authorMail: {
          to: author.email,
          name: personName(author.authorProfile, author.email),
          paperCode: paper.paperCode,
          title: paper.title,
          paperId,
          conferenceName,
        },
      };
    });

    try {
      await notificationEmails.withdrawalResolved(outcome.authorMail.to, outcome.authorMail.name, {
        paperCode: outcome.authorMail.paperCode,
        title: outcome.authorMail.title,
        approved: outcome.approve,
        note: body.note,
        paperId: outcome.authorMail.paperId,
        conferenceName: outcome.authorMail.conferenceName,
      });
      for (const mail of outcome.evaluatorMails) {
        await notificationEmails.assignmentCancelled(mail.to, mail.name, {
          paperTitle: mail.paperTitle,
        });
      }
    } catch (error) {
      console.error('Withdrawal resolution email failed:', error);
    }

    return { status: outcome.status };
  }
}
