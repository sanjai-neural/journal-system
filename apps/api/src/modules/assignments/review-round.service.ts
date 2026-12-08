import {
  AssignmentStatus,
  NotificationType,
  PaperStatus,
  RoundStatus,
  SubmissionTarget,
  type Prisma,
  type PrismaClient,
  type ReviewRound,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import type { RequestMeta } from '../../utils/request-meta.js';

type Client = PrismaClient | Prisma.TransactionClient;

/** A slot is "taken" while its assignment is anywhere in the active lifecycle. */
export const ACTIVE_ASSIGNMENT_STATUSES: AssignmentStatus[] = [
  AssignmentStatus.INVITED,
  AssignmentStatus.ACCEPTED,
  AssignmentStatus.IN_PROGRESS,
  AssignmentStatus.SUBMITTED,
];

/** Statuses that mean the evaluator has committed to the review. */
export const COMMITTED_ASSIGNMENT_STATUSES: AssignmentStatus[] = [
  AssignmentStatus.ACCEPTED,
  AssignmentStatus.IN_PROGRESS,
  AssignmentStatus.SUBMITTED,
];

/** Statuses that count toward an evaluator's current workload. */
export const WORKLOAD_ASSIGNMENT_STATUSES: AssignmentStatus[] = [
  AssignmentStatus.INVITED,
  AssignmentStatus.ACCEPTED,
  AssignmentStatus.IN_PROGRESS,
];

/** A round that can still change. COMPLETED and CANCELLED rounds are history. */
export const OPEN_ROUND_STATUSES: RoundStatus[] = [RoundStatus.PENDING, RoundStatus.IN_PROGRESS];
export const isRoundOpen = (round: { status: RoundStatus }): boolean =>
  OPEN_ROUND_STATUSES.includes(round.status);

export const STANDARD_SLOTS = [1, 2] as const;

/** Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §2.4): a JOURNAL paper may not open a 4th
 * REAL, non-cancelled review round. Counts rounds with isEditorOnly=false and status != CANCELLED. */
export const MAX_REAL_REVIEW_ROUNDS = 3;

/** A round that counts toward the real-round cap (design §2.4, amended chunk 2 Stage 0: a CANCELLED
 * real round never produced reviews, so it must not count). Used identically by continueWithPanel and
 * by the decision-level checks in renderDecision/overrideDecision — one shared definition. */
export const isCountedRealRound = (round: {
  isEditorOnly: boolean;
  status: RoundStatus;
}): boolean => !round.isEditorOnly && round.status !== RoundStatus.CANCELLED;

export function personName(
  profile: { firstName: string; lastName: string } | null | undefined,
  fallback: string,
): string {
  const name = profile ? `${profile.firstName} ${profile.lastName}`.trim() : '';
  return name || fallback;
}

/** The subject/category label shown to an evaluator: a journal paper's subjectCategory, or a conference
 * paper's track name (subjectCategory is NULL for a conference paper). */
export function categoryLabelFor(
  paper: { subjectCategory: string | null },
  track: { name: string } | null,
): string {
  return paper.subjectCategory ?? track?.name ?? 'General';
}

/**
 * Review-round state transitions shared by the assignment (Phase 5) and review (Phase 6) modules.
 *
 *  - PENDING → IN_PROGRESS once BOTH slots hold a committed (accepted) evaluator; the paper moves to
 *    UNDER_REVIEW. PostgreSQL's trg_verify_review_round_start independently enforces the precondition.
 *  - IN_PROGRESS → COMPLETED once BOTH slots hold a submitted review; the paper moves through
 *    REVIEWS_COMPLETED to DECISION_PENDING.
 */
export class ReviewRoundService {
  public static async latestRound(client: Client, paperId: string): Promise<ReviewRound | null> {
    return client.reviewRound.findFirst({
      where: { paperId },
      orderBy: { roundNumber: 'desc' },
    });
  }

  public static async tryStartRound(
    tx: Prisma.TransactionClient,
    roundId: string,
    meta: RequestMeta = {},
  ): Promise<boolean> {
    const round = await tx.reviewRound.findUniqueOrThrow({
      where: { id: roundId },
      include: {
        assignments: {
          select: { slotNumber: true, status: true, evaluatorId: true, respondedAt: true },
        },
        paper: true,
      },
    });
    if (round.status !== RoundStatus.PENDING) return false;

    const committed = round.assignments.filter((a) =>
      COMMITTED_ASSIGNMENT_STATUSES.includes(a.status),
    );
    const committedSlots = new Set(committed.map((a) => a.slotNumber));
    if (!STANDARD_SLOTS.every((slot) => committedSlots.has(slot))) return false;

    await tx.reviewRound.update({
      where: { id: roundId },
      data: { status: RoundStatus.IN_PROGRESS, startedAt: new Date() },
    });

    // Evaluator continuity (design §3.2): bootstrap the panel the one time round 1 actually starts —
    // JOURNAL only, and only here, since an INVITED slot is provisional until both are committed.
    if (round.roundNumber === 1 && round.paper.submissionTarget === SubmissionTarget.JOURNAL) {
      for (const a of committed) {
        await tx.reviewPanelMember.create({
          data: {
            paperId: round.paperId,
            slotNumber: a.slotNumber,
            evaluatorId: a.evaluatorId,
            assignedAt: a.respondedAt ?? new Date(),
            establishedInRoundId: round.id,
          },
        });
      }
    }

    await PaperStatusService.transition(tx, round.paperId, PaperStatus.UNDER_REVIEW, {
      role: 'SYSTEM',
      reason: 'Both evaluators accepted their assignments',
      details: { roundNumber: round.roundNumber },
      meta,
    });

    await AuditService.record(tx, {
      userRole: 'SYSTEM',
      action: 'REVIEW_ROUND_STARTED',
      entityType: 'ReviewRound',
      entityId: roundId,
      details: {
        paperId: round.paperId,
        paperCode: round.paper.paperCode,
        roundNumber: round.roundNumber,
      },
      ...meta,
    });

    await NotificationService.notifyAdmins(tx, {
      type: NotificationType.ASSIGNMENT_UPDATE,
      title: 'Peer review has started',
      message: `Both evaluators accepted for ${round.paper.paperCode} (round ${round.roundNumber}); the paper is now under review.`,
      actionUrl: `/admin/papers/${round.paperId}`,
    });
    return true;
  }

  public static async tryCompleteRound(
    tx: Prisma.TransactionClient,
    roundId: string,
    meta: RequestMeta = {},
  ): Promise<boolean> {
    const round = await tx.reviewRound.findUniqueOrThrow({
      where: { id: roundId },
      include: { assignments: { select: { slotNumber: true, status: true } }, paper: true },
    });
    if (round.status !== RoundStatus.IN_PROGRESS) return false;

    const submittedSlots = new Set(
      round.assignments
        .filter((a) => a.status === AssignmentStatus.SUBMITTED)
        .map((a) => a.slotNumber),
    );
    if (!STANDARD_SLOTS.every((slot) => submittedSlots.has(slot))) return false;

    await tx.reviewRound.update({
      where: { id: roundId },
      data: { status: RoundStatus.COMPLETED, completedAt: new Date() },
    });

    await PaperStatusService.transition(tx, round.paperId, PaperStatus.REVIEWS_COMPLETED, {
      role: 'SYSTEM',
      reason: 'All evaluator reviews submitted',
      details: { roundNumber: round.roundNumber },
      meta,
    });
    await PaperStatusService.transition(tx, round.paperId, PaperStatus.DECISION_PENDING, {
      role: 'SYSTEM',
      reason: 'Awaiting editorial decision',
      details: { roundNumber: round.roundNumber },
      meta,
    });

    await AuditService.record(tx, {
      userRole: 'SYSTEM',
      action: 'REVIEW_ROUND_COMPLETED',
      entityType: 'ReviewRound',
      entityId: roundId,
      details: {
        paperId: round.paperId,
        paperCode: round.paper.paperCode,
        roundNumber: round.roundNumber,
      },
      ...meta,
    });

    await NotificationService.notifyAdmins(tx, {
      type: NotificationType.REVIEW_SUBMITTED,
      title: 'All reviews submitted',
      message: `Both evaluations for ${round.paper.paperCode} are in. The manuscript is ready for an editorial decision.`,
      actionUrl: `/admin/papers/${round.paperId}`,
    });
    return true;
  }
}
