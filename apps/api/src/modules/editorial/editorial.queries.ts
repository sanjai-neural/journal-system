import { AssignmentStatus, PaperStatus, RoundStatus, type Prisma } from '@prisma/client';
import type {
  AdminAssignmentDTO,
  AdminPaperAction,
  AdminPaperDetailDTO,
  AdminPaperListItemDTO,
  EditorialDecisionDTO,
  ReviewRoundDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';
import { toVersionDTO } from '../papers/paper-versions.service.js';
import { ACTIVE_ASSIGNMENT_STATUSES, personName } from '../assignments/review-round.service.js';

export interface AdminPaperListQuery {
  page: number;
  pageSize: number;
  status?: PaperStatus;
  subjectCategory?: string;
  search?: string;
  submittedFrom?: Date;
  submittedTo?: Date;
  sortBy: 'submittedAt' | 'updatedAt' | 'paperNumber' | 'title' | 'status';
  sortOrder: 'asc' | 'desc';
}

/** Pure workflow-action calculator (unit tested): what may the editor do right now? */
export function computeAvailableActions(input: {
  status: PaperStatus;
  hasVacantSlot: boolean;
  hasCurrentDecision: boolean;
  hasPublication: boolean;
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
      actions.push(
        input.hasVacantSlot ? 'REPLACE_EVALUATOR' : 'ASSIGN_EVALUATORS',
        'START_EDITOR_ONLY_ROUND',
      );
      break;
    case PaperStatus.DECISION_PENDING:
      actions.push('RENDER_DECISION');
      break;
    case PaperStatus.REVISION_REQUIRED:
    case PaperStatus.REJECTED:
      if (input.hasCurrentDecision) actions.push('OVERRIDE_DECISION');
      break;
    case PaperStatus.ACCEPTED:
      if (input.hasCurrentDecision) actions.push('OVERRIDE_DECISION');
      if (!input.hasPublication) actions.push('MOVE_TO_PRODUCTION');
      break;
    case PaperStatus.WITHDRAWAL_REQUESTED:
      actions.push('RESOLVE_WITHDRAWAL');
      break;
    default:
      break;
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
    const and: Prisma.PaperWhereInput[] = [{ status: { not: PaperStatus.DRAFT } }];
    if (query.status) and.push({ status: query.status });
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
        orderBy: { [query.sortBy]: query.sortOrder },
        include: {
          submittingUser: { select: submitterSelect },
          reviewRounds: {
            orderBy: { roundNumber: 'desc' },
            take: 1,
            select: {
              roundNumber: true,
              assignments: {
                where: { status: { in: ACTIVE_ASSIGNMENT_STATUSES } },
                select: { id: true },
              },
            },
          },
        },
      }),
      prisma.paper.count({ where }),
    ]);

    const items: AdminPaperListItemDTO[] = papers.map((p) => ({
      id: p.id,
      paperNumber: p.paperNumber,
      paperCode: p.paperCode,
      title: p.title,
      subjectCategory: p.subjectCategory,
      status: p.status,
      currentVersion: p.currentVersion,
      submittedAt: p.submittedAt?.toISOString() ?? null,
      updatedAt: p.updatedAt.toISOString(),
      submittingUser: {
        id: p.submittingUser.id,
        name: personName(p.submittingUser.authorProfile, p.submittingUser.email),
        email: p.submittingUser.email,
      },
      evaluatorCount: p.reviewRounds[0]?.assignments.length ?? 0,
      latestRoundNumber: p.reviewRounds[0]?.roundNumber ?? null,
    }));

    return { items, meta: buildPageMeta(query.page, query.pageSize, totalCount) };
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
      roundNumber: d.reviewRound.roundNumber,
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
        authors: { orderBy: { authorOrder: 'asc' } },
        versions: { orderBy: { versionNumber: 'desc' } },
        publication: { select: { id: true } },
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
        isOverdue:
          a.deadlineAt < now &&
          (a.status === AssignmentStatus.ACCEPTED || a.status === AssignmentStatus.IN_PROGRESS),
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
      latestRound.status !== RoundStatus.COMPLETED &&
      latestRound.assignments.length > 0 &&
      latestActiveSlots.size < 2;

    const decisions = paper.decisions.map((d) => this.toDecisionDTO(d));

    return {
      id: paper.id,
      paperNumber: paper.paperNumber,
      paperCode: paper.paperCode,
      title: paper.title,
      abstract: paper.abstract,
      subjectCategory: paper.subjectCategory,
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
      availableActions: computeAvailableActions({
        status: paper.status,
        hasVacantSlot,
        hasCurrentDecision: decisions.some((d) => d.isCurrent),
        hasPublication: Boolean(paper.publication),
      }),
    };
  }
}
