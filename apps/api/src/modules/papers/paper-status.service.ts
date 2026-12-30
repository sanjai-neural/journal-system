import { SubmissionTarget, type Paper, type PaperStatus, type Prisma } from '@prisma/client';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { assertTransition } from './paper-status.machine.js';
import {
  assertFeePaid,
  assertFeeSettled,
  cancelFeeOnLeavingAcceptance,
  requestFeeOnAcceptance,
} from '../payments/payment-gate.js';
import { assertPublicationEvidence } from '../publications/publication-evidence.js';
import type { RequestMeta } from '../../utils/request-meta.js';

/**
 * Defence-in-depth layer 2 (docs/CONFERENCE_DESIGN.md §0.B): a CONFERENCE paper's status can never leave this
 * set in this phase, no matter which caller reaches `transition` — withdrawal and desk-rejection keep working,
 * nothing can walk a conference paper further even through a bug that skips an entry-point guard (layer 1,
 * `assertJournalWorkflow`). Layer 3 is the database trigger "trg_guard_conference_paper_status".
 */
const CONFERENCE_ALLOWED_STATUSES: readonly PaperStatus[] = [
  'DRAFT',
  'SUBMITTED',
  'ADMIN_SCREENING',
  'DESK_REJECTED',
  'AWAITING_REVIEWER_ASSIGNMENT',
  // C3a (AGENTS.md §3.5): review assignment and the automatic round-start/round-complete transitions.
  'UNDER_REVIEW',
  'REVIEWS_COMPLETED',
  'DECISION_PENDING',
  // C3b (amendment d): nothing in this layer re-checks the decision itself — that is the DB trigger's job
  // (the layer-3 backstop, "trg_guard_conference_paper_status"); recordDecision never reaches this far
  // regardless (it never calls transition), and no code path currently calls transition to either status
  // for a conference paper at all (release, which will, is C3c).
  'ACCEPTED',
  'REJECTED',
  'WITHDRAWAL_REQUESTED',
  'WITHDRAWN',
];

/** Only an override goes from the first to the second. A withdrawal request keeps the fee until the editors answer it. */
const FEE_STAGES: readonly PaperStatus[] = ['ACCEPTED', 'PAID_AWAITING_PUBLICATION'];
const LEAVES_ACCEPTANCE: readonly PaperStatus[] = ['REVISION_REQUIRED', 'REJECTED'];

export interface TransitionContext {
  userId?: string | null;
  /** 'AUTHOR' | 'EVALUATOR' | 'ADMIN' | 'SYSTEM' */
  role: string;
  reason?: string;
  override?: boolean;
  /** The one move of editorial direct publication into ACCEPTED (see the state machine). */
  directPublish?: boolean;
  /** The one move of DecisionsService.endReview into REJECTED from any continuity-loop stage. */
  adminEnd?: boolean;
  /** The one move back from PAID_AWAITING_PUBLICATION to ACCEPTED (a test payment stops counting). */
  paymentReversed?: boolean;
  /**
   * Restores the status recorded before a withdrawal request (request declined by the editors).
   * Only valid from WITHDRAWAL_REQUESTED and only back to `statusBeforeWithdrawal`.
   */
  restoreFromWithdrawal?: boolean;
  /** Additional Paper columns to update atomically with the status change. */
  data?: Prisma.PaperUpdateInput;
  /** Extra JSON stored with the PAPER_STATUS_CHANGED audit entry. */
  details?: Record<string, unknown>;
  meta?: RequestMeta;
}

/**
 * The single choke-point for changing `Paper.status` after submission.
 * It locks the paper row, validates the move against the lifecycle state machine, applies the
 * update and appends a PAPER_STATUS_CHANGED audit entry, all inside the caller's transaction.
 */
export class PaperStatusService {
  public static async lock(tx: Prisma.TransactionClient, paperId: string): Promise<Paper> {
    await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE id = ${paperId} FOR UPDATE`;
    const paper = await tx.paper.findUnique({ where: { id: paperId } });
    if (!paper) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }
    return paper;
  }

  public static async transition(
    tx: Prisma.TransactionClient,
    paperId: string,
    to: PaperStatus,
    context: TransitionContext,
  ): Promise<Paper> {
    const current = await this.lock(tx, paperId);
    if (
      current.submissionTarget === SubmissionTarget.CONFERENCE &&
      !CONFERENCE_ALLOWED_STATUSES.includes(to)
    ) {
      throw new AppError(
        `Conference papers cannot move past DECISION_PENDING, ACCEPTED or REJECTED in this phase (requested ${to}).`,
        HttpStatus.CONFLICT,
        ErrorCode.CONFERENCE_PAPER_NOT_SUPPORTED_YET,
      );
    }
    if (context.restoreFromWithdrawal) {
      if (current.status !== 'WITHDRAWAL_REQUESTED' || current.statusBeforeWithdrawal !== to) {
        throw new AppError(
          'The paper can only be restored to the status it held before the withdrawal request.',
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATUS_TRANSITION,
        );
      }
    } else {
      assertTransition(current.status, to, {
        override: context.override,
        directPublish: context.directPublish,
        adminEnd: context.adminEnd,
        paymentReversed: context.paymentReversed,
      });
    }
    if (to === 'PAID_AWAITING_PUBLICATION') await assertFeePaid(tx, paperId);
    // Rule 14: nothing enters production or publication without the evidence of its review path
    if (to === 'IN_PRODUCTION' || to === 'PUBLISHED') {
      await assertPublicationEvidence(tx, paperId);
      await assertFeeSettled(tx, paperId);
    }

    const updated = await tx.paper.update({
      where: { id: paperId },
      data: { ...(context.data ?? {}), status: to },
    });

    await AuditService.record(tx, {
      userId: context.userId ?? null,
      userRole: context.role,
      action: 'PAPER_STATUS_CHANGED',
      entityType: 'Paper',
      entityId: paperId,
      details: {
        paperCode: current.paperCode,
        from: current.status,
        to,
        reason: context.reason ?? null,
        override: Boolean(context.override),
        ...(context.details ?? {}),
      } as Prisma.InputJsonValue,
      ...(context.meta ?? {}),
    });

    // a declined withdrawal only returns to an acceptance that already happened, so it never creates a fee
    if (to === 'ACCEPTED' && !context.restoreFromWithdrawal && !context.paymentReversed) {
      const alreadyPaid = await requestFeeOnAcceptance(tx, updated, context);
      if (alreadyPaid) {
        return this.transition(tx, paperId, 'PAID_AWAITING_PUBLICATION', {
          role: 'SYSTEM',
          reason: 'The publication fee was already paid',
        });
      }
    }
    if (
      to === 'WITHDRAWN' ||
      (FEE_STAGES.includes(current.status) && LEAVES_ACCEPTANCE.includes(to))
    ) {
      await cancelFeeOnLeavingAcceptance(tx, updated, context);
    }

    return updated;
  }
}
