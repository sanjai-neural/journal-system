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
  EvaluatorCandidateDTO,
  EvaluatorDirectoryItemDTO,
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
import { CONFLICT_LABELS, ConflictService, type BlockingConflict } from './conflict.service.js';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  ReviewRoundService,
  WORKLOAD_ASSIGNMENT_STATUSES,
  personName,
} from './review-round.service.js';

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
  authorProfile: { select: { firstName: true, lastName: true, affiliation: true } },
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

  /** Directory annotated with conflict-of-interest findings for one specific manuscript. */
  public static async listCandidates(paperId: string): Promise<EvaluatorCandidateDTO[]> {
    const paper = await prisma.paper.findUnique({ where: { id: paperId }, select: { id: true } });
    if (!paper) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }
    const latest = await ReviewRoundService.latestRound(prisma, paperId);
    const openRound = latest && latest.status !== RoundStatus.COMPLETED ? latest.id : null;
    const context = await ConflictService.buildContext(prisma, paperId, openRound);

    const evaluators = await prisma.user.findMany({
      where: { role: UserRole.EVALUATOR, isActive: true },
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
        const warnings: string[] = [...report.warnings];
        if (!item.isAvailable) warnings.push('UNAVAILABLE');
        if (item.activeReviewCount >= item.maxActiveReviews) warnings.push('AT_CAPACITY');
        return {
          ...item,
          conflicts: report.conflicts as string[],
          warnings,
          isEligible: report.conflicts.length === 0,
        };
      })
      .sort((a, b) => Number(b.isEligible) - Number(a.isEligible) || a.name.localeCompare(b.name));
  }

  // ------------------------------------------------------------------------------------------
  // Validation shared by assignment and slot replacement
  // ------------------------------------------------------------------------------------------
  private static async loadAndValidateEvaluators(
    tx: Prisma.TransactionClient,
    paperId: string,
    roundId: string | null,
    evaluatorIds: string[],
    overrideCapacity: boolean,
  ): Promise<EvaluatorRecord[]> {
    const found = await tx.user.findMany({
      where: { id: { in: evaluatorIds } },
      include: evaluatorInclude,
    });
    const byId = new Map(found.map((u) => [u.id, u]));

    const ordered: EvaluatorRecord[] = [];
    for (const id of evaluatorIds) {
      const user = byId.get(id);
      if (!user || user.role !== UserRole.EVALUATOR) {
        throw new AppError(
          'Selected user is not an evaluator.',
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
      ordered.push(user);
    }

    const context = await ConflictService.buildContext(tx, paperId, roundId);
    for (const user of ordered) {
      const report = ConflictService.evaluate(context, {
        id: user.id,
        email: user.email,
        affiliation: user.authorProfile?.affiliation ?? null,
      });
      if (report.conflicts.length > 0) {
        const duplicate = report.conflicts.includes('ALREADY_ASSIGNED_THIS_ROUND');
        const reasons = report.conflicts
          .map((c: BlockingConflict) => CONFLICT_LABELS[c])
          .join('; ');
        throw new AppError(
          `${personName(user.authorProfile, user.email)} cannot be assigned: ${reasons}.`,
          HttpStatus.CONFLICT,
          duplicate && report.conflicts.length === 1
            ? ErrorCode.DUPLICATE_EVALUATOR
            : ErrorCode.EVALUATOR_CONFLICT_OF_INTEREST,
        );
      }
    }

    if (!overrideCapacity) {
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

    return ordered;
  }

  private static async createInvitedAssignment(
    tx: Prisma.TransactionClient,
    params: {
      round: { id: string; roundNumber: number };
      paper: { id: string; paperCode: string; title: string; subjectCategory: string };
      evaluator: EvaluatorRecord;
      slotNumber: number;
      deadline: Date;
      admin: Actor;
      meta: RequestMeta;
    },
  ): Promise<{ assignmentId: string; email: PendingInvitationEmail }> {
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
      message: `You have been invited to review a manuscript in ${params.paper.subjectCategory}: "${params.paper.title}".`,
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
        subjectCategory: params.paper.subjectCategory,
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
    body: { evaluatorIds: string[]; reviewDeadlineDays?: number; overrideCapacity?: boolean },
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
          `Evaluators can only be assigned while the paper awaits reviewer assignment (current status: ${paper.status}).`,
          HttpStatus.CONFLICT,
          ErrorCode.PAPER_STATUS_CONFLICT,
        );
      }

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

      const deadline = addDays(new Date(), days);
      const latestRound = await ReviewRoundService.latestRound(tx, paperId);
      let round = latestRound;
      let createdRound = false;

      if (latestRound && latestRound.status !== RoundStatus.COMPLETED) {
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
              'The current review round already has active assignments. Use slot replacement to change an evaluator.',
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

      const evaluators = await this.loadAndValidateEvaluators(
        tx,
        paperId,
        round.id,
        body.evaluatorIds,
        Boolean(body.overrideCapacity),
      );

      const emails: PendingInvitationEmail[] = [];
      const assignments: AssignmentResultDTO['assignments'] = [];
      for (const [index, evaluator] of evaluators.entries()) {
        const slotNumber = index + 1;
        const created = await this.createInvitedAssignment(tx, {
          round,
          paper,
          evaluator,
          slotNumber,
          deadline,
          admin,
          meta,
        });
        emails.push(created.email);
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
  // Slot replacement (declined / cancelled / vacated slot)
  // ------------------------------------------------------------------------------------------
  public static async replaceSlot(
    paperId: string,
    slotNumber: number,
    admin: Actor,
    body: { evaluatorId: string; reviewDeadlineDays?: number; overrideCapacity?: boolean },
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
          `Evaluators cannot be replaced while the paper is ${paper.status}.`,
          HttpStatus.CONFLICT,
          ErrorCode.PAPER_STATUS_CONFLICT,
        );
      }

      const round = await ReviewRoundService.latestRound(tx, paperId);
      if (!round || round.status === RoundStatus.COMPLETED) {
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

      const [evaluator] = await this.loadAndValidateEvaluators(
        tx,
        paperId,
        round.id,
        [body.evaluatorId],
        Boolean(body.overrideCapacity),
      );

      const deadline = addDays(new Date(), days);
      const created = await this.createInvitedAssignment(tx, {
        round,
        paper,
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
      message: `Replacement evaluator successfully assigned to Slot ${slotNumber}; the prior record is preserved.`,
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
      await PaperStatusService.lock(tx, found.reviewRound.paperId);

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
    });

    try {
      await notificationEmails.assignmentCancelled(outcome.to, outcome.name, {
        paperTitle: outcome.paperTitle,
      });
    } catch (error) {
      console.error('Assignment cancellation email failed:', error);
    }
    return { assignmentStatus: AssignmentStatus.CANCELLED };
  }

  /** Issues a fresh invitation token (invalidating older ones) and re-sends the invitation. */
  public static async resendInvitation(assignmentId: string, admin: Actor, meta: RequestMeta = {}) {
    const email = await prisma.$transaction(async (tx) => {
      const assignment = await tx.reviewAssignment.findUnique({
        where: { id: assignmentId },
        include: {
          reviewRound: {
            select: {
              paper: { select: { id: true, paperCode: true, title: true, subjectCategory: true } },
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
        subjectCategory: assignment.reviewRound.paper.subjectCategory,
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

    await prisma.$transaction(async (tx) => {
      await NotificationService.notify(tx, assignment.evaluatorId, {
        type: NotificationType.ASSIGNMENT_REMINDER,
        title:
          kind === 'INVITATION' ? 'Review invitation awaiting your response' : 'Review due soon',
        message: `Reminder for "${assignment.reviewRound.paper.title}" — due ${assignment.deadlineAt.toISOString().slice(0, 10)}.`,
        actionUrl: `/evaluator/assignments/${assignment.id}`,
      });
      await AuditService.record(tx, {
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
    });

    try {
      await notificationEmails.reviewReminder(
        assignment.evaluator.email,
        personName(assignment.evaluator.authorProfile, assignment.evaluator.email),
        {
          paperTitle: assignment.reviewRound.paper.title,
          deadline: assignment.deadlineAt,
          url,
          kind,
        },
      );
    } catch (error) {
      console.error('Reminder email failed:', error);
    }
    return { kind };
  }
}
