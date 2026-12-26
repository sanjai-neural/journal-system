import {
  AssignmentStatus,
  PaperStatus,
  RoundStatus,
  SubmissionTarget,
  type Prisma,
  type ReviewPath,
} from '@prisma/client';
import type {
  AdminAssignmentDTO,
  AdminPaperAction,
  AdminPaperDetailDTO,
  AdminPaperListItemDTO,
  AssignmentAccess,
  EditorialDecisionDTO,
  EvaluatorSlotDTO,
  ReviewRoundDTO,
  ReviewSummaryDTO,
  StageCountsDTO,
  SubmissionStage,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';
import { toVersionDTO } from '../papers/paper-versions.service.js';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  isCountedRealRound,
  MAX_REAL_REVIEW_ROUNDS,
  WORKLOAD_ASSIGNMENT_STATUSES,
  isRoundOpen,
  personName,
} from '../assignments/review-round.service.js';
import { ADMIN_END_SOURCE_STATUSES } from '../papers/paper-status.machine.js';
import { toAdminPaymentDTO } from '../payments/payments.service.js';
import { directPublishState } from './direct-publish.rules.js';
import { agreementOf, averageOf, STAGE_STATUSES } from './submission-stages.js';

export interface AdminPaperListQuery {
  page: number;
  pageSize: number;
  status?: PaperStatus;
  journalId?: string;
  stage?: SubmissionStage;
  evaluatorDeclined?: boolean;
  subjectCategory?: string;
  search?: string;
  submittedFrom?: Date;
  submittedTo?: Date;
  reviewPath?: ReviewPath;
  sortBy: 'submittedAt' | 'updatedAt' | 'paperNumber' | 'title' | 'status';
  sortOrder: 'asc' | 'desc';
}

/**
 * What the editor may do with the evaluator slots of a paper in this status (pure, unit tested).
 * It mirrors the backend rules: assigning needs AWAITING_REVIEWER_ASSIGNMENT or REVISION_SUBMITTED, a running round
 * (UNDER_REVIEW) can only be changed, nothing is assignable before screening, and a finished round is read-only.
 */
export function assignmentAccessFor(status: PaperStatus): AssignmentAccess {
  switch (status) {
    case PaperStatus.AWAITING_REVIEWER_ASSIGNMENT:
    case PaperStatus.REVISION_SUBMITTED:
      return 'OPEN';
    case PaperStatus.UNDER_REVIEW:
      return 'CHANGE_ONLY';
    case PaperStatus.SUBMITTED:
    case PaperStatus.ADMIN_SCREENING:
      return 'NEEDS_SCREENING';
    default:
      return 'READ_ONLY';
  }
}

/** The select used by the list: just enough of each assignment to draw the two slots (admin-only data). */
const slotAssignmentSelect = {
  id: true,
  slotNumber: true,
  status: true,
  invitedAt: true,
  respondedAt: true,
  deadlineAt: true,
  cancelledAt: true,
  // only when the review was locked in (for the status tooltip); never its content
  review: { select: { submittedAt: true } },
  evaluator: {
    select: {
      id: true,
      email: true,
      authorProfile: {
        select: {
          salutation: true,
          firstName: true,
          lastName: true,
          affiliation: true,
          department: true,
        },
      },
      evaluatorExpertise: { select: { discipline: true } },
    },
  },
} satisfies Prisma.ReviewAssignmentSelect;

type SlotAssignmentRow = Prisma.ReviewAssignmentGetPayload<{ select: typeof slotAssignmentSelect }>;

/** An accepted review is overdue once its deadline passes; an unanswered invitation is not "overdue". */
export const isAssignmentOverdue = (
  a: { status: AssignmentStatus; deadlineAt: Date },
  now = new Date(),
): boolean =>
  a.deadlineAt < now &&
  (a.status === AssignmentStatus.ACCEPTED || a.status === AssignmentStatus.IN_PROGRESS);

/**
 * Slot 1 and Slot 2 of the round the editor can act on. When the paper is open for assignment and its latest round is
 * finished (a revision is awaiting re-review) the slots are empty: a new round would be opened.
 */
export function buildSlots(
  round: { status: RoundStatus; assignments: SlotAssignmentRow[] } | null,
  access: AssignmentAccess,
): EvaluatorSlotDTO[] {
  const usable = round && !(access === 'OPEN' && !isRoundOpen(round)) ? round : null;
  return ([1, 2] as const).map((slotNumber) => {
    const inSlot = (usable?.assignments ?? [])
      .filter((a) => a.slotNumber === slotNumber)
      .sort((a, b) => b.invitedAt.getTime() - a.invitedAt.getTime());
    const active = inSlot.find((a) => ACTIVE_ASSIGNMENT_STATUSES.includes(a.status));
    const past = inSlot.find(
      (a) => a.status === AssignmentStatus.DECLINED || a.status === AssignmentStatus.CANCELLED,
    );
    const evaluatorOf = (a: SlotAssignmentRow) => ({
      id: a.evaluator.id,
      name: personName(a.evaluator.authorProfile, a.evaluator.email),
      salutation: a.evaluator.authorProfile?.salutation ?? null,
      email: a.evaluator.email,
      affiliation: a.evaluator.authorProfile?.affiliation ?? null,
      department: a.evaluator.authorProfile?.department ?? null,
      discipline: a.evaluator.evaluatorExpertise?.discipline ?? null,
    });
    return {
      slotNumber,
      assignment: active
        ? {
            assignmentId: active.id,
            status: active.status,
            evaluator: evaluatorOf(active),
            invitedAt: active.invitedAt.toISOString(),
            respondedAt: active.respondedAt?.toISOString() ?? null,
            submittedAt: active.review?.submittedAt.toISOString() ?? null,
            deadlineAt: active.deadlineAt.toISOString(),
            isOverdue: isAssignmentOverdue(active),
          }
        : null,
      vacated:
        !active && past
          ? {
              status: past.status as 'DECLINED' | 'CANCELLED',
              evaluatorName: personName(past.evaluator.authorProfile, past.evaluator.email),
              at: (past.cancelledAt ?? past.respondedAt ?? past.invitedAt).toISOString(),
            }
          : null,
    };
  });
}

/** Pure workflow-action calculator (unit tested): what may the editor do right now? */
export function computeAvailableActions(input: {
  status: PaperStatus;
  hasVacantSlot: boolean;
  hasCurrentDecision: boolean;
  hasPublication: boolean;
  /** A publication fee is neither paid nor waived. */
  feeUnpaid?: boolean;
  /** An active (non-replaced) review panel exists for this paper (evaluator continuity). */
  hasPanel: boolean;
  submissionTarget: SubmissionTarget;
}): AdminPaperAction[] {
  const actions: AdminPaperAction[] = [];
  switch (input.status) {
    case PaperStatus.SUBMITTED:
      actions.push('START_SCREENING', 'DESK_SCREEN');
      break;
    case PaperStatus.ADMIN_SCREENING:
      actions.push('DESK_SCREEN');
      break;
    case PaperStatus.AWAITING_REVIEWER_ASSIGNMENT:
      actions.push(input.hasVacantSlot ? 'REPLACE_EVALUATOR' : 'ASSIGN_EVALUATORS');
      break;
    case PaperStatus.UNDER_REVIEW:
      if (input.hasVacantSlot) actions.push('REPLACE_EVALUATOR');
      break;
    case PaperStatus.REVISION_SUBMITTED:
      if (input.hasVacantSlot) {
        actions.push('REPLACE_EVALUATOR');
      } else if (input.hasPanel && input.submissionTarget === SubmissionTarget.JOURNAL) {
        actions.push('CONTINUE_WITH_PANEL');
      } else {
        actions.push('ASSIGN_EVALUATORS');
      }
      actions.push('START_EDITOR_ONLY_ROUND');
      break;
    case PaperStatus.DECISION_PENDING:
      actions.push('RENDER_DECISION');
      break;
    case PaperStatus.REVISION_REQUIRED:
    case PaperStatus.REJECTED:
      if (input.hasCurrentDecision) actions.push('OVERRIDE_DECISION');
      break;
    case PaperStatus.ACCEPTED:
    case PaperStatus.PAID_AWAITING_PUBLICATION:
      if (input.hasCurrentDecision) actions.push('OVERRIDE_DECISION');
      if (!input.hasPublication && !input.feeUnpaid) actions.push('MOVE_TO_PRODUCTION');
      break;
    case PaperStatus.WITHDRAWAL_REQUESTED:
      actions.push('RESOLVE_WITHDRAWAL');
      break;
    default:
      break;
  }
  // Admin end/decline at any stage (design §5) — journal workflow only, one shared source of truth.
  if (
    input.submissionTarget === SubmissionTarget.JOURNAL &&
    ADMIN_END_SOURCE_STATUSES.includes(input.status)
  ) {
    actions.push('END_REVIEW');
  }
  return actions;
}

const submitterSelect = {
  id: true,
  email: true,
  authorProfile: { select: { firstName: true, lastName: true } },
} satisfies Prisma.UserSelect;

export class EditorialQueries {
  public static async listPapers(query: AdminPaperListQuery) {
    // Conference papers get their own admin queue (GET /admin/conferences/:id/papers); this one stays
    // JOURNAL-only so existing editorial numbers never change because of a conference submission (AGENTS.md §3.4).
    const and: Prisma.PaperWhereInput[] = [
      { status: { not: PaperStatus.DRAFT } },
      { submissionTarget: SubmissionTarget.JOURNAL },
    ];
    if (query.status) and.push({ status: query.status });
    if (query.journalId) and.push({ journalId: query.journalId });
    if (query.reviewPath) and.push({ reviewPath: query.reviewPath });
    if (query.stage) and.push({ status: { in: STAGE_STATUSES[query.stage] } });
    if (query.evaluatorDeclined) {
      and.push({ id: { in: await this.papersWithDeclineInCurrentRound() } });
    }
    if (query.subjectCategory) {
      and.push({ subjectCategory: { equals: query.subjectCategory, mode: 'insensitive' } });
    }
    if (query.submittedFrom || query.submittedTo) {
      and.push({ submittedAt: { gte: query.submittedFrom, lte: query.submittedTo } });
    }
    if (query.search) {
      const term = query.search;
      and.push({
        OR: [
          { title: { contains: term, mode: 'insensitive' } },
          { paperCode: { contains: term, mode: 'insensitive' } },
          { submittingUser: { email: { contains: term, mode: 'insensitive' } } },
          {
            authors: {
              some: {
                OR: [
                  { firstName: { contains: term, mode: 'insensitive' } },
                  { lastName: { contains: term, mode: 'insensitive' } },
                  { email: { contains: term, mode: 'insensitive' } },
                ],
              },
            },
          },
        ],
      });
    }
    const where: Prisma.PaperWhereInput = { AND: and };
    const { skip, take } = toSkipTake(query.page, query.pageSize);

    const [papers, totalCount] = await Promise.all([
      prisma.paper.findMany({
        where,
        skip,
        take,
        // the paper number breaks ties, so equal values cannot move between pages
        orderBy: [{ [query.sortBy]: query.sortOrder }, { paperNumber: 'desc' }],
        include: {
          submittingUser: { select: submitterSelect },
          journal: { select: { name: true } },
          subjectCategoryRef: { select: { name: true } },
          reviewRounds: {
            orderBy: { roundNumber: 'desc' },
            take: 1,
            select: {
              id: true,
              roundNumber: true,
              status: true,
              isEditorOnly: true,
              // One batched query for the whole page (not one per row): every assignment of each row's latest round.
              assignments: { select: slotAssignmentSelect },
            },
          },
        },
      }),
      prisma.paper.count({ where }),
    ]);

    const summaries = await this.reviewSummaries(papers);

    const items: AdminPaperListItemDTO[] = papers.map((p) => {
      const round = p.reviewRounds[0] ?? null;
      const access = assignmentAccessFor(p.status);
      // Filtered to JOURNAL above; CHECK "chk_paper_subject_required_for_journal" guarantees subjectCategory
      // (legacy free text) or subjectCategoryId (structured) is set — prefer the structured name when present.
      const subjectCategory = p.subjectCategoryRef?.name ?? p.subjectCategory!;
      return {
        id: p.id,
        paperNumber: p.paperNumber,
        paperCode: p.paperCode,
        title: p.title,
        subjectCategory,
        journalName: p.journal?.name ?? null,
        status: p.status,
        currentVersion: p.currentVersion,
        submittedAt: p.submittedAt?.toISOString() ?? null,
        updatedAt: p.updatedAt.toISOString(),
        submittingUser: {
          id: p.submittingUser.id,
          name: personName(p.submittingUser.authorProfile, p.submittingUser.email),
          email: p.submittingUser.email,
        },
        evaluatorCount:
          round?.assignments.filter((a) => ACTIVE_ASSIGNMENT_STATUSES.includes(a.status)).length ??
          0,
        latestRoundNumber: round?.roundNumber ?? null,
        openedViaContinuity: Boolean(round && round.roundNumber > 1 && !round.isEditorOnly),
        assignmentAccess: access,
        slots: buildSlots(round, access),
        reviewSummary: summaries.get(p.id) ?? null,
        reviewPath: p.reviewPath,
        // open assignments can only be in the latest round: a new round opens only after the one before it ended
        directPublish: directPublishState(
          p.status,
          round?.assignments.filter((a) => WORKLOAD_ASSIGNMENT_STATUSES.includes(a.status))
            .length ?? 0,
        ),
      };
    });

    return { items, meta: buildPageMeta(query.page, query.pageSize, totalCount) };
  }

  /**
   * Recommendations and scores of the papers on this page that wait for a decision, in one extra query. Reviews are not
   * even loaded for any other paper.
   */
  private static async reviewSummaries(
    papers: Array<{
      id: string;
      status: PaperStatus;
      reviewRounds: Array<{ id: string; isEditorOnly: boolean }>;
    }>,
  ): Promise<Map<string, ReviewSummaryDTO>> {
    const waiting = papers.filter(
      (p) => STAGE_STATUSES['review-submitted'].includes(p.status) && p.reviewRounds[0],
    );
    if (waiting.length === 0) return new Map();
    const reviews = await prisma.review.findMany({
      where: { assignment: { reviewRoundId: { in: waiting.map((p) => p.reviewRounds[0].id) } } },
      select: {
        recommendation: true,
        scores: { select: { score: true } },
        assignment: {
          select: {
            reviewRoundId: true,
            slotNumber: true,
            evaluator: {
              select: {
                email: true,
                authorProfile: { select: { firstName: true, lastName: true } },
              },
            },
          },
        },
      },
      orderBy: { assignment: { slotNumber: 'asc' } },
    });
    return new Map(
      waiting.map((p) => {
        const round = p.reviewRounds[0];
        const own = reviews.filter((r) => r.assignment.reviewRoundId === round.id);
        return [
          p.id,
          {
            reviews: own.map((r) => ({
              slotNumber: r.assignment.slotNumber as 1 | 2,
              evaluatorName: personName(
                r.assignment.evaluator.authorProfile,
                r.assignment.evaluator.email,
              ),
              recommendation: r.recommendation,
            })),
            averageScore: averageOf(own.flatMap((r) => r.scores.map((s) => s.score))),
            agreement: agreementOf(own.map((r) => r.recommendation)),
            isEditorOnly: round.isEditorOnly,
          },
        ];
      }),
    );
  }

  /**
   * Papers with at least one DECLINED assignment in their current round: the latest round, unless it is finished and the
   * paper is open for assignment again (the same rule buildSlots follows). "Latest per paper" needs SQL.
   */
  private static async papersWithDeclineInCurrentRound(): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT p."id"
      FROM "Paper" p
      JOIN LATERAL (
        SELECT r."id", r."status" FROM "ReviewRound" r
        WHERE r."paperId" = p."id" ORDER BY r."roundNumber" DESC LIMIT 1
      ) latest ON TRUE
      WHERE EXISTS (
        SELECT 1 FROM "ReviewAssignment" a
        WHERE a."reviewRoundId" = latest."id" AND a."status" = 'DECLINED'
      )
      AND NOT (
        latest."status" = 'COMPLETED'
        AND p."status" IN ('AWAITING_REVIEWER_ASSIGNMENT', 'REVISION_SUBMITTED')
      )`;
    return rows.map((r) => r.id);
  }

  /** The four menu counts from ONE grouped query. */
  public static async stageCounts(): Promise<StageCountsDTO> {
    const groups = await prisma.paper.groupBy({
      by: ['status'],
      where: { status: { not: PaperStatus.DRAFT }, submissionTarget: SubmissionTarget.JOURNAL },
      _count: { _all: true },
    });
    const sum = (statuses?: PaperStatus[]) =>
      groups
        .filter((g) => !statuses || statuses.includes(g.status))
        .reduce((total, g) => total + g._count._all, 0);
    return {
      new: sum(STAGE_STATUSES.new),
      reviewing: sum(STAGE_STATUSES.reviewing),
      reviewSubmitted: sum(STAGE_STATUSES['review-submitted']),
      all: sum(),
    };
  }

  public static toDecisionDTO(
    d: Prisma.EditorialDecisionGetPayload<{
      include: {
        editor: {
          select: { email: true; authorProfile: { select: { firstName: true; lastName: true } } };
        };
        reviewRound: { select: { roundNumber: true } };
      };
    }>,
  ): EditorialDecisionDTO {
    return {
      id: d.id,
      roundNumber: d.reviewRound?.roundNumber ?? null,
      basis: d.basis,
      directReason: d.directReason,
      decisionType: d.decisionType,
      decisionLetter: d.decisionLetter,
      revisionDeadline: d.revisionDeadline?.toISOString() ?? null,
      isCurrent: d.isCurrent,
      isOverride: d.isOverride,
      overrideReason: d.overrideReason,
      previousDecisionId: d.previousDecisionId,
      editorName: personName(d.editor.authorProfile, d.editor.email),
      renderedAt: d.renderedAt.toISOString(),
    };
  }

  public static async getPaperDetail(paperId: string): Promise<AdminPaperDetailDTO> {
    const paper = await prisma.paper.findUnique({
      where: { id: paperId },
      include: {
        submittingUser: { select: submitterSelect },
        subjectCategoryRef: { select: { name: true } },
        authors: { orderBy: { authorOrder: 'asc' } },
        versions: { orderBy: { versionNumber: 'desc' } },
        publication: { select: { id: true } },
        payment: { include: { orders: true } },
        publicationPlan: true,
        conference: { select: { id: true, slug: true, name: true, acronym: true } },
        track: { select: { id: true, name: true } },
        panelMembers: { where: { replacedAt: null }, select: { id: true } },
        reviewRounds: {
          orderBy: { roundNumber: 'asc' },
          include: {
            paperVersion: { select: { versionNumber: true } },
            assignments: {
              orderBy: [{ slotNumber: 'asc' }, { invitedAt: 'asc' }],
              include: {
                evaluator: {
                  select: {
                    id: true,
                    email: true,
                    authorProfile: {
                      select: { firstName: true, lastName: true, affiliation: true },
                    },
                  },
                },
                review: { select: { id: true } },
              },
            },
          },
        },
        decisions: {
          orderBy: { renderedAt: 'asc' },
          include: {
            editor: {
              select: {
                email: true,
                authorProfile: { select: { firstName: true, lastName: true } },
              },
            },
            reviewRound: { select: { roundNumber: true } },
          },
        },
      },
    });
    if (!paper || paper.status === PaperStatus.DRAFT) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }

    const now = new Date();
    const rounds: ReviewRoundDTO[] = paper.reviewRounds.map((round) => ({
      id: round.id,
      roundNumber: round.roundNumber,
      status: round.status,
      isEditorOnly: round.isEditorOnly,
      paperVersionId: round.paperVersionId,
      versionNumber: round.paperVersion.versionNumber,
      targetDeadline: round.targetDeadline.toISOString(),
      startedAt: round.startedAt?.toISOString() ?? null,
      completedAt: round.completedAt?.toISOString() ?? null,
      // Once a panel exists (established during round 1's bootstrap), continueWithPanel/replaceSlot are
      // the only routes that open a further non-editor-only round — a free `assign` is refused outright.
      openedViaContinuity: round.roundNumber > 1 && !round.isEditorOnly,
      assignments: round.assignments.map((a): AdminAssignmentDTO => ({
        id: a.id,
        slotNumber: a.slotNumber,
        status: a.status,
        evaluator: {
          id: a.evaluator.id,
          name: personName(a.evaluator.authorProfile, a.evaluator.email),
          email: a.evaluator.email,
          affiliation: a.evaluator.authorProfile?.affiliation ?? null,
        },
        invitedAt: a.invitedAt.toISOString(),
        respondedAt: a.respondedAt?.toISOString() ?? null,
        deadlineAt: a.deadlineAt.toISOString(),
        declineReason: a.declineReason,
        cancelledAt: a.cancelledAt?.toISOString() ?? null,
        hasSubmittedReview: Boolean(a.review),
        isOverdue: isAssignmentOverdue(a, now),
      })),
    }));

    const latestRound = paper.reviewRounds[paper.reviewRounds.length - 1];
    const latestActiveSlots = new Set(
      (latestRound?.assignments ?? [])
        .filter((a) => ACTIVE_ASSIGNMENT_STATUSES.includes(a.status))
        .map((a) => a.slotNumber),
    );
    const hasVacantSlot =
      Boolean(latestRound) &&
      isRoundOpen(latestRound) &&
      latestRound.assignments.length > 0 &&
      latestActiveSlots.size < 2;

    const decisions = paper.decisions.map((d) => this.toDecisionDTO(d));
    const realRoundCount = paper.reviewRounds.filter(isCountedRealRound).length;
    const hasPanel = paper.panelMembers.length > 0;

    return {
      id: paper.id,
      paperNumber: paper.paperNumber,
      paperCode: paper.paperCode,
      reviewPath: paper.reviewPath,
      articleType: paper.articleType,
      directPublish: directPublishState(
        paper.status,
        paper.reviewRounds
          .flatMap((r) => r.assignments)
          .filter((a) => WORKLOAD_ASSIGNMENT_STATUSES.includes(a.status)).length,
      ),
      title: paper.title,
      abstract: paper.abstract,
      subjectCategory: paper.subjectCategoryRef?.name ?? paper.subjectCategory,
      submissionTarget: paper.submissionTarget,
      conference: paper.conference,
      track: paper.track,
      keywords: paper.keywords,
      status: paper.status,
      currentVersion: paper.currentVersion,
      submittedAt: paper.submittedAt?.toISOString() ?? null,
      createdAt: paper.createdAt.toISOString(),
      updatedAt: paper.updatedAt.toISOString(),
      screeningNotes: paper.screeningNotes,
      revisionDeadline: paper.revisionDeadline?.toISOString() ?? null,
      withdrawalReason: paper.withdrawalReason,
      withdrawalRequestedAt: paper.withdrawalRequestedAt?.toISOString() ?? null,
      submittingUser: {
        id: paper.submittingUser.id,
        name: personName(paper.submittingUser.authorProfile, paper.submittingUser.email),
        email: paper.submittingUser.email,
      },
      authors: paper.authors.map((a) => ({
        id: a.id,
        paperId: a.paperId,
        userId: a.userId,
        authorOrder: a.authorOrder,
        firstName: a.firstName,
        lastName: a.lastName,
        email: a.email,
        affiliation: a.affiliation,
        country: a.country,
        orcid: a.orcid,
        isCorresponding: a.isCorresponding,
      })),
      versions: paper.versions.map((v) => toVersionDTO(v)),
      rounds,
      decisions,
      publicationId: paper.publication?.id ?? null,
      payment: paper.payment && toAdminPaymentDTO(paper.payment),
      publicationPlan: paper.publicationPlan && {
        doi: paper.publicationPlan.doi,
        articleNumber: paper.publicationPlan.articleNumber,
        approvedAt: paper.publicationPlan.approvedAt.toISOString(),
      },
      reviewRoundCap: {
        reached: realRoundCount >= MAX_REAL_REVIEW_ROUNDS,
        realRoundCount,
        max: MAX_REAL_REVIEW_ROUNDS,
      },
      availableActions: computeAvailableActions({
        status: paper.status,
        hasVacantSlot,
        // an editorial-direct acceptance waiting for its fee cannot be overridden
        hasCurrentDecision: paper.decisions.some((d) => d.isCurrent && d.basis === 'PEER_REVIEW'),
        hasPublication: Boolean(paper.publication),
        feeUnpaid: paper.payment?.status === 'REQUESTED',
        hasPanel,
        submissionTarget: paper.submissionTarget,
      }),
    };
  }
}
