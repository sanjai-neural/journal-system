import { PaperStatus, RoundStatus, SubmissionTarget, type Prisma } from '@prisma/client';
import type {
  ConferenceDecisionDTO,
  ConferenceDecisionStatusDTO,
  RecordConferenceDecisionPayload,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import type { RequestMeta } from '../../utils/request-meta.js';
import { AuditService } from '../audit/audit.service.js';
import { ConflictService } from '../assignments/conflict.service.js';
import { ReviewRoundService, personName } from '../assignments/review-round.service.js';
import { PaperStatusService } from '../papers/paper-status.service.js';
import { conflict, missing, type Actor } from './common.js';

const decidedByInclude = {
  decidedBy: {
    select: { email: true, authorProfile: { select: { firstName: true, lastName: true } } },
  },
} satisfies Prisma.ConferenceDecisionInclude;

type DecisionRow = Prisma.ConferenceDecisionGetPayload<{ include: typeof decidedByInclude }>;

function toDTO(row: DecisionRow): ConferenceDecisionDTO {
  return {
    id: row.id,
    paperId: row.paperId,
    outcome: row.outcome,
    decisionLetter: row.decisionLetter,
    decidedAt: row.decidedAt.toISOString(),
    decidedByName: personName(row.decidedBy.authorProfile, row.decidedBy.email),
    isOverride: row.isOverride,
    previousDecisionId: row.previousDecisionId,
    releasedAt: row.releasedAt?.toISOString() ?? null,
  };
}

/**
 * Recording an editorial decision on a conference paper (C3b, AGENTS.md §3.5): a new, separate table from
 * `EditorialDecision`, never the journal path. Recording changes NOTHING else — no `Paper` write (not even
 * `updatedAt`), no status change, no `PaperStatusHistory`-equivalent row, no notification, no e-mail,
 * nothing visible to the author, reviewers or the public. `releasedAt` stays NULL until batch release
 * (C3c, not built yet) stamps it; nothing in this file ever sets it.
 */
export class ConferenceDecisionsService {
  private static async lockPaperForDecision(
    tx: Prisma.TransactionClient,
    paperId: string,
    admin: Actor,
    action: string,
  ) {
    const paper = await PaperStatusService.lock(tx, paperId);
    if (paper.submissionTarget !== SubmissionTarget.CONFERENCE || !paper.conferenceId) {
      throw missing('Paper not found', ErrorCode.PAPER_NOT_FOUND);
    }
    if (paper.status !== PaperStatus.DECISION_PENDING) {
      throw conflict(
        `A decision can only be recorded while the paper is DECISION_PENDING (current status: ${paper.status}).`,
        ErrorCode.DECISION_NOT_ALLOWED,
      );
    }
    const round = await ReviewRoundService.latestRound(tx, paperId);
    if (!round || round.status !== RoundStatus.COMPLETED) {
      throw conflict(
        'The latest review round has not been completed.',
        ErrorCode.DECISION_NOT_ALLOWED,
      );
    }
    await ConflictService.assertAdminNoConflict(tx, paperId, admin.id, action);
    return { paper, round };
  }

  public static async getCurrent(paperId: string): Promise<ConferenceDecisionDTO | null> {
    const current = await prisma.conferenceDecision.findFirst({
      where: { paperId, isCurrent: true },
      include: decidedByInclude,
    });
    return current ? toDTO(current) : null;
  }

  /**
   * Read-only: the current decision plus whether THIS admin may record/replace/clear right now, and why
   * not if not — so the web UI can disable the action with a reason instead of only discovering it from a
   * failed POST. Mirrors `lockPaperForDecision`'s checks exactly, without taking the row lock a write needs.
   */
  public static async getStatus(
    paperId: string,
    admin: Actor,
  ): Promise<ConferenceDecisionStatusDTO> {
    const paper = await prisma.paper.findUnique({
      where: { id: paperId },
      select: { status: true, submissionTarget: true, conferenceId: true },
    });
    if (!paper || paper.submissionTarget !== SubmissionTarget.CONFERENCE || !paper.conferenceId) {
      throw missing('Paper not found', ErrorCode.PAPER_NOT_FOUND);
    }
    const decision = await this.getCurrent(paperId);

    let blockedReason: string | null = null;
    if (paper.status !== PaperStatus.DECISION_PENDING) {
      blockedReason = `A decision can only be recorded while the paper is DECISION_PENDING (current status: ${paper.status}).`;
    } else {
      try {
        await ConflictService.assertAdminNoConflict(
          prisma,
          paperId,
          admin.id,
          'record a decision on this paper',
        );
      } catch (error) {
        blockedReason =
          error instanceof AppError ? error.message : 'You cannot record a decision on this paper.';
      }
    }
    if (!blockedReason && decision?.releasedAt) {
      blockedReason = 'This decision has already been released and can no longer be changed.';
    }

    return { decision, canRecord: blockedReason === null, blockedReason };
  }

  /** Records a first decision, or replaces the current one (requires `overrideReason`) — never after release. */
  public static async record(
    paperId: string,
    body: RecordConferenceDecisionPayload,
    admin: Actor,
    meta: RequestMeta = {},
  ): Promise<ConferenceDecisionDTO> {
    const outcome = await prisma.$transaction(async (tx) => {
      const { paper, round } = await this.lockPaperForDecision(
        tx,
        paperId,
        admin,
        'record a decision on this paper',
      );

      const current = await tx.conferenceDecision.findFirst({
        where: { paperId, isCurrent: true },
      });
      if (current?.releasedAt) {
        throw conflict(
          'This decision has already been released and can no longer be changed.',
          ErrorCode.DECISION_ALREADY_RELEASED,
        );
      }
      if (current && !body.overrideReason) {
        throw new AppError(
          'Give a reason for changing a decision that was already recorded.',
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
        );
      }

      if (current) {
        await tx.conferenceDecision.update({
          where: { id: current.id },
          data: { isCurrent: false },
        });
      }

      const decision = await tx.conferenceDecision.create({
        data: {
          paperId,
          conferenceId: paper.conferenceId!,
          reviewRoundId: round.id,
          decidedById: admin.id,
          outcome: body.outcome,
          decisionLetter: body.decisionLetter,
          isCurrent: true,
          isOverride: Boolean(current),
          previousDecisionId: current?.id,
          overrideReason: current ? body.overrideReason : null,
        },
        include: decidedByInclude,
      });

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: 'ADMIN',
        action: current ? 'CONFERENCE_DECISION_REPLACED' : 'CONFERENCE_DECISION_RECORDED',
        entityType: 'ConferenceDecision',
        entityId: decision.id,
        details: {
          paperId,
          paperCode: paper.paperCode,
          outcome: body.outcome,
          previousDecisionId: current?.id ?? null,
        },
        ...meta,
      });

      return decision;
    });
    return toDTO(outcome);
  }

  /** Clears the current decision (no replacement) — never after release. */
  public static async clear(paperId: string, admin: Actor, meta: RequestMeta = {}): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await this.lockPaperForDecision(tx, paperId, admin, 'clear the decision on this paper');

      const current = await tx.conferenceDecision.findFirst({
        where: { paperId, isCurrent: true },
      });
      if (!current) {
        throw conflict('There is no current decision to clear.', ErrorCode.NO_CURRENT_DECISION);
      }
      if (current.releasedAt) {
        throw conflict(
          'This decision has already been released and can no longer be changed.',
          ErrorCode.DECISION_ALREADY_RELEASED,
        );
      }

      await tx.conferenceDecision.update({ where: { id: current.id }, data: { isCurrent: false } });

      await AuditService.record(tx, {
        userId: admin.id,
        userRole: 'ADMIN',
        action: 'CONFERENCE_DECISION_CLEARED',
        entityType: 'ConferenceDecision',
        entityId: current.id,
        details: { paperId, outcome: current.outcome },
        ...meta,
      });
    });
  }
}
