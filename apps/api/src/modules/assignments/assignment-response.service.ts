import {
  AssignmentStatus,
  NotificationType,
  PaperStatus,
  UserRole,
  type Prisma,
} from '@prisma/client';
import type { InvitationDetailsDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { TokenRepository } from '../auth/token.repository.js';
import {
  ReviewRoundService,
  WORKLOAD_ASSIGNMENT_STATUSES,
  categoryLabelFor,
} from './review-round.service.js';

interface ResponseInput {
  action: 'ACCEPT' | 'DECLINE';
  declineReason?: string;
}

const INVALID_INVITATION = () =>
  new AppError(
    'This invitation link is invalid, has expired, or has been withdrawn.',
    HttpStatus.NOT_FOUND,
    ErrorCode.INVITATION_INVALID,
  );

/**
 * Evaluator-side handling of review invitations: token (public) and session (authenticated) responses,
 * plus conflict-of-interest declarations. Every path shares one transactional state transition.
 */
export class AssignmentResponseService {
  // ------------------------------------------------------------------------------------------
  // Token flow (public)
  // ------------------------------------------------------------------------------------------
  private static async findInvitation(rawToken: string) {
    const invitation = await prisma.invitationToken.findUnique({
      where: { tokenHash: TokenRepository.hashToken(rawToken) },
      include: {
        assignment: {
          include: {
            reviewRound: { include: { paper: { include: { track: true } } } },
            evaluator: { select: { isActive: true } },
          },
        },
      },
    });
    if (!invitation || invitation.purpose !== 'REVIEW_INVITATION' || !invitation.assignment) {
      throw INVALID_INVITATION();
    }
    // A deactivated evaluator must not be able to act through an old e-mailed link either; the answer is the same
    // generic "invalid invitation", so it reveals nothing about the account.
    if (!invitation.assignment.evaluator.isActive) throw INVALID_INVITATION();
    return { ...invitation, assignment: invitation.assignment };
  }

  /** Strictly blinded preview of the manuscript under review (never any author information). */
  public static async getInvitationDetails(rawToken: string): Promise<InvitationDetailsDTO> {
    const invitation = await this.findInvitation(rawToken);
    const { assignment } = invitation;
    const paper = assignment.reviewRound.paper;
    const canRespond =
      invitation.usedAt === null &&
      invitation.expiresAt > new Date() &&
      assignment.status === AssignmentStatus.INVITED;

    return {
      assignmentId: assignment.id,
      paperTitle: paper.title,
      abstract: paper.abstract,
      subjectCategory: categoryLabelFor(paper, paper.track),
      keywords: paper.keywords,
      reviewDeadline: assignment.deadlineAt.toISOString(),
      assignmentStatus: assignment.status,
      invitationExpiresAt: invitation.expiresAt.toISOString(),
      canRespond,
    };
  }

  public static async respondByToken(
    rawToken: string,
    input: ResponseInput,
    meta: RequestMeta = {},
  ) {
    const invitation = await this.findInvitation(rawToken);
    if (invitation.usedAt !== null || invitation.expiresAt <= new Date()) {
      throw INVALID_INVITATION();
    }
    return this.applyResponse(
      invitation.assignment.id,
      invitation.assignment.evaluatorId,
      input,
      meta,
      {
        requireOpenInvitationWindow: false,
      },
    );
  }

  // ------------------------------------------------------------------------------------------
  // Session flow (authenticated evaluator)
  // ------------------------------------------------------------------------------------------
  public static async respondAsEvaluator(
    assignmentId: string,
    evaluatorId: string,
    input: ResponseInput,
    meta: RequestMeta = {},
  ) {
    return this.applyResponse(assignmentId, evaluatorId, input, meta, {
      requireOpenInvitationWindow: true,
    });
  }

  private static async applyResponse(
    assignmentId: string,
    evaluatorId: string,
    input: ResponseInput,
    meta: RequestMeta,
    options: { requireOpenInvitationWindow: boolean },
  ) {
    return prisma.$transaction(async (tx) => {
      const found = await tx.reviewAssignment.findUnique({
        where: { id: assignmentId },
        include: { reviewRound: { select: { id: true, paperId: true, roundNumber: true } } },
      });
      if (!found) {
        throw new AppError(
          'Assignment not found',
          HttpStatus.NOT_FOUND,
          ErrorCode.ASSIGNMENT_NOT_FOUND,
        );
      }
      if (found.evaluatorId !== evaluatorId) {
        throw new AppError(
          'This assignment does not belong to you.',
          HttpStatus.FORBIDDEN,
          ErrorCode.ASSIGNMENT_ACCESS_DENIED,
        );
      }

      // Serialise concurrent responses for the same manuscript (both slots may answer at once).
      const paper = await PaperStatusService.lock(tx, found.reviewRound.paperId);
      const blocked: PaperStatus[] = [PaperStatus.WITHDRAWAL_REQUESTED, PaperStatus.WITHDRAWN];
      if (blocked.includes(paper.status)) {
        throw new AppError(
          'This manuscript is subject to a withdrawal request; the review invitation is on hold.',
          HttpStatus.CONFLICT,
          ErrorCode.WITHDRAWAL_PENDING,
        );
      }

      const assignment = await tx.reviewAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
      });
      if (assignment.status !== AssignmentStatus.INVITED) {
        throw new AppError(
          `This invitation was already answered (status: ${assignment.status}).`,
          HttpStatus.CONFLICT,
          ErrorCode.ASSIGNMENT_STATUS_CONFLICT,
        );
      }

      if (options.requireOpenInvitationWindow) {
        const open = await tx.invitationToken.findFirst({
          where: { assignmentId, purpose: 'REVIEW_INVITATION', expiresAt: { gt: new Date() } },
          select: { id: true },
        });
        if (!open) {
          throw new AppError(
            'The invitation window has closed. Please ask the editorial office to re-send the invitation.',
            HttpStatus.CONFLICT,
            ErrorCode.INVITATION_INVALID,
          );
        }
      }

      const now = new Date();
      const accepted = input.action === 'ACCEPT';
      await tx.reviewAssignment.update({
        where: { id: assignmentId },
        data: accepted
          ? { status: AssignmentStatus.ACCEPTED, respondedAt: now }
          : {
              status: AssignmentStatus.DECLINED,
              respondedAt: now,
              declineReason: input.declineReason ?? null,
            },
      });
      await tx.invitationToken.updateMany({
        where: { assignmentId, usedAt: null },
        data: { usedAt: now },
      });

      // Evaluator continuity (design §3.4): accepting with a different evaluator than the slot's
      // current active panel member updates the panel too, not just this round's assignment.
      if (accepted) {
        const activePanelMember = await tx.reviewPanelMember.findFirst({
          where: { paperId: paper.id, slotNumber: found.slotNumber, replacedAt: null },
        });
        if (activePanelMember && activePanelMember.evaluatorId !== evaluatorId) {
          const creationAudit = await tx.auditLog.findFirst({
            where: {
              entityType: 'ReviewAssignment',
              entityId: assignmentId,
              action: 'REVIEW_ASSIGNMENT_CREATED',
            },
            select: { userId: true, details: true },
          });
          const auditReason = (creationAudit?.details as Record<string, unknown> | null)?.reason;
          await tx.reviewPanelMember.update({
            where: { id: activePanelMember.id },
            data: {
              replacedAt: now,
              replacedById: creationAudit?.userId ?? null,
              replaceReason:
                typeof auditReason === 'string' && auditReason.trim().length > 0
                  ? auditReason
                  : 'Replaced by the editorial office',
            },
          });
          await tx.reviewPanelMember.create({
            data: {
              paperId: paper.id,
              slotNumber: found.slotNumber,
              evaluatorId,
              assignedAt: now,
              establishedInRoundId: found.reviewRound.id,
            },
          });
        }
      }

      await AuditService.record(tx, {
        userId: evaluatorId,
        userRole: UserRole.EVALUATOR,
        action: accepted ? 'REVIEW_INVITATION_ACCEPTED' : 'REVIEW_INVITATION_DECLINED',
        entityType: 'ReviewAssignment',
        entityId: assignmentId,
        details: {
          paperId: paper.id,
          paperCode: paper.paperCode,
          slotNumber: found.slotNumber,
          declineReason: input.declineReason ?? null,
        },
        ...meta,
      });

      await NotificationService.notifyAdmins(tx, {
        type: NotificationType.ASSIGNMENT_UPDATE,
        title: accepted ? 'Evaluator accepted review' : 'Evaluator declined review',
        message: accepted
          ? `Slot ${found.slotNumber} evaluator accepted the invitation for ${paper.paperCode}.`
          : `Slot ${found.slotNumber} evaluator declined ${paper.paperCode}. A replacement is needed.`,
        actionUrl: `/admin/papers/${paper.id}`,
      });

      const roundStarted = accepted
        ? await ReviewRoundService.tryStartRound(tx, found.reviewRound.id, meta)
        : false;

      return {
        assignmentStatus: accepted ? AssignmentStatus.ACCEPTED : AssignmentStatus.DECLINED,
        roundStarted,
      };
    });
  }

  // ------------------------------------------------------------------------------------------
  // Conflict-of-interest declaration
  // ------------------------------------------------------------------------------------------
  public static async declareConflict(
    assignmentId: string,
    evaluatorId: string,
    reason: string,
    meta: RequestMeta = {},
  ) {
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const found = await tx.reviewAssignment.findUnique({
        where: { id: assignmentId },
        include: { reviewRound: { select: { paperId: true } } },
      });
      if (!found) {
        throw new AppError(
          'Assignment not found',
          HttpStatus.NOT_FOUND,
          ErrorCode.ASSIGNMENT_NOT_FOUND,
        );
      }
      if (found.evaluatorId !== evaluatorId) {
        throw new AppError(
          'This assignment does not belong to you.',
          HttpStatus.FORBIDDEN,
          ErrorCode.ASSIGNMENT_ACCESS_DENIED,
        );
      }
      const paper = await PaperStatusService.lock(tx, found.reviewRound.paperId);

      const assignment = await tx.reviewAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
      });
      if (!WORKLOAD_ASSIGNMENT_STATUSES.includes(assignment.status)) {
        throw new AppError(
          `A conflict cannot be declared for an assignment in status ${assignment.status}.`,
          HttpStatus.CONFLICT,
          ErrorCode.ASSIGNMENT_STATUS_CONFLICT,
        );
      }

      // One declared conflict per evaluator & paper (partial unique index idx_coi_evaluator_paper)
      const existing = await tx.conflictOfInterest.findFirst({
        where: { evaluatorId, paperId: paper.id },
        select: { id: true },
      });
      if (existing) {
        await tx.conflictOfInterest.update({ where: { id: existing.id }, data: { reason } });
      } else {
        await tx.conflictOfInterest.create({ data: { evaluatorId, paperId: paper.id, reason } });
      }

      const now = new Date();
      await tx.reviewAssignment.update({
        where: { id: assignmentId },
        data: {
          status: AssignmentStatus.DECLINED,
          respondedAt: assignment.respondedAt ?? now,
          declineReason: `Conflict of interest: ${reason}`,
        },
      });
      await tx.invitationToken.updateMany({
        where: { assignmentId, usedAt: null },
        data: { usedAt: now },
      });

      await AuditService.record(tx, {
        userId: evaluatorId,
        userRole: UserRole.EVALUATOR,
        action: 'REVIEW_CONFLICT_DECLARED',
        entityType: 'ReviewAssignment',
        entityId: assignmentId,
        details: {
          paperId: paper.id,
          paperCode: paper.paperCode,
          slotNumber: assignment.slotNumber,
          reason,
        },
        ...meta,
      });

      await NotificationService.notifyAdmins(tx, {
        type: NotificationType.ASSIGNMENT_UPDATE,
        title: 'Conflict of interest declared',
        message: `The Slot ${assignment.slotNumber} evaluator for ${paper.paperCode} declared a conflict of interest and was released. Please assign a replacement.`,
        actionUrl: `/admin/papers/${paper.id}`,
      });

      return {
        assignmentStatus: AssignmentStatus.DECLINED,
        message:
          'Conflict of interest declared. Assignment successfully declined and editor notified.',
      };
    });
  }
}
