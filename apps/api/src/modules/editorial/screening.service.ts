import { NotificationType, PaperStatus, UserRole } from '@prisma/client';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { personName } from '../assignments/review-round.service.js';
import { notificationEmails } from '../../services/email/notification-emails.js';
import { ConflictService } from '../assignments/conflict.service.js';

interface Actor {
  id: string;
}

export class ScreeningService {
  /** SUBMITTED → ADMIN_SCREENING: an editor claims the manuscript for triage. */
  public static async startScreening(paperId: string, admin: Actor, meta: RequestMeta = {}) {
    const paper = await prisma.$transaction(async (tx) => {
      await PaperStatusService.lock(tx, paperId);
      await ConflictService.assertAdminNoConflict(tx, paperId, admin.id, 'screen this paper');
      return PaperStatusService.transition(tx, paperId, PaperStatus.ADMIN_SCREENING, {
        userId: admin.id,
        role: UserRole.ADMIN,
        reason: 'Editorial screening started',
        meta,
      });
    });
    return { status: paper.status };
  }

  /**
   * Desk screening outcome (contract §6.2):
   *  - PROCEED_TO_REVIEW: → AWAITING_REVIEWER_ASSIGNMENT
   *  - DESK_REJECT:       → DESK_REJECTED (terminal; the editor's note is shown to the author)
   * A paper still in SUBMITTED is moved through ADMIN_SCREENING automatically (both transitions audited).
   */
  public static async deskScreen(
    paperId: string,
    admin: Actor,
    body: { action: 'PROCEED_TO_REVIEW' | 'DESK_REJECT'; decisionNotes?: string },
    meta: RequestMeta = {},
  ) {
    const notes = body.decisionNotes?.trim() ?? '';
    if (body.action === 'DESK_REJECT' && notes.length < 10) {
      throw new AppError(
        'A rejection note of at least 10 characters is required; it is shared with the author.',
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
      );
    }

    const outcome = await prisma.$transaction(async (tx) => {
      const current = await PaperStatusService.lock(tx, paperId);
      await ConflictService.assertAdminNoConflict(tx, paperId, admin.id, 'screen this paper');
      if (current.status === PaperStatus.SUBMITTED) {
        await PaperStatusService.transition(tx, paperId, PaperStatus.ADMIN_SCREENING, {
          userId: admin.id,
          role: UserRole.ADMIN,
          reason: 'Editorial screening started',
          meta,
        });
      } else if (current.status !== PaperStatus.ADMIN_SCREENING) {
        throw new AppError(
          `Desk screening is only possible for SUBMITTED or ADMIN_SCREENING manuscripts (current status: ${current.status}).`,
          HttpStatus.CONFLICT,
          ErrorCode.PAPER_STATUS_CONFLICT,
        );
      }

      const reject = body.action === 'DESK_REJECT';
      const target = reject ? PaperStatus.DESK_REJECTED : PaperStatus.AWAITING_REVIEWER_ASSIGNMENT;
      const updated = await PaperStatusService.transition(tx, paperId, target, {
        userId: admin.id,
        role: UserRole.ADMIN,
        reason: notes || 'Passed editorial screening',
        data: { screeningNotes: reject ? notes : null, screenedAt: new Date() },
        details: { action: body.action },
        meta,
      });

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: reject ? 'DESK_REJECTED' : 'DESK_SCREENING_PASSED',
        entityType: 'Paper',
        entityId: paperId,
        details: { paperCode: current.paperCode, notes },
        ...meta,
      });

      await NotificationService.notify(tx, current.submittingUserId, {
        type: NotificationType.DESK_SCREENING_UPDATE,
        title: reject ? 'Editorial screening outcome' : 'Your manuscript is going to peer review',
        message: reject
          ? `${current.paperCode} was not selected for peer review after editorial screening.`
          : `${current.paperCode} passed editorial screening and will now be assigned to reviewers.`,
        actionUrl: `/author/papers/${paperId}`,
      });

      const submitter = await tx.user.findUniqueOrThrow({
        where: { id: current.submittingUserId },
        select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
      });

      // Conference paper: the e-mail's brand name is the conference's own, never the journal's (AGENTS.md §3.4).
      const conferenceName = current.conferenceId
        ? (
            await tx.conference.findUnique({
              where: { id: current.conferenceId },
              select: { name: true },
            })
          )?.name
        : undefined;

      return {
        status: updated.status,
        reject,
        mail: {
          to: submitter.email,
          name: personName(submitter.authorProfile, submitter.email),
          paperCode: current.paperCode,
          title: current.title,
          notes,
          paperId,
          conferenceName,
        },
      };
    });

    if (outcome.reject) {
      try {
        await notificationEmails.deskRejected(outcome.mail.to, outcome.mail.name, {
          paperCode: outcome.mail.paperCode,
          title: outcome.mail.title,
          notes: outcome.mail.notes,
          paperId: outcome.mail.paperId,
          conferenceName: outcome.mail.conferenceName,
        });
      } catch (error) {
        console.error('Desk rejection email failed:', error);
      }
    }
    return { status: outcome.status };
  }
}
