import {
  AssignmentStatus,
  NotificationType,
  PaperStatus,
  RoundStatus,
  UserRole,
  type Prisma,
} from '@prisma/client';
import type {
  AssignmentResultDTO,
  AssignSlotPayload,
  ContinuityRoundResultDTO,
  EvaluatorCandidateDTO,
  EvaluatorDirectoryItemDTO,
  ReviewPanelDTO,
  SlotAssignmentResultDTO,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { addDays } from '../../utils/dates.js';
import { buildPageMeta, toSkipTake } from '../../utils/pagination.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { ReviewQualityService, type QualitySummary } from './review-quality.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { TokenRepository } from '../auth/token.repository.js';
import { notificationEmails } from '../../services/email/notification-emails.js';
import {
  CONFLICT_LABELS,
  ConflictService,
  OVERRIDABLE_CONFLICTS,
  type BlockingConflict,
} from './conflict.service.js';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  ReviewRoundService,
  isRoundOpen,
  isCountedRealRound,
  MAX_REAL_REVIEW_ROUNDS,
  WORKLOAD_ASSIGNMENT_STATUSES,
  personName,
  categoryLabelFor,
} from './review-round.service.js';
import { assertJournalWorkflow } from '../papers/conference-guard.js';

interface Actor {
  id: string;
}

interface PendingInvitationEmail {
  assignmentId: string;
  to: string;
  name: string;
  rawToken: string;
  paperTitle: string;
  subjectCategory: string;
  deadline: Date;
}

const evaluatorInclude = {
  authorProfile: {
    select: {
      firstName: true,
      lastName: true,
      affiliation: true,
      department: true,
      salutation: true,
    },
  },
  evaluatorExpertise: true,
} satisfies Prisma.UserInclude;

type EvaluatorRecord = Prisma.UserGetPayload<{ include: typeof evaluatorInclude }>;

const invitationUrl = (rawToken: string): string =>
  `${env.FRONTEND_URL}/evaluator/invitations/${rawToken}`;

export class AssignmentsService {
  // ------------------------------------------------------------------------------------------
  // Evaluator directory
  // ------------------------------------------------------------------------------------------
  private static async workloadByEvaluator(
    evaluatorIds: string[],
  ): Promise<Map<string, { active: number; completed: number }>> {
    const result = new Map<string, { active: number; completed: number }>();
    if (evaluatorIds.length === 0) return result;
    const rows = await prisma.reviewAssignment.groupBy({
      by: ['evaluatorId', 'status'],
      where: { evaluatorId: { in: evaluatorIds } },
      _count: { _all: true },
    });
    for (const row of rows) {
      const entry = result.get(row.evaluatorId) ?? { active: 0, completed: 0 };
      if (WORKLOAD_ASSIGNMENT_STATUSES.includes(row.status)) entry.active += row._count._all;
      if (row.status === AssignmentStatus.SUBMITTED) entry.completed += row._count._all;
      result.set(row.evaluatorId, entry);
    }
    return result;
  }

  private static toDirectoryItem(
    user: EvaluatorRecord,
    load: { active: number; completed: number } | undefined,
    quality: QualitySummary | undefined,
  ): EvaluatorDirectoryItemDTO {
    return {
      userId: user.id,
      name: personName(user.authorProfile, user.email),
      email: user.email,
      affiliation: user.authorProfile?.affiliation ?? null,
      discipline: user.evaluatorExpertise?.discipline ?? 'Unspecified',
      specializations: user.evaluatorExpertise?.specializations ?? [],
      activeReviewCount: load?.active ?? 0,
      maxActiveReviews: user.evaluatorExpertise?.maxActiveReviews ?? 3,
      completedReviewCount: load?.completed ?? 0,
      isAvailable: user.evaluatorExpertise?.isAvailable ?? true,
      isActive: user.isActive,
      hasPhoto: Boolean(user.evaluatorExpertise?.photoFileKey),
      qualityAverage: quality?.average ?? null,
      qualityRatingCount: quality?.count ?? 0,
    };
  }

  public static async listEvaluators(query: {
    page: number;
    pageSize: number;
    discipline?: string;
    keyword?: string;
    availableOnly?: boolean;
  }) {
    const evaluators = await prisma.user.findMany({
      where: { role: UserRole.EVALUATOR, isActive: true },
      include: evaluatorInclude,
      orderBy: { createdAt: 'asc' },
      take: 1000,
    });
    const load = await this.workloadByEvaluator(evaluators.map((e) => e.id));
    const quality = await ReviewQualityService.summaries(evaluators.map((e) => e.id));

    const discipline = query.discipline?.toLowerCase();
    const keyword = query.keyword?.toLowerCase();

    const items = evaluators
      .map((e) => this.toDirectoryItem(e, load.get(e.id), quality.get(e.id)))
      .filter((item) => {
        if (discipline && !item.discipline.toLowerCase().includes(discipline)) return false;
        if (keyword) {
          const haystack = [
            item.name,
            item.email,
            item.discipline,
            item.affiliation ?? '',
            ...item.specializations,
          ]
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(keyword)) return false;
        }
        if (
          query.availableOnly &&
          !(item.isAvailable && item.activeReviewCount < item.maxActiveReviews)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const { skip, take } = toSkipTake(query.page, query.pageSize);
    return {
      items: items.slice(skip, skip + take),
      meta: buildPageMeta(query.page, query.pageSize, items.length),
    };
  }

  /** Directory annotated with conflict-of-interest findings for one specific manuscript. For a conference
   * paper the pool is restricted to that conference's accepted Program Committee members (AGENTS.md §3.5). */
  public static async listCandidates(paperId: string): Promise<EvaluatorCandidateDTO[]> {
    const paper = await prisma.paper.findUnique({
      where: { id: paperId },
      select: { id: true, submissionTarget: true, conferenceId: true },
    });
    if (!paper) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }
    const latest = await ReviewRoundService.latestRound(prisma, paperId);
    const openRound = latest && isRoundOpen(latest) ? latest.id : null;
    const context = await ConflictService.buildContext(prisma, paperId, openRound);

    const evaluatorIdFilter =
      paper.submissionTarget === 'CONFERENCE'
        ? {
            id: {
              in: (
                await prisma.conferenceCommitteeMember.findMany({
                  where: {
                    conferenceId: paper.conferenceId!,
                    status: 'ACCEPTED',
                    cancelledAt: null,
                  },
                  select: { evaluatorId: true },
                })
              ).map((m) => m.evaluatorId),
            },
          }
        : {};
    const evaluators = await prisma.user.findMany({
      where: { role: UserRole.EVALUATOR, isActive: true, ...evaluatorIdFilter },
      include: evaluatorInclude,
      orderBy: { createdAt: 'asc' },
      take: 1000,
    });
    const load = await this.workloadByEvaluator(evaluators.map((e) => e.id));
    const quality = await ReviewQualityService.summaries(evaluators.map((e) => e.id));

    return evaluators
      .map((e) => {
        const item = this.toDirectoryItem(e, load.get(e.id), quality.get(e.id));
        const report = ConflictService.evaluate(context, {
          id: e.id,
          email: e.email,
          affiliation: e.authorProfile?.affiliation ?? null,
        });
        const warnings: string[] = [];
        if (!item.isAvailable) warnings.push('UNAVAILABLE');
        if (item.activeReviewCount >= item.maxActiveReviews) warnings.push('AT_CAPACITY');
        return {
          ...item,
          conflicts: report.conflicts as string[],
          warnings,
          isEligible: report.conflicts.length === 0,
          canOverride:
            report.conflicts.length > 0 &&
            report.conflicts.every((c) => OVERRIDABLE_CONFLICTS.includes(c)),
        };
      })
      .sort((a, b) => Number(b.isEligible) - Number(a.isEligible) || a.name.localeCompare(b.name));
  }

  // ------------------------------------------------------------------------------------------
  // Validation shared by assignment and slot replacement
  // ------------------------------------------------------------------------------------------
  /**
   * Shared by every way of putting an evaluator on a manuscript. Absolute rules: an active, available EVALUATOR; no
   * declared conflict, not an author, no shared institutional domain, not currently assigned in the round (which keeps
   * one evaluator out of both slots) and not having declined in it. A removed (CANCELLED) record blocks nothing. Overridable with a written reason: same affiliation as an author; capacity.
   */
  private static async loadAndValidateEvaluators(
    tx: Prisma.TransactionClient,
    paperId: string,
    roundId: string | null,
    evaluatorIds: string[],
    overrides: { capacity: boolean; affiliationReason?: string },
    conferenceId: string | null = null,
  ): Promise<{ evaluators: EvaluatorRecord[]; affiliationOverridden: Set<string> }> {
    const found = await tx.user.findMany({
      where: { id: { in: evaluatorIds } },
      include: evaluatorInclude,
    });
    const byId = new Map(found.map((u) => [u.id, u]));

    const acceptedCommittee = conferenceId
      ? new Set(
          (
            await tx.conferenceCommitteeMember.findMany({
              where: {
                conferenceId,
                evaluatorId: { in: evaluatorIds },
                status: 'ACCEPTED',
                cancelledAt: null,
              },
              select: { evaluatorId: true },
            })
          ).map((m) => m.evaluatorId),
        )
      : null;

    const ordered: EvaluatorRecord[] = [];
    for (const id of evaluatorIds) {
      const user = byId.get(id);
      if (!user || user.role !== UserRole.EVALUATOR) {
        throw new AppError(
          'Selected user is not a reviewer.',
          HttpStatus.NOT_FOUND,
          ErrorCode.EVALUATOR_NOT_FOUND,
        );
      }
      if (!user.isActive || user.evaluatorExpertise?.isAvailable === false) {
        throw new AppError(
          `${personName(user.authorProfile, user.email)} is not currently available for review assignments.`,
          HttpStatus.CONFLICT,
          ErrorCode.EVALUATOR_UNAVAILABLE,
        );
      }
      if (acceptedCommittee && !acceptedCommittee.has(id)) {
        throw new AppError(
          `${personName(user.authorProfile, user.email)} has not accepted this conference's Program Committee invitation.`,
          HttpStatus.CONFLICT,
          ErrorCode.NOT_PROGRAM_COMMITTEE_MEMBER,
        );
      }
      ordered.push(user);
    }

    const affiliationOverridden = new Set<string>();
    const context = await ConflictService.buildContext(tx, paperId, roundId);
    for (const user of ordered) {
      const report = ConflictService.evaluate(context, {
        id: user.id,
        email: user.email,
        affiliation: user.authorProfile?.affiliation ?? null,
      });
      const absolute = report.conflicts.filter((c) => !OVERRIDABLE_CONFLICTS.includes(c));
      if (absolute.length > 0) {
        const reasons = report.conflicts
          .map((c: BlockingConflict) => CONFLICT_LABELS[c])
          .join('; ');
        throw new AppError(
          `${personName(user.authorProfile, user.email)} cannot be assigned: ${reasons}.`,
          HttpStatus.CONFLICT,
          absolute.every((c) => c === 'ALREADY_ASSIGNED_THIS_ROUND' || c === 'DECLINED_THIS_ROUND')
            ? ErrorCode.DUPLICATE_EVALUATOR
            : ErrorCode.EVALUATOR_CONFLICT_OF_INTEREST,
        );
      }
      if (report.conflicts.includes('SAME_AFFILIATION')) {
        if (!overrides.affiliationReason) {
          throw new AppError(
            `${personName(user.authorProfile, user.email)} has the same affiliation as an author. An editor can override this with a written reason of at least 20 characters.`,
            HttpStatus.CONFLICT,
            ErrorCode.AFFILIATION_OVERRIDE_REQUIRED,
          );
        }
        affiliationOverridden.add(user.id);
      }
    }

    if (!overrides.capacity) {
      const workloads = await tx.reviewAssignment.groupBy({
        by: ['evaluatorId'],
        where: { evaluatorId: { in: evaluatorIds }, status: { in: WORKLOAD_ASSIGNMENT_STATUSES } },
        _count: { _all: true },
      });
      const active = new Map(workloads.map((w) => [w.evaluatorId, w._count._all]));
      for (const user of ordered) {
        const max = user.evaluatorExpertise?.maxActiveReviews ?? 3;
        if ((active.get(user.id) ?? 0) >= max) {
          throw new AppError(
            `${personName(user.authorProfile, user.email)} already has ${max} active reviews (their configured maximum). Use the capacity override to assign anyway.`,
            HttpStatus.CONFLICT,
            ErrorCode.EVALUATOR_AT_CAPACITY,
          );
        }
      }
    }

    return { evaluators: ordered, affiliationOverridden };
  }

  /** Audit trail of a knowingly overridden same-affiliation conflict, with the editor's reason. */
  private static async auditAffiliationOverride(
    tx: Prisma.TransactionClient,
    params: {
      admin: Actor;
      paper: { id: string; paperCode: string };
      evaluatorId: string;
      assignmentId: string;
      reason: string;
      meta: RequestMeta;
    },
  ): Promise<void> {
    await AuditService.record(tx, {
      userId: params.admin.id,
      userRole: UserRole.ADMIN,
      action: 'REVIEW_AFFILIATION_OVERRIDE',
      entityType: 'ReviewAssignment',
      entityId: params.assignmentId,
      details: {
        paperId: params.paper.id,
        paperCode: params.paper.paperCode,
        evaluatorId: params.evaluatorId,
        reason: params.reason,
      },
      ...params.meta,
    });
  }

  /** The newest version, which must have a blinded file that passed the anonymity check (Rule 8). */
  private static async latestReviewableVersion(
    tx: Prisma.TransactionClient,
    paperId: string,
  ): Promise<{ id: string; versionNumber: number }> {
    const latestVersion = await tx.paperVersion.findFirst({
      where: { paperId },
      orderBy: { versionNumber: 'desc' },
    });
    if (!latestVersion || !latestVersion.blindedFileKey) {
      throw new AppError(
        'The manuscript has no blinded file, so it cannot be sent to double-blind review.',
        HttpStatus.CONFLICT,
        ErrorCode.PAPER_STATUS_CONFLICT,
      );
    }
    if (!latestVersion.blindedScrubVerifiedAt) {
      throw new AppError(
        'The blinded file has not passed the anonymity check, so it cannot be sent to double-blind review. Ask the author to upload it again.',
        HttpStatus.CONFLICT,
        ErrorCode.BLINDED_FILE_NOT_ANONYMISABLE,
      );
    }
    return latestVersion;
  }

  /**
   * Open-or-reuse the round an invitation goes into: reuse an abandoned PENDING round bound to the same
   * manuscript version if nothing has acted on it yet, otherwise open a fresh one. Shared by
   * `assignEvaluators` and `continueWithPanel` (design §3.3 step 5) so the logic exists exactly once.
   */
  private static async openOrReuseRound(
    tx: Prisma.TransactionClient,
    paperId: string,
    latestVersion: { id: string; versionNumber: number },
    deadline: Date,
  ) {
    const latestRound = await ReviewRoundService.latestRound(tx, paperId);
    let round = latestRound;
    let createdRound = false;

    if (latestRound && isRoundOpen(latestRound)) {
      const active = await tx.reviewAssignment.count({
        where: { reviewRoundId: latestRound.id, status: { in: ACTIVE_ASSIGNMENT_STATUSES } },
      });
      const reusable =
        latestRound.status === RoundStatus.PENDING &&
        active === 0 &&
        latestRound.paperVersionId === latestVersion.id;
      if (!reusable) {
        if (active > 0) {
          throw new AppError(
            'The current review round already has active assignments. Use slot replacement to change a reviewer.',
            HttpStatus.CONFLICT,
            ErrorCode.SLOT_OCCUPIED,
          );
        }
        round = null; // abandoned PENDING round bound to an older version → open a fresh round
      }
    } else {
      round = null;
    }

    if (!round) {
      round = await tx.reviewRound.create({
        data: {
          paperId,
          paperVersionId: latestVersion.id,
          roundNumber: (latestRound?.roundNumber ?? 0) + 1,
          status: RoundStatus.PENDING,
          targetDeadline: deadline,
        },
      });
      createdRound = true;
    } else {
      round = await tx.reviewRound.update({
        where: { id: round.id },
        data: { targetDeadline: deadline },
      });
    }
    return { round, createdRound };
  }

  /**
   * For a conference paper (AGENTS.md §3.5): the conference and track, the IN_REVIEW + review-deadline
   * precondition, and the chair-conflict check — all three things assignment needs that a journal paper
   * never does. Null for a journal paper, so callers branch on one value instead of three separate checks.
   */
  private static async conferenceContext(
    tx: Prisma.TransactionClient,
    paper: {
      id: string;
      submissionTarget: string;
      conferenceId: string | null;
      trackId: string | null;
    },
    admin: Actor,
  ): Promise<{ conference: { reviewDeadline: Date | null }; track: { name: string } } | null> {
    if (paper.submissionTarget !== 'CONFERENCE') return null;
    const [conference, track] = await Promise.all([
      tx.conference.findUniqueOrThrow({ where: { id: paper.conferenceId! } }),
      tx.conferenceTrack.findUniqueOrThrow({ where: { id: paper.trackId! } }),
    ]);
    if (conference.status !== 'IN_REVIEW') {
      throw new AppError(
        `Reviewers can only be assigned once review has started (conference status: ${conference.status}).`,
        HttpStatus.CONFLICT,
        ErrorCode.CONFERENCE_REVIEW_NOT_STARTED,
      );
    }
    if (!conference.reviewDeadline || conference.reviewDeadline.getTime() <= Date.now()) {
      throw new AppError(
        'The conference review deadline has passed. Extend it before assigning reviewers.',
        HttpStatus.CONFLICT,
        ErrorCode.CONFERENCE_REVIEW_DEADLINE_PASSED,
      );
    }
    await ConflictService.assertAdminNoConflict(
      tx,
      paper.id,
      admin.id,
      'assign reviewers to this paper',
    );
    return { conference, track };
  }

  private static async createInvitedAssignment(
    tx: Prisma.TransactionClient,
    params: {
      round: { id: string; roundNumber: number };
      paper: { id: string; paperCode: string; title: string; subjectCategory: string | null };
      /** The paper's track, for a conference paper (subjectCategory is NULL there); null for a journal paper. */
      track: { name: string } | null;
      evaluator: EvaluatorRecord;
      slotNumber: number;
      deadline: Date;
      admin: Actor;
      meta: RequestMeta;
    },
  ): Promise<{ assignmentId: string; email: PendingInvitationEmail }> {
    const categoryLabel = categoryLabelFor(params.paper, params.track);
    const assignment = await tx.reviewAssignment.create({
      data: {
        reviewRoundId: params.round.id,
        evaluatorId: params.evaluator.id,
        slotNumber: params.slotNumber,
        status: AssignmentStatus.INVITED,
        deadlineAt: params.deadline,
      },
    });

    const { rawToken, tokenHash } = TokenRepository.generateSecureToken();
    await tx.invitationToken.create({
      data: {
        email: params.evaluator.email,
        tokenHash,
        purpose: 'REVIEW_INVITATION',
        assignmentId: assignment.id,
        expiresAt: addDays(new Date(), env.REVIEW_INVITATION_TTL_DAYS),
      },
    });

    await AuditService.record(tx, {
      userId: params.admin.id,
      userRole: UserRole.ADMIN,
      action: 'REVIEW_ASSIGNMENT_CREATED',
      entityType: 'ReviewAssignment',
      entityId: assignment.id,
      details: {
        paperId: params.paper.id,
        paperCode: params.paper.paperCode,
        roundNumber: params.round.roundNumber,
        slotNumber: params.slotNumber,
        evaluatorId: params.evaluator.id,
        deadlineAt: params.deadline.toISOString(),
      },
      ...params.meta,
    });

    // Blinded in-app notification: title/subject only, never author information.
    await NotificationService.notify(tx, params.evaluator.id, {
      type: NotificationType.REVIEW_INVITATION,
      title: 'New review invitation',
      message: `You have been invited to review a manuscript in ${categoryLabel}: "${params.paper.title}".`,
      actionUrl: `/evaluator/assignments/${assignment.id}`,
    });

    return {
      assignmentId: assignment.id,
      email: {
        assignmentId: assignment.id,
        to: params.evaluator.email,
        name: personName(params.evaluator.authorProfile, params.evaluator.email),
        rawToken,
        paperTitle: params.paper.title,
        subjectCategory: categoryLabel,
        deadline: params.deadline,
      },
    };
  }

  /** Sends invitation e-mails AFTER commit; failures are audited and never fail the request. */
  private static async dispatchInvitationEmails(
    emails: PendingInvitationEmail[],
    admin: Actor,
    meta: RequestMeta,
  ): Promise<void> {
    await Promise.all(
      emails.map(async (mail) => {
        try {
          const sent = await notificationEmails.reviewInvitation(mail.to, mail.name, {
            paperTitle: mail.paperTitle,
            subjectCategory: mail.subjectCategory,
            reviewDeadline: mail.deadline,
            responseUrl: invitationUrl(mail.rawToken),
            invitationExpiryDays: env.REVIEW_INVITATION_TTL_DAYS,
          });
          if (sent.success) return;
          await AuditService.record(prisma, {
            userId: admin.id,
            userRole: UserRole.ADMIN,
            action: 'REVIEW_INVITATION_DELIVERY_FAILED',
            entityType: 'ReviewAssignment',
            entityId: mail.assignmentId,
            details: { reason: sent.error ?? 'Email transport rejected message' },
            ...meta,
          });
        } catch (error) {
          console.error('Review invitation email failed unexpectedly:', error);
        }
      }),
    );
  }

  // ------------------------------------------------------------------------------------------
  // Initial slot allocation
  // ------------------------------------------------------------------------------------------
  public static async assignEvaluators(
    paperId: string,
    admin: Actor,
    body: {
      evaluatorIds: string[];
      reviewDeadlineDays?: number;
      overrideCapacity?: boolean;
      overrideAffiliation?: boolean;
      affiliationOverrideReason?: string;
    },
    meta: RequestMeta = {},
  ): Promise<AssignmentResultDTO> {
    const days = body.reviewDeadlineDays ?? env.DEFAULT_REVIEW_DEADLINE_DAYS;

    const outcome = await prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      const assignable: PaperStatus[] = [
        PaperStatus.AWAITING_REVIEWER_ASSIGNMENT,
        PaperStatus.REVISION_SUBMITTED,
      ];
      if (!assignable.includes(paper.status)) {
        throw new AppError(
          `Reviewers can only be assigned while the paper awaits reviewer assignment (current status: ${paper.status}).`,
          HttpStatus.CONFLICT,
          ErrorCode.PAPER_STATUS_CONFLICT,
        );
      }
      // Evaluator continuity (design §3.3): once a panel exists, free evaluator choice is refused — the
      // admin must use `continueWithPanel` or `replaceSlot` instead.
      const hasPanel = await tx.reviewPanelMember.findFirst({
        where: { paperId, replacedAt: null },
        select: { id: true },
      });
      if (hasPanel) {
        throw new AppError(
          'This paper already has a review panel. Use "Continue with the same panel" or replace a slot instead of assigning reviewers freely.',
          HttpStatus.CONFLICT,
          ErrorCode.CONTINUITY_PANEL_EXISTS,
        );
      }
      const conferenceCtx = await this.conferenceContext(tx, paper, admin);

      const latestVersion = await this.latestReviewableVersion(tx, paperId);

      const deadline = conferenceCtx
        ? conferenceCtx.conference.reviewDeadline!
        : addDays(new Date(), days);
      const { round, createdRound } = await this.openOrReuseRound(
        tx,
        paperId,
        latestVersion,
        deadline,
      );

      const { evaluators, affiliationOverridden } = await this.loadAndValidateEvaluators(
        tx,
        paperId,
        round.id,
        body.evaluatorIds,
        {
          capacity: Boolean(body.overrideCapacity),
          affiliationReason: body.overrideAffiliation ? body.affiliationOverrideReason : undefined,
        },
        conferenceCtx ? paper.conferenceId : null,
      );

      const emails: PendingInvitationEmail[] = [];
      const assignments: AssignmentResultDTO['assignments'] = [];
      for (const [index, evaluator] of evaluators.entries()) {
        const slotNumber = index + 1;
        const created = await this.createInvitedAssignment(tx, {
          round,
          paper,
          track: conferenceCtx?.track ?? null,
          evaluator,
          slotNumber,
          deadline,
          admin,
          meta,
        });
        emails.push(created.email);
        if (affiliationOverridden.has(evaluator.id) && body.affiliationOverrideReason) {
          await this.auditAffiliationOverride(tx, {
            admin,
            paper,
            evaluatorId: evaluator.id,
            assignmentId: created.assignmentId,
            reason: body.affiliationOverrideReason,
            meta,
          });
        }
        assignments.push({
          assignmentId: created.assignmentId,
          slotNumber,
          evaluatorId: evaluator.id,
          status: AssignmentStatus.INVITED,
        });
      }

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: createdRound ? 'REVIEW_ROUND_CREATED' : 'REVIEW_ROUND_REUSED',
        entityType: 'ReviewRound',
        entityId: round.id,
        details: {
          paperId,
          paperCode: paper.paperCode,
          roundNumber: round.roundNumber,
          paperVersionId: latestVersion.id,
          versionNumber: latestVersion.versionNumber,
          evaluatorIds: body.evaluatorIds,
          reviewDeadlineDays: days,
          overrideCapacity: Boolean(body.overrideCapacity),
          affiliationOverride: affiliationOverridden.size > 0,
        },
        ...meta,
      });

      return { roundNumber: round.roundNumber, assignments, emails };
    });

    await this.dispatchInvitationEmails(outcome.emails, admin, meta);

    return {
      reviewRoundNumber: outcome.roundNumber,
      assignments: outcome.assignments,
      message: 'Review invitations dispatched to Slot 1 and Slot 2.',
    };
  }

  // ------------------------------------------------------------------------------------------
  // Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §3.3): re-invite the paper's existing
  // panel for a new revision round, instead of letting the admin pick evaluators freely.
  // ------------------------------------------------------------------------------------------
  public static async continueWithPanel(
    paperId: string,
    admin: Actor,
    body: { reviewDeadlineDays?: number },
    meta: RequestMeta = {},
  ): Promise<ContinuityRoundResultDTO> {
    const days = body.reviewDeadlineDays ?? env.DEFAULT_REVIEW_DEADLINE_DAYS;

    const outcome = await prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      assertJournalWorkflow(paper);
      if (paper.status !== PaperStatus.REVISION_SUBMITTED) {
        throw new AppError(
          `The same panel can only be continued from a revision submission (current status: ${paper.status}).`,
          HttpStatus.CONFLICT,
          ErrorCode.PAPER_STATUS_CONFLICT,
        );
      }

      const panel = await tx.reviewPanelMember.findMany({
        where: { paperId, replacedAt: null },
        orderBy: { slotNumber: 'asc' },
      });
      if (panel.length === 0) {
        throw new AppError(
          'This paper has no review panel to continue with. Assign reviewers instead.',
          HttpStatus.CONFLICT,
          ErrorCode.CONTINUITY_PANEL_NOT_FOUND,
        );
      }

      const rounds = await tx.reviewRound.findMany({
        where: { paperId },
        select: { status: true, isEditorOnly: true },
      });
      const realRoundCount = rounds.filter(isCountedRealRound).length;
      if (realRoundCount >= MAX_REAL_REVIEW_ROUNDS) {
        throw new AppError(
          `This paper has already had ${realRoundCount} real review rounds; only an editorial decision (ACCEPT/REJECT) is possible now.`,
          HttpStatus.CONFLICT,
          ErrorCode.REVIEW_ROUND_CAP_REACHED,
        );
      }

      const latestVersion = await this.latestReviewableVersion(tx, paperId);
      const deadline = addDays(new Date(), days);
      const { round, createdRound } = await this.openOrReuseRound(
        tx,
        paperId,
        latestVersion,
        deadline,
      );

      const emails: PendingInvitationEmail[] = [];
      const assignments: ContinuityRoundResultDTO['assignments'] = [];
      const vacantSlots: ContinuityRoundResultDTO['vacantSlots'] = [];

      for (const member of panel) {
        try {
          const { evaluators } = await this.loadAndValidateEvaluators(
            tx,
            paperId,
            round.id,
            [member.evaluatorId],
            { capacity: false },
          );
          const created = await this.createInvitedAssignment(tx, {
            round,
            paper,
            track: null,
            evaluator: evaluators[0],
            slotNumber: member.slotNumber,
            deadline,
            admin,
            meta,
          });
          emails.push(created.email);
          assignments.push({
            assignmentId: created.assignmentId,
            slotNumber: member.slotNumber,
            evaluatorId: member.evaluatorId,
            status: AssignmentStatus.INVITED,
          });
        } catch (error) {
          const reason =
            error instanceof AppError ? error.message : 'Reviewer is no longer eligible.';
          vacantSlots.push({
            slotNumber: member.slotNumber,
            evaluatorId: member.evaluatorId,
            reason,
          });
          await AuditService.record(tx, {
            userId: admin.id,
            userRole: UserRole.ADMIN,
            action: 'REVIEW_PANEL_SLOT_VACANT_ON_CONTINUATION',
            entityType: 'ReviewRound',
            entityId: round.id,
            details: {
              paperId,
              slotNumber: member.slotNumber,
              evaluatorId: member.evaluatorId,
              reason,
            },
            ...meta,
          });
        }
      }

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: createdRound ? 'REVIEW_ROUND_CREATED' : 'REVIEW_ROUND_REUSED',
        entityType: 'ReviewRound',
        entityId: round.id,
        details: {
          paperId,
          paperCode: paper.paperCode,
          roundNumber: round.roundNumber,
          paperVersionId: latestVersion.id,
          versionNumber: latestVersion.versionNumber,
          continuityPanel: true,
          vacantSlotCount: vacantSlots.length,
        },
        ...meta,
      });

      return { roundNumber: round.roundNumber, assignments, vacantSlots, emails };
    });

    await this.dispatchInvitationEmails(outcome.emails, admin, meta);

    return {
      reviewRoundNumber: outcome.roundNumber,
      assignments: outcome.assignments,
      vacantSlots: outcome.vacantSlots,
      message:
        outcome.vacantSlots.length > 0
          ? `Re-invited the panel; ${outcome.vacantSlots.length} slot(s) are vacant and need a replacement.`
          : 'Re-invited the same panel for this round.',
    };
  }

  /** Admin-only read of a journal paper's current review panel (design §3.1, §9.1). */
  public static async getReviewPanel(paperId: string): Promise<ReviewPanelDTO> {
    const paper = await prisma.paper.findUnique({
      where: { id: paperId },
      select: { submissionTarget: true, status: true },
    });
    if (!paper || paper.status === PaperStatus.DRAFT) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }
    assertJournalWorkflow(paper);

    const members = await prisma.reviewPanelMember.findMany({
      where: { paperId, replacedAt: null },
      orderBy: { slotNumber: 'asc' },
      include: {
        evaluator: {
          include: { authorProfile: { select: { firstName: true, lastName: true } } },
        },
        establishedInRound: { select: { roundNumber: true } },
      },
    });
    return {
      members: members.map((m) => ({
        slotNumber: m.slotNumber,
        evaluatorId: m.evaluatorId,
        evaluatorName: personName(m.evaluator.authorProfile, m.evaluator.email),
        assignedAt: m.assignedAt.toISOString(),
        establishedInRound: m.establishedInRound.roundNumber,
      })),
    };
  }

  // ------------------------------------------------------------------------------------------
  // Slot replacement (declined / cancelled / vacated slot)
  // ------------------------------------------------------------------------------------------
  public static async replaceSlot(
    paperId: string,
    slotNumber: number,
    admin: Actor,
    body: {
      evaluatorId: string;
      reviewDeadlineDays?: number;
      overrideCapacity?: boolean;
      overrideAffiliation?: boolean;
      affiliationOverrideReason?: string;
    },
    meta: RequestMeta = {},
  ) {
    const days = body.reviewDeadlineDays ?? env.DEFAULT_REVIEW_DEADLINE_DAYS;

    const outcome = await prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      const allowed: PaperStatus[] = [
        PaperStatus.AWAITING_REVIEWER_ASSIGNMENT,
        PaperStatus.REVISION_SUBMITTED,
        PaperStatus.UNDER_REVIEW,
      ];
      if (!allowed.includes(paper.status)) {
        throw new AppError(
          `Reviewers cannot be replaced while the paper is ${paper.status}.`,
          HttpStatus.CONFLICT,
          ErrorCode.PAPER_STATUS_CONFLICT,
        );
      }
      const conferenceCtx = await this.conferenceContext(tx, paper, admin);

      const round = await ReviewRoundService.latestRound(tx, paperId);
      if (!round || !isRoundOpen(round)) {
        throw new AppError(
          'There is no open review round whose slots can be replaced.',
          HttpStatus.CONFLICT,
          ErrorCode.REVIEW_ROUND_NOT_FOUND,
        );
      }

      const occupant = await tx.reviewAssignment.findFirst({
        where: { reviewRoundId: round.id, slotNumber, status: { in: ACTIVE_ASSIGNMENT_STATUSES } },
        select: { id: true, status: true },
      });
      if (occupant) {
        throw new AppError(
          `Slot ${slotNumber} still has an active assignment (${occupant.status}). Cancel it before assigning a replacement.`,
          HttpStatus.CONFLICT,
          ErrorCode.SLOT_OCCUPIED,
        );
      }

      const {
        evaluators: [evaluator],
        affiliationOverridden,
      } = await this.loadAndValidateEvaluators(
        tx,
        paperId,
        round.id,
        [body.evaluatorId],
        {
          capacity: Boolean(body.overrideCapacity),
          affiliationReason: body.overrideAffiliation ? body.affiliationOverrideReason : undefined,
        },
        conferenceCtx ? paper.conferenceId : null,
      );

      const deadline = conferenceCtx
        ? conferenceCtx.conference.reviewDeadline!
        : addDays(new Date(), days);
      const created = await this.createInvitedAssignment(tx, {
        round,
        paper,
        track: conferenceCtx?.track ?? null,
        evaluator,
        slotNumber,
        deadline,
        admin,
        meta,
      });

      if (deadline > round.targetDeadline) {
        await tx.reviewRound.update({
          where: { id: round.id },
          data: { targetDeadline: deadline },
        });
      }

      if (affiliationOverridden.has(evaluator.id) && body.affiliationOverrideReason) {
        await this.auditAffiliationOverride(tx, {
          admin,
          paper,
          evaluatorId: evaluator.id,
          assignmentId: created.assignmentId,
          reason: body.affiliationOverrideReason,
          meta,
        });
      }

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'REVIEW_SLOT_REPLACED',
        entityType: 'ReviewRound',
        entityId: round.id,
        details: {
          paperId,
          paperCode: paper.paperCode,
          slotNumber,
          newEvaluatorId: evaluator.id,
          newAssignmentId: created.assignmentId,
        },
        ...meta,
      });

      return {
        assignmentId: created.assignmentId,
        email: created.email,
        evaluatorId: evaluator.id,
      };
    });

    await this.dispatchInvitationEmails([outcome.email], admin, meta);

    return {
      assignmentId: outcome.assignmentId,
      slotNumber,
      evaluatorId: outcome.evaluatorId,
      status: AssignmentStatus.INVITED,
      message: `Replacement reviewer successfully assigned to Slot ${slotNumber}; the prior record is preserved.`,
    };
  }

  // ------------------------------------------------------------------------------------------
  // Cancellation, resend, reminders
  // ------------------------------------------------------------------------------------------
  public static async cancelAssignment(
    assignmentId: string,
    admin: Actor,
    reason: string,
    meta: RequestMeta = {},
  ) {
    const outcome = await prisma.$transaction(async (tx) => {
      const found = await tx.reviewAssignment.findUnique({
        where: { id: assignmentId },
        select: { reviewRound: { select: { paperId: true } } },
      });
      if (!found) {
        throw new AppError(
          'Assignment not found',
          HttpStatus.NOT_FOUND,
          ErrorCode.ASSIGNMENT_NOT_FOUND,
        );
      }
      await PaperStatusService.lock(tx, found.reviewRound.paperId);
      return this.cancelInTransaction(tx, assignmentId, admin, reason, meta);
    });

    await this.sendCancellationEmail(outcome);
    return { assignmentStatus: AssignmentStatus.CANCELLED };
  }

  /**
   * Cancels one open assignment inside the caller's transaction (the paper row must already be locked): status,
   * invitation token, audit entry and in-app notice. The record itself is kept. Returns what the e-mail needs.
   */
  public static async cancelInTransaction(
    tx: Prisma.TransactionClient,
    assignmentId: string,
    admin: Actor,
    reason: string,
    meta: RequestMeta,
  ): Promise<{ to: string; name: string; paperTitle: string }> {
    const found = await tx.reviewAssignment.findUnique({
      where: { id: assignmentId },
      include: {
        reviewRound: {
          select: {
            id: true,
            paperId: true,
            roundNumber: true,
            paper: { select: { paperCode: true, title: true } },
          },
        },
        evaluator: {
          include: { authorProfile: { select: { firstName: true, lastName: true } } },
        },
      },
    });
    if (!found) {
      throw new AppError(
        'Assignment not found',
        HttpStatus.NOT_FOUND,
        ErrorCode.ASSIGNMENT_NOT_FOUND,
      );
    }

    const fresh = await tx.reviewAssignment.findUniqueOrThrow({ where: { id: assignmentId } });
    const cancellable: AssignmentStatus[] = [
      AssignmentStatus.INVITED,
      AssignmentStatus.ACCEPTED,
      AssignmentStatus.IN_PROGRESS,
    ];
    if (!cancellable.includes(fresh.status)) {
      throw new AppError(
        `An assignment in status ${fresh.status} cannot be cancelled.`,
        HttpStatus.CONFLICT,
        ErrorCode.ASSIGNMENT_STATUS_CONFLICT,
      );
    }

    await tx.reviewAssignment.update({
      where: { id: assignmentId },
      data: { status: AssignmentStatus.CANCELLED, cancelledAt: new Date() },
    });
    await tx.invitationToken.updateMany({
      where: { assignmentId, usedAt: null },
      data: { usedAt: new Date() },
    });

    await AuditService.record(tx, {
      userId: admin.id,
      userRole: UserRole.ADMIN,
      action: 'REVIEW_ASSIGNMENT_CANCELLED',
      entityType: 'ReviewAssignment',
      entityId: assignmentId,
      details: {
        paperId: found.reviewRound.paperId,
        paperCode: found.reviewRound.paper.paperCode,
        slotNumber: found.slotNumber,
        previousStatus: fresh.status,
        reason,
      },
      ...meta,
    });

    await NotificationService.notify(tx, found.evaluatorId, {
      type: NotificationType.ASSIGNMENT_UPDATE,
      title: 'Review assignment withdrawn',
      message: `The editorial office withdrew your assignment for "${found.reviewRound.paper.title}".`,
      actionUrl: '/evaluator/assignments',
    });

    return {
      to: found.evaluator.email,
      name: personName(found.evaluator.authorProfile, found.evaluator.email),
      paperTitle: found.reviewRound.paper.title,
    };
  }

  public static async sendCancellationEmail(outcome: {
    to: string;
    name: string;
    paperTitle: string;
  }): Promise<void> {
    try {
      await notificationEmails.assignmentCancelled(outcome.to, outcome.name, {
        paperTitle: outcome.paperTitle,
      });
    } catch (error) {
      console.error('Assignment cancellation email failed:', error);
    }
  }

  // ------------------------------------------------------------------------------------------
  // One slot at a time: assign, change or clear in a single transaction (the editor's table view)
  // ------------------------------------------------------------------------------------------
  /**
   * Fills, changes or clears ONE slot. Everything happens in one transaction under the paper lock, through the same
   * rules as the two-evaluator flow (conflicts, availability, capacity, invitation, notification, audit):
   *   - empty slot → invite (opening the PENDING round if none is open);
   *   - INVITED → cancel and invite the new evaluator;
   *   - ACCEPTED / IN_PROGRESS → the same, but a reason of 20+ characters is required;
   *   - SUBMITTED → refused: a submitted review is never replaced or removed.
   * `expectedAssignmentId` is what the editor saw; if the slot changed since, nothing is done (409 ASSIGNMENT_STALE).
   */
  public static async assignSlot(
    paperId: string,
    slotNumber: number,
    admin: Actor,
    body: AssignSlotPayload,
    meta: RequestMeta = {},
  ): Promise<SlotAssignmentResultDTO> {
    const days = body.reviewDeadlineDays ?? env.DEFAULT_REVIEW_DEADLINE_DAYS;
    const stale = () =>
      new AppError(
        'This slot was changed by someone else. Reload the list and try again.',
        HttpStatus.CONFLICT,
        ErrorCode.ASSIGNMENT_STALE,
      );

    const outcome = await prisma.$transaction(async (tx) => {
      const paper = await PaperStatusService.lock(tx, paperId);
      const allowed: PaperStatus[] = [
        PaperStatus.AWAITING_REVIEWER_ASSIGNMENT,
        PaperStatus.REVISION_SUBMITTED,
        PaperStatus.UNDER_REVIEW,
      ];
      if (!allowed.includes(paper.status)) {
        throw new AppError(
          `Reviewers cannot be assigned or changed while the paper is ${paper.status}.`,
          HttpStatus.CONFLICT,
          ErrorCode.PAPER_STATUS_CONFLICT,
        );
      }
      const conferenceCtx = await this.conferenceContext(tx, paper, admin);

      // The round the editor is acting on: an open one, if any.
      const latestRound = await ReviewRoundService.latestRound(tx, paperId);
      let round = latestRound && isRoundOpen(latestRound) ? latestRound : null;
      if (paper.status === PaperStatus.UNDER_REVIEW && !round) {
        throw new AppError(
          'There is no open review round whose slots can be changed.',
          HttpStatus.CONFLICT,
          ErrorCode.REVIEW_ROUND_NOT_FOUND,
        );
      }

      const occupant = round
        ? await tx.reviewAssignment.findFirst({
            where: {
              reviewRoundId: round.id,
              slotNumber,
              status: { in: ACTIVE_ASSIGNMENT_STATUSES },
            },
            select: { id: true, status: true, evaluatorId: true },
          })
        : null;
      if ((occupant?.id ?? null) !== body.expectedAssignmentId) throw stale();
      if (!occupant && body.evaluatorId === null) throw stale(); // nothing to clear

      if (occupant) {
        if (occupant.status === AssignmentStatus.SUBMITTED) {
          throw new AppError(
            'This reviewer has already submitted their review; a submitted review is never replaced or removed.',
            HttpStatus.CONFLICT,
            ErrorCode.ASSIGNMENT_STATUS_CONFLICT,
          );
        }
        const committed = occupant.status !== AssignmentStatus.INVITED;
        if (committed && (body.reason?.trim().length ?? 0) < 20) {
          throw new AppError(
            'A reason of at least 20 characters is required to change or remove a reviewer who has already accepted or started the review.',
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
          );
        }
      }

      // Inviting anyone requires a verified blinded copy of the newest version (Rule 8). A PENDING round bound to an
      // older version that holds nobody is abandoned (a fresh round is opened), exactly as in the two-evaluator flow.
      let reviewable: { id: string; versionNumber: number } | null = null;
      if (body.evaluatorId !== null) {
        reviewable = await this.latestReviewableVersion(tx, paperId);
        if (
          round &&
          round.status === RoundStatus.PENDING &&
          round.paperVersionId !== reviewable.id
        ) {
          const active = await tx.reviewAssignment.count({
            where: { reviewRoundId: round.id, status: { in: ACTIVE_ASSIGNMENT_STATUSES } },
          });
          if (active > 0) {
            throw new AppError(
              'The current review round belongs to an older version and still has assignments.',
              HttpStatus.CONFLICT,
              ErrorCode.SLOT_OCCUPIED,
            );
          }
          round = null;
        }
      }

      // Validate the incoming evaluator BEFORE touching the current one, so a refusal leaves everything as it was.
      let incoming: Awaited<
        ReturnType<typeof AssignmentsService.loadAndValidateEvaluators>
      > | null = null;
      if (body.evaluatorId !== null) {
        incoming = await this.loadAndValidateEvaluators(
          tx,
          paperId,
          round?.id ?? null,
          [body.evaluatorId],
          {
            capacity: Boolean(body.overrideCapacity),
            affiliationReason: body.overrideAffiliation
              ? body.affiliationOverrideReason
              : undefined,
          },
          conferenceCtx ? paper.conferenceId : null,
        );
      }

      const deadline = conferenceCtx
        ? conferenceCtx.conference.reviewDeadline!
        : addDays(new Date(), days);
      let createdRound = false;
      if (reviewable && !round) {
        round = await tx.reviewRound.create({
          data: {
            paperId,
            paperVersionId: reviewable.id,
            roundNumber: (latestRound?.roundNumber ?? 0) + 1,
            status: RoundStatus.PENDING,
            targetDeadline: deadline,
          },
        });
        createdRound = true;
      }
      if (!round) throw stale();

      let cancelledEmail: { to: string; name: string; paperTitle: string } | null = null;
      if (occupant) {
        cancelledEmail = await this.cancelInTransaction(
          tx,
          occupant.id,
          admin,
          body.reason?.trim() ||
            'Replaced by the editorial office before the invitation was answered.',
          meta,
        );
      }

      let created: Awaited<ReturnType<typeof AssignmentsService.createInvitedAssignment>> | null =
        null;
      if (incoming) {
        const evaluator = incoming.evaluators[0];
        created = await this.createInvitedAssignment(tx, {
          round,
          paper,
          track: conferenceCtx?.track ?? null,
          evaluator,
          slotNumber,
          deadline,
          admin,
          meta,
        });
        if (!createdRound && deadline > round.targetDeadline) {
          await tx.reviewRound.update({
            where: { id: round.id },
            data: { targetDeadline: deadline },
          });
        }
        if (incoming.affiliationOverridden.has(evaluator.id) && body.affiliationOverrideReason) {
          await this.auditAffiliationOverride(tx, {
            admin,
            paper,
            evaluatorId: evaluator.id,
            assignmentId: created.assignmentId,
            reason: body.affiliationOverrideReason,
            meta,
          });
        }
      }

      if (createdRound) {
        await AuditService.record(tx, {
          userId: admin.id,
          userRole: UserRole.ADMIN,
          action: 'REVIEW_ROUND_CREATED',
          entityType: 'ReviewRound',
          entityId: round.id,
          details: {
            paperId,
            paperCode: paper.paperCode,
            roundNumber: round.roundNumber,
            paperVersionId: round.paperVersionId,
            reviewDeadlineDays: days,
          },
          ...meta,
        });
      }

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: created ? 'REVIEW_SLOT_ASSIGNED' : 'REVIEW_SLOT_CLEARED',
        entityType: 'ReviewRound',
        entityId: round.id,
        details: {
          paperId,
          paperCode: paper.paperCode,
          slotNumber,
          newEvaluatorId: incoming?.evaluators[0].id ?? null,
          newAssignmentId: created?.assignmentId ?? null,
          replacedAssignmentId: occupant?.id ?? null,
          replacedStatus: occupant?.status ?? null,
          reason: body.reason?.trim() ?? null,
          overrideCapacity: Boolean(body.overrideCapacity),
          affiliationOverride: (incoming?.affiliationOverridden.size ?? 0) > 0,
        },
        ...meta,
      });

      return {
        roundNumber: round.roundNumber,
        created,
        evaluatorId: incoming?.evaluators[0].id ?? null,
        replacedAssignmentId: occupant?.id ?? null,
        cancelledEmail,
      };
    });

    if (outcome.cancelledEmail) await this.sendCancellationEmail(outcome.cancelledEmail);
    if (outcome.created) await this.dispatchInvitationEmails([outcome.created.email], admin, meta);

    return {
      slotNumber,
      reviewRoundNumber: outcome.roundNumber,
      assignmentId: outcome.created?.assignmentId ?? null,
      evaluatorId: outcome.evaluatorId,
      status: outcome.created ? AssignmentStatus.INVITED : null,
      replacedAssignmentId: outcome.replacedAssignmentId,
      message: outcome.created
        ? `Invitation sent for Slot ${slotNumber}.`
        : `Slot ${slotNumber} is now empty; the earlier record is kept.`,
    };
  }

  /** Issues a fresh invitation token (invalidating older ones) and re-sends the invitation. */
  public static async resendInvitation(assignmentId: string, admin: Actor, meta: RequestMeta = {}) {
    const email = await prisma.$transaction(async (tx) => {
      const assignment = await tx.reviewAssignment.findUnique({
        where: { id: assignmentId },
        include: {
          reviewRound: {
            select: {
              paper: {
                select: {
                  id: true,
                  paperCode: true,
                  title: true,
                  subjectCategory: true,
                  track: { select: { name: true } },
                },
              },
            },
          },
          evaluator: {
            include: { authorProfile: { select: { firstName: true, lastName: true } } },
          },
        },
      });
      if (!assignment) {
        throw new AppError(
          'Assignment not found',
          HttpStatus.NOT_FOUND,
          ErrorCode.ASSIGNMENT_NOT_FOUND,
        );
      }
      if (assignment.status !== AssignmentStatus.INVITED) {
        throw new AppError(
          'Only assignments that are still awaiting a response can be re-invited.',
          HttpStatus.CONFLICT,
          ErrorCode.ASSIGNMENT_STATUS_CONFLICT,
        );
      }

      await tx.invitationToken.updateMany({
        where: { assignmentId, usedAt: null },
        data: { usedAt: new Date() },
      });
      const { rawToken, tokenHash } = TokenRepository.generateSecureToken();
      await tx.invitationToken.create({
        data: {
          email: assignment.evaluator.email,
          tokenHash,
          purpose: 'REVIEW_INVITATION',
          assignmentId,
          expiresAt: addDays(new Date(), env.REVIEW_INVITATION_TTL_DAYS),
        },
      });

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: UserRole.ADMIN,
        action: 'REVIEW_INVITATION_RESENT',
        entityType: 'ReviewAssignment',
        entityId: assignmentId,
        details: { paperCode: assignment.reviewRound.paper.paperCode },
        ...meta,
      });

      const mail: PendingInvitationEmail = {
        assignmentId,
        to: assignment.evaluator.email,
        name: personName(assignment.evaluator.authorProfile, assignment.evaluator.email),
        rawToken,
        paperTitle: assignment.reviewRound.paper.title,
        subjectCategory: categoryLabelFor(
          assignment.reviewRound.paper,
          assignment.reviewRound.paper.track,
        ),
        deadline: assignment.deadlineAt,
      };
      return mail;
    });

    await this.dispatchInvitationEmails([email], admin, meta);
    return { message: 'Invitation re-sent with a fresh secure link.' };
  }

  /**
   * Sends a deadline / pending-response reminder (in-app + e-mail). Used by the admin "remind"
   * action and by the scheduled reminder sweep.
   */
  public static async remindAssignment(
    assignmentId: string,
    actor: { id: string | null; role: 'ADMIN' | 'SYSTEM' },
    meta: RequestMeta = {},
  ) {
    const assignment = await prisma.reviewAssignment.findUnique({
      where: { id: assignmentId },
      include: {
        reviewRound: { select: { paper: { select: { paperCode: true, title: true } } } },
        evaluator: { include: { authorProfile: { select: { firstName: true, lastName: true } } } },
      },
    });
    if (!assignment) {
      throw new AppError(
        'Assignment not found',
        HttpStatus.NOT_FOUND,
        ErrorCode.ASSIGNMENT_NOT_FOUND,
      );
    }
    if (!WORKLOAD_ASSIGNMENT_STATUSES.includes(assignment.status)) {
      throw new AppError(
        `No reminder can be sent for an assignment in status ${assignment.status}.`,
        HttpStatus.CONFLICT,
        ErrorCode.ASSIGNMENT_STATUS_CONFLICT,
      );
    }

    const kind = assignment.status === AssignmentStatus.INVITED ? 'INVITATION' : 'REVIEW';
    const url = `${env.FRONTEND_URL}/evaluator/assignments/${assignment.id}`;

    // Atomic claim (unique index `idx_reminder_log_claim`): if the scheduled sweep and this call (or two
    // overlapping sweeps) race for the same assignment+kind, only one wins — claim and notify commit
    // together, so a failed notify rolls back the claim too and the next run can retry it. The loser sees
    // alreadySent and does nothing — never a duplicate reminder.
    const claimed = await prisma.$transaction(async (tx) => {
      const won = await AuditService.claim(tx, {
        userId: actor.id,
        userRole: actor.role,
        action: 'REVIEW_REMINDER_SENT',
        entityType: 'ReviewAssignment',
        entityId: assignment.id,
        details: {
          kind,
          paperCode: assignment.reviewRound.paper.paperCode,
          automated: actor.role === 'SYSTEM',
        },
        ...meta,
      });
      if (!won) return false;
      await NotificationService.notify(tx, assignment.evaluatorId, {
        type: NotificationType.ASSIGNMENT_REMINDER,
        title:
          kind === 'INVITATION' ? 'Review invitation awaiting your response' : 'Review due soon',
        message: `Reminder for "${assignment.reviewRound.paper.title}" — due ${assignment.deadlineAt.toISOString().slice(0, 10)}.`,
        actionUrl: `/evaluator/assignments/${assignment.id}`,
      });
      return true;
    });
    if (!claimed) return { kind, alreadySent: true };

    // The e-mail send is never retried: once the claim above commits, a failed send is only logged, the
    // same at-most-once tradeoff the release-e-mail outbox already uses (docs/DATABASE_DESIGN.md §4.22).
    // `reviewReminder` never throws on a provider failure (email.service.ts always resolves success:false
    // instead), so the failure is only visible by checking the result, not by catching.
    try {
      const sent = await notificationEmails.reviewReminder(
        assignment.evaluator.email,
        personName(assignment.evaluator.authorProfile, assignment.evaluator.email),
        {
          paperTitle: assignment.reviewRound.paper.title,
          deadline: assignment.deadlineAt,
          url,
          kind,
        },
      );
      if (!sent.success) console.error('Reminder email failed:', sent.error);
    } catch (error) {
      console.error('Reminder email failed:', error);
    }
    return { kind, alreadySent: false };
  }
}
