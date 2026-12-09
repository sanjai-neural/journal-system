import {
  AssignmentStatus,
  NotificationType,
  PaperStatus,
  Prisma,
  ReviewPath,
  RoundStatus,
  UserRole,
  type ScoreCriterion,
} from '@prisma/client';
import type {
  EvaluatorAssignmentDetailDTO,
  EvaluatorAssignmentListItemDTO,
  EvaluatorDashboardDTO,
  PeerReviewDTO,
  ReviewDraftDTO,
  ReviewScoreDTO,
  SubmittedReviewDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { PaperVersionsService } from '../papers/paper-versions.service.js';
import { DecisionLetterService } from '../papers/decision-letter.service.js';
import {
  ReviewRoundService,
  STANDARD_SLOTS,
  WORKLOAD_ASSIGNMENT_STATUSES,
} from '../assignments/review-round.service.js';

interface SubmitReviewInput {
  recommendation: Prisma.ReviewCreateInput['recommendation'];
  scores: Array<{ criterion: ScoreCriterion; score: number; remarks?: string }>;
  commentsForAuthor: string;
  confidentialComments?: string;
  readyToPublish: boolean;
}

interface DraftInput {
  recommendation?: Prisma.ReviewCreateInput['recommendation'] | null;
  scores?: Array<{ criterion: ScoreCriterion; score: number; remarks?: string }>;
  commentsForAuthor?: string;
  confidentialComments?: string;
}

const assignmentInclude = {
  reviewRound: {
    select: {
      id: true,
      paperId: true,
      paperVersionId: true,
      roundNumber: true,
      status: true,
      isEditorOnly: true,
      paperVersion: {
        select: { versionNumber: true, blindedFileKey: true, blindedScrubVerifiedAt: true },
      },
      // Blinded projection: NEVER select authors, submitting user, or storage keys of the original file.
      paper: {
        select: {
          id: true,
          paperCode: true,
          title: true,
          abstract: true,
          keywords: true,
          subjectCategory: true,
          status: true,
          // only to end file access after direct publication; never part of an evaluator payload
          reviewPath: true,
        },
      },
    },
  },
  review: { include: { scores: true } },
  draft: true,
} satisfies Prisma.ReviewAssignmentInclude;

type AssignmentRecord = Prisma.ReviewAssignmentGetPayload<{ include: typeof assignmentInclude }>;

const toScoreDTO = (s: {
  criterion: ScoreCriterion;
  score: number;
  remarks: string | null;
}): ReviewScoreDTO => ({
  criterion: s.criterion,
  score: s.score,
  remarks: s.remarks,
});

const isOverdue = (a: { deadlineAt: Date; status: AssignmentStatus }, now = new Date()): boolean =>
  a.deadlineAt < now &&
  (a.status === AssignmentStatus.ACCEPTED || a.status === AssignmentStatus.IN_PROGRESS);

const toListItem = (
  a: AssignmentRecord,
  earlierDecisionLetterRounds: number[] = [],
): EvaluatorAssignmentListItemDTO => ({
  assignmentId: a.id,
  paperCode: a.reviewRound.paper.paperCode,
  paperTitle: a.reviewRound.paper.title,
  // An evaluator assignment only ever exists for a JOURNAL paper (conference papers never reach assignment).
  subjectCategory: a.reviewRound.paper.subjectCategory!,
  versionNumber: a.reviewRound.paperVersion.versionNumber,
  roundNumber: a.reviewRound.roundNumber,
  roundStatus: a.reviewRound.status,
  assignmentStatus: a.status,
  invitedAt: a.invitedAt.toISOString(),
  respondedAt: a.respondedAt?.toISOString() ?? null,
  deadlineAt: a.deadlineAt.toISOString(),
  isSubmitted: a.status === AssignmentStatus.SUBMITTED,
  isOverdue: isOverdue(a),
  earlierDecisionLetterRounds,
});

const forbidden = (message: string, code: string = ErrorCode.ASSIGNMENT_ACCESS_DENIED) =>
  new AppError(message, HttpStatus.FORBIDDEN, code);

export class ReviewsService {
  // ------------------------------------------------------------------------------------------
  // Loading helpers
  // ------------------------------------------------------------------------------------------
  private static async load(assignmentId: string, evaluatorId: string): Promise<AssignmentRecord> {
    const assignment = await prisma.reviewAssignment.findUnique({
      where: { id: assignmentId },
      include: assignmentInclude,
    });
    if (!assignment) {
      throw new AppError(
        'Assignment not found',
        HttpStatus.NOT_FOUND,
        ErrorCode.ASSIGNMENT_NOT_FOUND,
      );
    }
    if (assignment.evaluatorId !== evaluatorId) {
      throw forbidden('This assignment does not belong to you.');
    }
    return assignment;
  }

  private static assertStillActive(a: { status: AssignmentStatus }): void {
    if (a.status === AssignmentStatus.DECLINED || a.status === AssignmentStatus.CANCELLED) {
      throw forbidden('This assignment is no longer active.');
    }
  }

  // ------------------------------------------------------------------------------------------
  // Queue & dashboard
  // ------------------------------------------------------------------------------------------
  public static async listAssignments(
    evaluatorId: string,
  ): Promise<EvaluatorAssignmentListItemDTO[]> {
    const rows = await prisma.reviewAssignment.findMany({
      where: { evaluatorId },
      include: assignmentInclude,
      orderBy: { invitedAt: 'desc' },
    });
    const letterRoundsByPaper = await DecisionLetterService.earlierRoundsForEvaluator(evaluatorId, [
      ...new Set(rows.map((a) => a.reviewRound.paper.id)),
    ]);
    return rows.map((a) => toListItem(a, letterRoundsByPaper.get(a.reviewRound.paper.id) ?? []));
  }

  public static async dashboard(evaluatorId: string): Promise<EvaluatorDashboardDTO> {
    const items = await this.listAssignments(evaluatorId);
    const active = items.filter(
      (i) =>
        i.assignmentStatus === AssignmentStatus.ACCEPTED ||
        i.assignmentStatus === AssignmentStatus.IN_PROGRESS,
    );
    return {
      pendingInvitations: items.filter((i) => i.assignmentStatus === AssignmentStatus.INVITED)
        .length,
      activeReviews: active.length,
      completedReviews: items.filter((i) => i.assignmentStatus === AssignmentStatus.SUBMITTED)
        .length,
      overdueReviews: items.filter((i) => i.isOverdue).length,
      upcoming: [...active, ...items.filter((i) => i.assignmentStatus === AssignmentStatus.INVITED)]
        .sort((a, b) => a.deadlineAt.localeCompare(b.deadlineAt))
        .slice(0, 5),
    };
  }

  // ------------------------------------------------------------------------------------------
  // Detail
  // ------------------------------------------------------------------------------------------
  private static async peerSubmitted(assignment: AssignmentRecord): Promise<{ id: string } | null> {
    const peer = await prisma.reviewAssignment.findFirst({
      where: {
        reviewRoundId: assignment.reviewRound.id,
        id: { not: assignment.id },
        status: AssignmentStatus.SUBMITTED,
        review: { isNot: null },
      },
      select: { id: true },
    });
    return peer;
  }

  public static async getAssignment(
    assignmentId: string,
    evaluatorId: string,
  ): Promise<EvaluatorAssignmentDetailDTO> {
    const assignment = await this.load(assignmentId, evaluatorId);
    this.assertStillActive(assignment);

    const myReview: SubmittedReviewDTO | null = assignment.review
      ? {
          id: assignment.review.id,
          recommendation: assignment.review.recommendation,
          scores: assignment.review.scores.map(toScoreDTO),
          commentsForAuthor: assignment.review.commentsForAuthor,
          confidentialComments: assignment.review.confidentialComments,
          submittedAt: assignment.review.submittedAt.toISOString(),
          readyToPublish: assignment.review.readyToPublish,
        }
      : null;

    const draft: ReviewDraftDTO | null = assignment.draft
      ? {
          recommendation: assignment.draft.recommendation,
          scores: (assignment.draft.scores as unknown as ReviewScoreDTO[]) ?? [],
          commentsForAuthor: assignment.draft.commentsForAuthor,
          confidentialComments: assignment.draft.confidentialComments,
          updatedAt: assignment.draft.updatedAt.toISOString(),
        }
      : null;

    const peerAvailable = myReview ? Boolean(await this.peerSubmitted(assignment)) : false;
    const letterRoundsByPaper = await DecisionLetterService.earlierRoundsForEvaluator(evaluatorId, [
      assignment.reviewRound.paper.id,
    ]);

    return {
      ...toListItem(assignment, letterRoundsByPaper.get(assignment.reviewRound.paper.id) ?? []),
      paperId: assignment.reviewRound.paper.id,
      versionId: assignment.reviewRound.paperVersionId,
      abstract: assignment.reviewRound.paper.abstract,
      keywords: assignment.reviewRound.paper.keywords,
      canSubmit:
        (assignment.status === AssignmentStatus.ACCEPTED ||
          assignment.status === AssignmentStatus.IN_PROGRESS) &&
        assignment.reviewRound.status === RoundStatus.IN_PROGRESS &&
        assignment.reviewRound.paper.status === PaperStatus.UNDER_REVIEW,
      hasBlindedManuscript: Boolean(
        assignment.reviewRound.paper.reviewPath === ReviewPath.PEER_REVIEWED &&
        assignment.reviewRound.paperVersion.blindedFileKey &&
        assignment.reviewRound.paperVersion.blindedScrubVerifiedAt,
      ),
      myReview,
      draft,
      peerReviewAvailable: peerAvailable,
    };
  }

  // ------------------------------------------------------------------------------------------
  // Blinded manuscript access (+ ACCEPTED → IN_PROGRESS on first open)
  // ------------------------------------------------------------------------------------------
  public static async openManuscript(
    assignmentId: string,
    evaluatorId: string,
    meta: RequestMeta = {},
  ) {
    const assignment = await this.load(assignmentId, evaluatorId);
    if (
      assignment.status !== AssignmentStatus.ACCEPTED &&
      assignment.status !== AssignmentStatus.IN_PROGRESS &&
      assignment.status !== AssignmentStatus.SUBMITTED
    ) {
      throw forbidden(
        'Accept the invitation before downloading the manuscript.',
        ErrorCode.DOWNLOAD_ACCESS_DENIED,
      );
    }

    const file = await PaperVersionsService.downloadManuscript(
      assignment.reviewRound.paperId,
      assignment.reviewRound.paperVersionId,
      { id: evaluatorId, role: UserRole.EVALUATOR },
      'blinded',
      meta,
    );

    await this.markStarted(
      assignment.id,
      evaluatorId,
      assignment.reviewRound.paper.paperCode,
      meta,
    );
    return file;
  }

  private static async markStarted(
    assignmentId: string,
    evaluatorId: string,
    paperCode: string,
    meta: RequestMeta,
  ) {
    const moved = await prisma.reviewAssignment.updateMany({
      where: { id: assignmentId, status: AssignmentStatus.ACCEPTED },
      data: { status: AssignmentStatus.IN_PROGRESS },
    });
    if (moved.count === 1) {
      await AuditService.record(prisma, {
        userId: evaluatorId,
        userRole: UserRole.EVALUATOR,
        action: 'REVIEW_STARTED',
        entityType: 'ReviewAssignment',
        entityId: assignmentId,
        details: { paperCode },
        ...meta,
      });
    }
  }

  // ------------------------------------------------------------------------------------------
  // Draft persistence
  // ------------------------------------------------------------------------------------------
  public static async saveDraft(
    assignmentId: string,
    evaluatorId: string,
    input: DraftInput,
    meta: RequestMeta = {},
  ): Promise<ReviewDraftDTO> {
    const assignment = await this.load(assignmentId, evaluatorId);
    if (
      assignment.status !== AssignmentStatus.ACCEPTED &&
      assignment.status !== AssignmentStatus.IN_PROGRESS
    ) {
      throw new AppError(
        assignment.status === AssignmentStatus.SUBMITTED
          ? 'This review has already been submitted and is locked.'
          : `Drafts can only be saved after accepting the invitation (status: ${assignment.status}).`,
        HttpStatus.CONFLICT,
        assignment.status === AssignmentStatus.SUBMITTED
          ? ErrorCode.REVIEW_ALREADY_SUBMITTED
          : ErrorCode.ASSIGNMENT_STATUS_CONFLICT,
      );
    }

    const data = {
      ...(input.recommendation !== undefined ? { recommendation: input.recommendation } : {}),
      ...(input.scores !== undefined
        ? { scores: input.scores as unknown as Prisma.InputJsonValue }
        : {}),
      ...(input.commentsForAuthor !== undefined
        ? { commentsForAuthor: input.commentsForAuthor }
        : {}),
      ...(input.confidentialComments !== undefined
        ? { confidentialComments: input.confidentialComments }
        : {}),
    };

    const draft = await prisma.reviewDraft.upsert({
      where: { assignmentId },
      create: { assignmentId, ...data },
      update: data,
    });
    await this.markStarted(assignmentId, evaluatorId, assignment.reviewRound.paper.paperCode, meta);

    return {
      recommendation: draft.recommendation,
      scores: (draft.scores as unknown as ReviewScoreDTO[]) ?? [],
      commentsForAuthor: draft.commentsForAuthor,
      confidentialComments: draft.confidentialComments,
      updatedAt: draft.updatedAt.toISOString(),
    };
  }

  // ------------------------------------------------------------------------------------------
  // Submission (immutable once locked — Rules 6, 10, 12, 13)
  // ------------------------------------------------------------------------------------------
  public static async submitReview(
    assignmentId: string,
    evaluatorId: string,
    input: SubmitReviewInput,
    meta: RequestMeta = {},
  ) {
    const preliminary = await this.load(assignmentId, evaluatorId);

    try {
      return await prisma.$transaction(async (tx) => {
        const paper = await PaperStatusService.lock(tx, preliminary.reviewRound.paperId);
        const assignment = await tx.reviewAssignment.findUniqueOrThrow({
          where: { id: assignmentId },
          include: { reviewRound: true },
        });

        if (assignment.status === AssignmentStatus.SUBMITTED) {
          throw new AppError(
            'This review has already been submitted and is locked.',
            HttpStatus.CONFLICT,
            ErrorCode.REVIEW_ALREADY_SUBMITTED,
          );
        }
        if (
          assignment.status !== AssignmentStatus.ACCEPTED &&
          assignment.status !== AssignmentStatus.IN_PROGRESS
        ) {
          throw new AppError(
            `A review cannot be submitted while the assignment is ${assignment.status}.`,
            HttpStatus.CONFLICT,
            ErrorCode.ASSIGNMENT_STATUS_CONFLICT,
          );
        }
        if (paper.status === PaperStatus.WITHDRAWAL_REQUESTED) {
          throw new AppError(
            'The author has requested withdrawal of this manuscript; reviewing is on hold.',
            HttpStatus.CONFLICT,
            ErrorCode.WITHDRAWAL_PENDING,
          );
        }
        if (
          assignment.reviewRound.status !== RoundStatus.IN_PROGRESS ||
          paper.status !== PaperStatus.UNDER_REVIEW
        ) {
          throw new AppError(
            'Reviews can be submitted only after BOTH evaluators have accepted and the review round has started.',
            HttpStatus.CONFLICT,
            ErrorCode.ROUND_NOT_STARTED,
          );
        }

        // 1. Insert the review UNLOCKED with its six scores, then lock it. The PostgreSQL trigger
        //    trg_verify_review_completeness independently rejects locking an incomplete scorecard,
        //    and trg_guard_review/_score make the row immutable afterwards.
        const review = await tx.review.create({
          data: {
            assignmentId,
            recommendation: input.recommendation,
            commentsForAuthor: input.commentsForAuthor,
            confidentialComments: input.confidentialComments || null,
            readyToPublish: input.readyToPublish,
            isLocked: false,
            scores: {
              create: input.scores.map((s) => ({
                criterion: s.criterion,
                score: s.score,
                remarks: s.remarks || null,
              })),
            },
          },
        });
        const locked = await tx.review.update({
          where: { id: review.id },
          data: { isLocked: true },
        });

        await tx.reviewAssignment.update({
          where: { id: assignmentId },
          data: { status: AssignmentStatus.SUBMITTED },
        });
        await tx.reviewDraft.deleteMany({ where: { assignmentId } });

        await AuditService.record(tx, {
          userId: evaluatorId,
          userRole: UserRole.EVALUATOR,
          action: 'REVIEW_SUBMITTED',
          entityType: 'Review',
          entityId: review.id,
          details: {
            paperId: paper.id,
            paperCode: paper.paperCode,
            assignmentId,
            slotNumber: assignment.slotNumber,
            roundNumber: assignment.reviewRound.roundNumber,
            paperVersionId: assignment.reviewRound.paperVersionId,
            recommendation: input.recommendation,
          },
          ...meta,
        });

        await NotificationService.notifyAdmins(tx, {
          type: NotificationType.REVIEW_SUBMITTED,
          title: 'Evaluation submitted',
          message: `The Slot ${assignment.slotNumber} evaluator submitted a review for ${paper.paperCode}.`,
          actionUrl: `/admin/papers/${paper.id}`,
        });

        const roundCompleted = await ReviewRoundService.tryCompleteRound(
          tx,
          assignment.reviewRoundId,
          meta,
        );

        return {
          reviewId: locked.id,
          submittedAt: locked.submittedAt.toISOString(),
          roundCompleted,
          message: 'Review submitted successfully and locked.',
        };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError(
          'This review has already been submitted and is locked.',
          HttpStatus.CONFLICT,
          ErrorCode.REVIEW_ALREADY_SUBMITTED,
        );
      }
      throw error;
    }
  }

  // ------------------------------------------------------------------------------------------
  // Cross-reviewer blindness (Rule 7)
  // ------------------------------------------------------------------------------------------
  /**
   * The other evaluator's review becomes visible ONLY after the caller has submitted their own AND the
   * other evaluator has submitted theirs. It is anonymous and excludes confidential editor comments.
   */
  public static async getPeerReview(
    assignmentId: string,
    evaluatorId: string,
  ): Promise<PeerReviewDTO> {
    const assignment = await this.load(assignmentId, evaluatorId);
    const lockedError = () =>
      new AppError(
        'The other evaluator’s review is only revealed after both reviews have been submitted.',
        HttpStatus.FORBIDDEN,
        ErrorCode.PEER_REVIEW_LOCKED,
      );

    if (assignment.status !== AssignmentStatus.SUBMITTED || !assignment.review) throw lockedError();

    const peer = await prisma.reviewAssignment.findFirst({
      where: {
        reviewRoundId: assignment.reviewRound.id,
        id: { not: assignment.id },
        status: AssignmentStatus.SUBMITTED,
      },
      include: { review: { include: { scores: true } } },
    });
    if (!peer?.review) throw lockedError();

    return {
      label: `Reviewer ${STANDARD_SLOTS.includes(peer.slotNumber as 1 | 2) ? (peer.slotNumber === 1 ? 'A' : 'B') : 'X'}`,
      recommendation: peer.review.recommendation,
      scores: peer.review.scores.map(toScoreDTO),
      commentsForAuthor: peer.review.commentsForAuthor,
      submittedAt: peer.review.submittedAt.toISOString(),
    };
  }

  /** Workload helper reused by tests/analytics. */
  public static activeStatuses(): AssignmentStatus[] {
    return WORKLOAD_ASSIGNMENT_STATUSES;
  }
}
