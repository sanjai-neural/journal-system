import {
  DecisionBasis,
  EditorialDecisionType,
  NotificationType,
  PaperStatus,
  Prisma,
  RoundStatus,
  UserRole,
} from '@prisma/client';
import type {
  AdminReviewDTO,
  DecisionResultDTO,
  ReviewsForDecisionDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { addDays } from '../../utils/dates.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AssignmentsService } from '../assignments/assignments.service.js';
import { ConflictService } from '../assignments/conflict.service.js';
import { ReviewQualityService } from '../assignments/review-quality.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { unpaidFee } from '../payments/payment-gate.js';
import { assertJournalWorkflow } from '../papers/conference-guard.js';
import {
  ADMIN_END_SOURCE_STATUSES,
  OVERRIDE_STATUS_TRANSITIONS,
  statusForDecision,
} from '../papers/paper-status.machine.js';
import {
  isCountedRealRound,
  MAX_REAL_REVIEW_ROUNDS,
  OPEN_ROUND_STATUSES,
  personName,
  ReviewRoundService,
  WORKLOAD_ASSIGNMENT_STATUSES,
} from '../assignments/review-round.service.js';
import { notificationEmails } from '../../services/email/notification-emails.js';
import { EditorialQueries } from './editorial.queries.js';

/** The author-visible text of an admin-terminated decision (design §5). The admin's own reason stays
 * private, in `directReason`, exactly like editorial direct publication's `DIRECT_DECISION_LETTER`. */
export const ADMIN_TERMINATED_DECISION_LETTER =
  'This manuscript will not proceed further in the review process.';

interface Actor {
  id: string;
}

const DEFAULT_REVISION_DAYS: Record<string, number> = {
  MINOR_REVISION: 14,
  MAJOR_REVISION: 45,
};

const DECISION_LABELS: Record<EditorialDecisionType, string> = {
  ACCEPT: 'Accepted',
  MINOR_REVISION: 'Minor revision required',
  MAJOR_REVISION: 'Major revision required',
  REJECT: 'Rejected',
};

const decisionInclude = {
  editor: {
    select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
  },
  reviewRound: { select: { roundNumber: true } },
} satisfies Prisma.EditorialDecisionInclude;

export class DecisionsService {
  // ------------------------------------------------------------------------------------------
  // Decision studio: side-by-side synthesis of the independent reviews
  // ------------------------------------------------------------------------------------------
  public static async getReviewsForDecision(
    paperId: string,
    roundNumber?: number,
  ): Promise<ReviewsForDecisionDTO> {
    const paper = await prisma.paper.findUnique({
      where: { id: paperId },
      select: { id: true, status: true },
    });
    if (!paper || paper.status === PaperStatus.DRAFT) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }

    const round = await prisma.reviewRound.findFirst({
      where: { paperId, ...(roundNumber ? { roundNumber } : {}) },
      orderBy: { roundNumber: 'desc' },
      include: {
        paperVersion: { select: { versionNumber: true } },
        assignments: {
          where: { review: { isNot: null } },
          orderBy: { slotNumber: 'asc' },
          include: {
            evaluator: {
              select: {
                id: true,
                email: true,
                authorProfile: { select: { firstName: true, lastName: true } },
              },
            },
            review: { include: { scores: true } },
            qualityRating: true,
          },
        },
        decisions: { where: { isCurrent: true }, include: decisionInclude },
      },
    });
    if (!round) {
      throw new AppError(
        'No review round exists for this paper yet.',
        HttpStatus.NOT_FOUND,
        ErrorCode.REVIEW_ROUND_NOT_FOUND,
      );
    }

    const reviews: AdminReviewDTO[] = round.assignments.map((a) => ({
      assignmentId: a.id,
      slotNumber: a.slotNumber,
      evaluatorId: a.evaluator.id,
      evaluatorName: personName(a.evaluator.authorProfile, a.evaluator.email),
      evaluatorEmail: a.evaluator.email,
      recommendation: a.review!.recommendation,
      scores: a.review!.scores.map((s) => ({
        criterion: s.criterion,
        score: s.score,
        remarks: s.remarks,
      })),
      commentsForAuthor: a.review!.commentsForAuthor,
      confidentialComments: a.review!.confidentialComments,
      submittedAt: a.review!.submittedAt.toISOString(),
      qualityRating: a.qualityRating ? ReviewQualityService.toDTO(a.qualityRating) : null,
      readyToPublish: a.review!.readyToPublish,
    }));

    return {
      roundId: round.id,
      roundNumber: round.roundNumber,
      paperVersionNumber: round.paperVersion.versionNumber,
      roundStatus: round.status,
      isEditorOnly: round.isEditorOnly,
      reviews,
      currentDecision: round.decisions[0]
        ? EditorialQueries.toDecisionDTO(round.decisions[0])
        : null,
    };
  }

  // ------------------------------------------------------------------------------------------
  // Formal decision (Rule 10: stored separately from evaluator recommendations)
  // ------------------------------------------------------------------------------------------
  public static async renderDecision(
    paperId: string,
    admin: Actor,
    body: {
      decisionType: EditorialDecisionType;
      decisionLetter: string;
      revisionDeadlineDays?: number;
    },
    meta: RequestMeta = {},
  ): Promise<DecisionResultDTO> {
    const outcome = await prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      assertJournalWorkflow(paper);
      await ConflictService.assertAdminNoConflict(
        tx,
        paperId,
        admin.id,
        'render a decision on this paper',
      );
      if (paper.status !== PaperStatus.DECISION_PENDING) {
        throw new AppError(
          `A decision can only be rendered while the paper is DECISION_PENDING (current status: ${paper.status}).`,
          HttpStatus.CONFLICT,
          ErrorCode.DECISION_NOT_ALLOWED,
        );
      }

      const round = await ReviewRoundService.latestRound(tx, paperId);
      if (!round || round.status !== RoundStatus.COMPLETED) {
        throw new AppError(
          'The latest review round has not been completed.',
          HttpStatus.CONFLICT,
          ErrorCode.DECISION_NOT_ALLOWED,
        );
      }
      const existing = await tx.editorialDecision.findFirst({
        where: { reviewRoundId: round.id, isCurrent: true },
        select: { id: true },
      });
      if (existing) {
        throw new AppError(
          'A decision already exists for this round. Use the override action to change it.',
          HttpStatus.CONFLICT,
          ErrorCode.DECISION_NOT_ALLOWED,
        );
      }

      const isRevision =
        body.decisionType === 'MINOR_REVISION' || body.decisionType === 'MAJOR_REVISION';
      if (isRevision) {
        // Evaluator continuity (design §5): a paper already at the real-round cap may only be
        // ACCEPTed or REJECTed, never sent through another revision round. Non-cancelled real
        // rounds only — the same definition the cap trigger and continueWithPanel both use.
        const rounds = await tx.reviewRound.findMany({
          where: { paperId },
          select: { status: true, isEditorOnly: true },
        });
        const realRoundCount = rounds.filter(isCountedRealRound).length;
        if (realRoundCount >= MAX_REAL_REVIEW_ROUNDS) {
          throw new AppError(
            `This paper has already had ${realRoundCount} real review rounds; only ACCEPT or REJECT is possible now.`,
            HttpStatus.CONFLICT,
            ErrorCode.REVIEW_ROUND_CAP_REACHED,
          );
        }
      }
      const revisionDeadline = isRevision
        ? addDays(new Date(), body.revisionDeadlineDays ?? DEFAULT_REVISION_DAYS[body.decisionType])
        : null;

      const decision = await tx.editorialDecision.create({
        data: {
          paperId,
          reviewRoundId: round.id,
          editorId: admin.id,
          decisionType: body.decisionType,
          decisionLetter: body.decisionLetter,
          revisionDeadline,
          isCurrent: true,
          isOverride: false,
        },
      });

      const to = statusForDecision(body.decisionType);
      await PaperStatusService.transition(tx, paperId, to, {
        userId: admin.id,
        role: UserRole.ADMIN,
        reason: `Editorial decision: ${body.decisionType}`,
        data: { revisionDeadline },
        details: { decisionId: decision.id, roundNumber: round.roundNumber },
        meta,
      });

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'EDITORIAL_DECISION_RENDERED',
        entityType: 'EditorialDecision',
        entityId: decision.id,
        details: {
          paperId,
          paperCode: paper.paperCode,
          decisionType: body.decisionType,
          roundNumber: round.roundNumber,
        },
        ...meta,
      });

      const author = await this.notifyAuthor(tx, paper, {
        type: isRevision
          ? NotificationType.REVISION_REQUESTED
          : NotificationType.EDITORIAL_DECISION,
        decisionType: body.decisionType,
        revisionDeadline,
      });

      return {
        decision,
        status: to,
        mail: { ...author, letter: body.decisionLetter, revisionDeadline, paper },
      };
    });

    await this.sendDecisionEmail(outcome.mail, outcome.decision.decisionType, false);

    return {
      decisionId: outcome.decision.id,
      paperStatus: outcome.status,
      decisionType: outcome.decision.decisionType,
      isCurrent: true,
      isOverride: false,
      previousDecisionId: null,
      renderedAt: outcome.decision.renderedAt.toISOString(),
    };
  }

  // ------------------------------------------------------------------------------------------
  // Override (Rule 11: immutable history + mandatory justification)
  // ------------------------------------------------------------------------------------------
  public static async overrideDecision(
    paperId: string,
    admin: Actor,
    body: {
      newDecisionType: EditorialDecisionType;
      overrideReason: string;
      decisionLetter: string;
      revisionDeadlineDays?: number;
    },
    meta: RequestMeta = {},
  ): Promise<DecisionResultDTO> {
    const outcome = await prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      assertJournalWorkflow(paper);
      await ConflictService.assertAdminNoConflict(
        tx,
        paperId,
        admin.id,
        'override the decision on this paper',
      );
      if (!OVERRIDE_STATUS_TRANSITIONS[paper.status]) {
        throw new AppError(
          `A decision cannot be overridden while the paper is ${paper.status}.`,
          HttpStatus.CONFLICT,
          ErrorCode.DECISION_NOT_ALLOWED,
        );
      }

      const current = await tx.editorialDecision.findFirst({
        where: { paperId, isCurrent: true },
        orderBy: { renderedAt: 'desc' },
      });
      if (!current) {
        throw new AppError(
          'There is no current editorial decision to override.',
          HttpStatus.CONFLICT,
          ErrorCode.NO_CURRENT_DECISION,
        );
      }
      // an editorial-direct acceptance goes straight into production, where decisions are final; never copy it
      if (current.basis !== DecisionBasis.PEER_REVIEW || !current.reviewRoundId) {
        throw new AppError(
          'An editorial-direct decision cannot be overridden.',
          HttpStatus.CONFLICT,
          ErrorCode.DECISION_NOT_ALLOWED,
        );
      }
      if (current.decisionType === body.newDecisionType) {
        throw new AppError(
          'The new decision must differ from the current decision.',
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
        );
      }

      const to = statusForDecision(body.newDecisionType);
      const isRevision =
        body.newDecisionType === 'MINOR_REVISION' || body.newDecisionType === 'MAJOR_REVISION';
      if (isRevision) {
        const rounds = await tx.reviewRound.findMany({
          where: { paperId },
          select: { status: true, isEditorOnly: true },
        });
        const realRoundCount = rounds.filter(isCountedRealRound).length;
        if (realRoundCount >= MAX_REAL_REVIEW_ROUNDS) {
          throw new AppError(
            `This paper has already had ${realRoundCount} real review rounds; only ACCEPT or REJECT is possible now.`,
            HttpStatus.CONFLICT,
            ErrorCode.REVIEW_ROUND_CAP_REACHED,
          );
        }
      }
      const revisionDeadline = isRevision
        ? addDays(
            new Date(),
            body.revisionDeadlineDays ?? DEFAULT_REVISION_DAYS[body.newDecisionType],
          )
        : null;

      // 1. Archive the current decision (the only mutation PostgreSQL permits: isCurrent true → false)
      await tx.editorialDecision.update({ where: { id: current.id }, data: { isCurrent: false } });

      // 2. Record the replacement linked to its predecessor (linear chain)
      const decision = await tx.editorialDecision.create({
        data: {
          paperId,
          reviewRoundId: current.reviewRoundId,
          editorId: admin.id,
          decisionType: body.newDecisionType,
          decisionLetter: body.decisionLetter,
          revisionDeadline,
          isCurrent: true,
          isOverride: true,
          previousDecisionId: current.id,
          overrideReason: body.overrideReason,
        },
      });

      // 3. Status change validated by the state machine in override mode
      await PaperStatusService.transition(tx, paperId, to, {
        userId: admin.id,
        role: UserRole.ADMIN,
        reason: body.overrideReason,
        override: true,
        data: { revisionDeadline },
        details: { decisionId: decision.id, previousDecisionId: current.id },
        meta,
      });

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'DECISION_OVERRIDDEN',
        entityType: 'EditorialDecision',
        entityId: decision.id,
        details: {
          paperId,
          paperCode: paper.paperCode,
          previousDecision: current.decisionType,
          previousDecisionId: current.id,
          newDecision: body.newDecisionType,
          reason: body.overrideReason,
        },
        ...meta,
      });

      const author = await this.notifyAuthor(tx, paper, {
        type: NotificationType.EDITORIAL_DECISION,
        decisionType: body.newDecisionType,
        revisionDeadline,
        isOverride: true,
      });

      return {
        decision,
        status: to,
        previousId: current.id,
        mail: { ...author, letter: body.decisionLetter, revisionDeadline, paper },
      };
    });

    await this.sendDecisionEmail(outcome.mail, outcome.decision.decisionType, true);

    return {
      decisionId: outcome.decision.id,
      paperStatus: outcome.status,
      decisionType: outcome.decision.decisionType,
      isCurrent: true,
      isOverride: true,
      previousDecisionId: outcome.previousId,
      renderedAt: outcome.decision.renderedAt.toISOString(),
    };
  }

  // ------------------------------------------------------------------------------------------
  // Admin end/decline at any stage (docs/EVALUATOR_CONTINUITY_DESIGN.md §5, NEW)
  // ------------------------------------------------------------------------------------------
  public static async endReview(
    paperId: string,
    admin: Actor,
    body: { reason: string; expectedUpdatedAt: string; confirmCancelOpenReviews?: boolean },
    meta: RequestMeta = {},
  ): Promise<DecisionResultDTO> {
    const outcome = await prisma.$transaction(
      async (tx) => {
        const paper = await PaperStatusService.lock(tx, paperId);
        assertJournalWorkflow(paper);
        await ConflictService.assertAdminNoConflict(
          tx,
          paperId,
          admin.id,
          'end review of this paper',
        );

        if (!ADMIN_END_SOURCE_STATUSES.includes(paper.status)) {
          throw new AppError(
            `A paper in status ${paper.status} cannot be ended this way.`,
            HttpStatus.CONFLICT,
            ErrorCode.PAPER_STATUS_CONFLICT,
          );
        }
        if (paper.updatedAt.toISOString() !== body.expectedUpdatedAt) {
          throw new AppError(
            'This paper changed since you opened it. Reload and try again.',
            HttpStatus.CONFLICT,
            ErrorCode.STALE_VERSION,
          );
        }

        const open = await tx.reviewAssignment.findMany({
          where: { reviewRound: { paperId }, status: { in: WORKLOAD_ASSIGNMENT_STATUSES } },
          orderBy: { id: 'asc' },
          select: { id: true },
        });
        if (open.length > 0 && body.confirmCancelOpenReviews !== true) {
          throw new AppError(
            `Peer review of this paper is under way (${open.length} open assignment(s)). Confirm that open assignments are cancelled.`,
            HttpStatus.CONFLICT,
            ErrorCode.OPEN_REVIEWS_NOT_CONFIRMED,
          );
        }

        const cancellations = [];
        for (const assignment of open) {
          cancellations.push(
            await AssignmentsService.cancelInTransaction(
              tx,
              assignment.id,
              admin,
              'Closed by the editorial office',
              meta,
            ),
          );
        }
        const openRounds = await tx.reviewRound.findMany({
          where: { paperId, status: { in: OPEN_ROUND_STATUSES } },
          select: { id: true, roundNumber: true },
        });
        for (const round of openRounds) {
          await tx.reviewRound.update({
            where: { id: round.id },
            data: { status: RoundStatus.CANCELLED },
          });
          await AuditService.record(tx, {
            userId: admin.id,
            userRole: UserRole.ADMIN,
            action: 'REVIEW_ROUND_CANCELLED',
            entityType: 'ReviewRound',
            entityId: round.id,
            details: { paperId, paperCode: paper.paperCode, roundNumber: round.roundNumber },
            ...meta,
          });
        }

        const latestRound = await ReviewRoundService.latestRound(tx, paperId);
        const decision = await tx.editorialDecision.create({
          data: {
            paperId,
            reviewRoundId: latestRound?.id ?? null,
            editorId: admin.id,
            decisionType: EditorialDecisionType.REJECT,
            basis: DecisionBasis.ADMIN_TERMINATED,
            directReason: body.reason,
            decisionLetter: ADMIN_TERMINATED_DECISION_LETTER,
          },
        });

        await PaperStatusService.transition(tx, paperId, PaperStatus.REJECTED, {
          userId: admin.id,
          role: UserRole.ADMIN,
          reason: body.reason,
          adminEnd: true,
          details: { decisionId: decision.id, basis: DecisionBasis.ADMIN_TERMINATED },
          meta,
        });

        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'EDITORIAL_DECISION_RENDERED',
          entityType: 'EditorialDecision',
          entityId: decision.id,
          details: {
            paperId,
            paperCode: paper.paperCode,
            basis: DecisionBasis.ADMIN_TERMINATED,
            previousStatus: paper.status,
            cancelledAssignments: cancellations.length,
            closedRounds: openRounds.length,
          },
          ...meta,
        });

        const author = await this.notifyAuthor(tx, paper, {
          type: NotificationType.EDITORIAL_DECISION,
          decisionType: EditorialDecisionType.REJECT,
          revisionDeadline: null,
        });

        return {
          decision,
          cancellations,
          mail: {
            ...author,
            letter: ADMIN_TERMINATED_DECISION_LETTER,
            revisionDeadline: null,
            paper,
          },
        };
      },
      { timeout: 30_000 },
    );

    for (const cancellation of outcome.cancellations) {
      await AssignmentsService.sendCancellationEmail(cancellation);
    }
    await this.sendDecisionEmail(outcome.mail, outcome.decision.decisionType, false);

    return {
      decisionId: outcome.decision.id,
      paperStatus: PaperStatus.REJECTED,
      decisionType: outcome.decision.decisionType,
      isCurrent: true,
      isOverride: false,
      previousDecisionId: null,
      renderedAt: outcome.decision.renderedAt.toISOString(),
    };
  }

  // ------------------------------------------------------------------------------------------
  // Direct decision after a revision (no external re-review)
  // ------------------------------------------------------------------------------------------
  public static async startEditorOnlyRound(paperId: string, admin: Actor, meta: RequestMeta = {}) {
    return prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      assertJournalWorkflow(paper);
      await ConflictService.assertAdminNoConflict(
        tx,
        paperId,
        admin.id,
        'start an editor-only decision round on this paper',
      );
      if (paper.status !== PaperStatus.REVISION_SUBMITTED) {
        throw new AppError(
          `An editor-only decision round can only start after a revision was submitted (current status: ${paper.status}).`,
          HttpStatus.CONFLICT,
          ErrorCode.PAPER_STATUS_CONFLICT,
        );
      }
      const latestRound = await ReviewRoundService.latestRound(tx, paperId);
      if (latestRound && latestRound.status !== RoundStatus.COMPLETED) {
        const active = await tx.reviewAssignment.count({
          where: {
            reviewRoundId: latestRound.id,
            status: { in: ['INVITED', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED'] },
          },
        });
        if (active > 0) {
          throw new AppError(
            'Reviewers are already invited to re-review this revision. Cancel those assignments first.',
            HttpStatus.CONFLICT,
            ErrorCode.PAPER_STATUS_CONFLICT,
          );
        }
      }
      const latestVersion = await tx.paperVersion.findFirstOrThrow({
        where: { paperId },
        orderBy: { versionNumber: 'desc' },
      });

      const now = new Date();
      const round = await tx.reviewRound.create({
        data: {
          paperId,
          paperVersionId: latestVersion.id,
          roundNumber: (latestRound?.roundNumber ?? 0) + 1,
          status: RoundStatus.COMPLETED,
          isEditorOnly: true,
          targetDeadline: now,
          startedAt: now,
          completedAt: now,
        },
      });

      await PaperStatusService.transition(tx, paperId, PaperStatus.DECISION_PENDING, {
        userId: admin.id,
        role: UserRole.ADMIN,
        reason: 'Editor will decide directly on the revised manuscript',
        details: { roundNumber: round.roundNumber, editorOnly: true },
        meta,
      });
      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'EDITOR_ONLY_ROUND_STARTED',
        entityType: 'ReviewRound',
        entityId: round.id,
        details: {
          paperId,
          paperCode: paper.paperCode,
          roundNumber: round.roundNumber,
          versionNumber: latestVersion.versionNumber,
        },
        ...meta,
      });
      return { roundNumber: round.roundNumber, status: PaperStatus.DECISION_PENDING };
    });
  }

  // ------------------------------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------------------------------
  private static async notifyAuthor(
    tx: Prisma.TransactionClient,
    paper: { id: string; paperCode: string; title: string; submittingUserId: string },
    info: {
      type: NotificationType;
      decisionType: EditorialDecisionType;
      revisionDeadline: Date | null;
      isOverride?: boolean;
    },
  ) {
    await NotificationService.notify(tx, paper.submittingUserId, {
      type: info.type,
      title: info.isOverride ? 'Editorial decision updated' : 'Editorial decision received',
      message: `${paper.paperCode}: ${DECISION_LABELS[info.decisionType]}.`,
      actionUrl: `/author/papers/${paper.id}`,
    });
    const author = await tx.user.findUniqueOrThrow({
      where: { id: paper.submittingUserId },
      select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
    });
    return { to: author.email, name: personName(author.authorProfile, author.email) };
  }

  private static async sendDecisionEmail(
    mail: {
      to: string;
      name: string;
      letter: string;
      revisionDeadline: Date | null;
      paper: { id: string; paperCode: string; title: string };
    },
    decisionType: EditorialDecisionType,
    isOverride: boolean,
  ): Promise<void> {
    try {
      await notificationEmails.editorialDecision(mail.to, mail.name, {
        paperCode: mail.paper.paperCode,
        title: mail.paper.title,
        decisionLabel: DECISION_LABELS[decisionType],
        letter: mail.letter,
        revisionDeadline: mail.revisionDeadline,
        paperId: mail.paper.id,
        isOverride,
        feeInr: decisionType === 'ACCEPT' ? await unpaidFee(prisma, mail.paper.id) : null,
      });
    } catch (error) {
      console.error('Decision email failed:', error);
    }
  }
}
