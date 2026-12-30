import { PaperStatus } from '@prisma/client';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';

/**
 * Authoritative paper lifecycle (AGENTS.md §5.1). Every service that mutates `Paper.status`
 * must validate the move through this table so that no code path can skip a stage.
 */
export const PAPER_STATUS_TRANSITIONS: Readonly<Record<PaperStatus, readonly PaperStatus[]>> = {
  DRAFT: ['SUBMITTED'],
  SUBMITTED: ['ADMIN_SCREENING', 'WITHDRAWAL_REQUESTED'],
  ADMIN_SCREENING: ['DESK_REJECTED', 'AWAITING_REVIEWER_ASSIGNMENT', 'WITHDRAWAL_REQUESTED'],
  DESK_REJECTED: [],
  AWAITING_REVIEWER_ASSIGNMENT: ['UNDER_REVIEW', 'WITHDRAWAL_REQUESTED'],
  UNDER_REVIEW: ['REVIEWS_COMPLETED', 'WITHDRAWAL_REQUESTED'],
  REVIEWS_COMPLETED: ['DECISION_PENDING', 'WITHDRAWAL_REQUESTED'],
  DECISION_PENDING: ['REVISION_REQUIRED', 'REJECTED', 'ACCEPTED', 'WITHDRAWAL_REQUESTED'],
  REVISION_REQUIRED: ['REVISION_SUBMITTED', 'WITHDRAWAL_REQUESTED'],
  REVISION_SUBMITTED: ['UNDER_REVIEW', 'DECISION_PENDING', 'WITHDRAWAL_REQUESTED'],
  REJECTED: [],
  ACCEPTED: ['PAID_AWAITING_PUBLICATION', 'IN_PRODUCTION', 'WITHDRAWAL_REQUESTED'],
  PAID_AWAITING_PUBLICATION: ['IN_PRODUCTION', 'WITHDRAWAL_REQUESTED'],
  IN_PRODUCTION: ['PUBLISHED'],
  PUBLISHED: [],
  // Leaving WITHDRAWAL_REQUESTED is handled by `canResolveWithdrawal` (approve → WITHDRAWN,
  // reject → restore the status recorded before the request).
  WITHDRAWAL_REQUESTED: ['WITHDRAWN'],
  WITHDRAWN: [],
};

/**
 * Additional moves permitted ONLY through an audited administrative override (Rule 11).
 * An editorial decision may be replaced while the paper has not entered production.
 */
export const OVERRIDE_STATUS_TRANSITIONS: Readonly<Record<string, readonly PaperStatus[]>> = {
  REVISION_REQUIRED: ['ACCEPTED', 'REJECTED'],
  REJECTED: ['REVISION_REQUIRED', 'ACCEPTED'],
  ACCEPTED: ['REVISION_REQUIRED', 'REJECTED'],
  PAID_AWAITING_PUBLICATION: ['REVISION_REQUIRED', 'REJECTED'],
};

/**
 * The editorial direct path (Rule 14 (b), AGENTS.md §5.1). From these statuses, and only through direct publication,
 * a paper may move to ACCEPTED. The second list can hold reviews in progress or finished, so the editor must confirm.
 */
export const DIRECT_PUBLISH_FREE_STATUSES: readonly PaperStatus[] = [
  'SUBMITTED',
  'ADMIN_SCREENING',
  'AWAITING_REVIEWER_ASSIGNMENT',
];
export const DIRECT_PUBLISH_CONFIRM_STATUSES: readonly PaperStatus[] = [
  'UNDER_REVIEW',
  'REVIEWS_COMPLETED',
  'DECISION_PENDING',
  'REVISION_SUBMITTED',
];
export const DIRECT_PUBLISH_SOURCE_STATUSES: readonly PaperStatus[] = [
  ...DIRECT_PUBLISH_FREE_STATUSES,
  ...DIRECT_PUBLISH_CONFIRM_STATUSES,
];

/** States from which an author may request withdrawal. */
export const WITHDRAWABLE_STATUSES: readonly PaperStatus[] = [
  'SUBMITTED',
  'ADMIN_SCREENING',
  'AWAITING_REVIEWER_ASSIGNMENT',
  'UNDER_REVIEW',
  'REVIEWS_COMPLETED',
  'DECISION_PENDING',
  'REVISION_REQUIRED',
  'REVISION_SUBMITTED',
  'ACCEPTED',
  'PAID_AWAITING_PUBLICATION',
];

/** States in which a review round may be actively running. */
export const REVIEWABLE_STATUSES: readonly PaperStatus[] = [
  'AWAITING_REVIEWER_ASSIGNMENT',
  'REVISION_SUBMITTED',
  'UNDER_REVIEW',
];

export const TERMINAL_STATUSES: readonly PaperStatus[] = [
  'DESK_REJECTED',
  'PUBLISHED',
  'WITHDRAWN',
];

/** Admin end/decline at any stage (docs/EVALUATOR_CONTINUITY_DESIGN.md §5): every stage of the
 * continuity loop, never DRAFT/SUBMITTED/ADMIN_SCREENING (those already have DESK_REJECTED) and
 * never a terminal/post-acceptance status. */
export const ADMIN_END_SOURCE_STATUSES: readonly PaperStatus[] = [
  'AWAITING_REVIEWER_ASSIGNMENT',
  'UNDER_REVIEW',
  'REVIEWS_COMPLETED',
  'DECISION_PENDING',
  'REVISION_REQUIRED',
  'REVISION_SUBMITTED',
];

export interface TransitionOptions {
  override?: boolean;
  /** Set only by editorial direct publication. */
  directPublish?: boolean;
  /** Set only by DecisionsService.endReview (design §5). */
  adminEnd?: boolean;
  /** Set only when a test payment stops counting (switching to Live mode). */
  paymentReversed?: boolean;
}

export function canTransition(
  from: PaperStatus,
  to: PaperStatus,
  options: TransitionOptions = {},
): boolean {
  // the direct path adds exactly one kind of move: into ACCEPTED from its listed statuses
  if (options.directPublish) {
    return to === 'ACCEPTED' && DIRECT_PUBLISH_SOURCE_STATUSES.includes(from);
  }
  if (options.paymentReversed) {
    return from === 'PAID_AWAITING_PUBLICATION' && to === 'ACCEPTED';
  }
  if (options.adminEnd) {
    return to === 'REJECTED' && ADMIN_END_SOURCE_STATUSES.includes(from);
  }
  if (PAPER_STATUS_TRANSITIONS[from].includes(to)) return true;
  if (options.override && OVERRIDE_STATUS_TRANSITIONS[from]?.includes(to)) return true;
  return false;
}

export function assertTransition(
  from: PaperStatus,
  to: PaperStatus,
  options: TransitionOptions = {},
): void {
  if (!canTransition(from, to, options)) {
    throw new AppError(
      `Invalid paper status transition: ${from} → ${to}.`,
      HttpStatus.CONFLICT,
      ErrorCode.INVALID_STATUS_TRANSITION,
    );
  }
}

/** Maps an editorial decision verdict to the resulting paper status. */
export function statusForDecision(
  decisionType: 'ACCEPT' | 'MINOR_REVISION' | 'MAJOR_REVISION' | 'REJECT',
): PaperStatus {
  switch (decisionType) {
    case 'ACCEPT':
      return 'ACCEPTED';
    case 'REJECT':
      return 'REJECTED';
    case 'MINOR_REVISION':
    case 'MAJOR_REVISION':
      return 'REVISION_REQUIRED';
  }
}
