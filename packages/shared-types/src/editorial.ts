import {
  ArticleType,
  AssignmentStatus,
  DecisionBasis,
  ReviewPath,
  EditorialDecisionType,
  PaperStatus,
  ReviewRecommendation,
  RoundStatus,
  SubmissionTarget,
} from './enums.js';
import type { PaperAuthorDTO, PaperVersionDTO } from './papers.js';
import type { AdminPaymentDTO, PublicationPlanDTO } from './payments.js';
import type { ReviewScoreDTO } from './reviews.js';

/**
 * The workflow stages of the admin Submissions area (`stage` of GET /admin/papers). Every status except DRAFT belongs to
 * exactly one stage. The API keeps its own copy of this map; a test holds the two together.
 */
export const SUBMISSION_STAGE_STATUSES = {
  new: ['SUBMITTED', 'ADMIN_SCREENING', 'AWAITING_REVIEWER_ASSIGNMENT', 'REVISION_SUBMITTED'],
  reviewing: ['UNDER_REVIEW'],
  'review-submitted': ['REVIEWS_COMPLETED', 'DECISION_PENDING'],
  decided: ['ACCEPTED', 'PAID_AWAITING_PUBLICATION'],
  revision: ['REVISION_REQUIRED'],
  production: ['IN_PRODUCTION'],
  published: ['PUBLISHED'],
  rejected: ['DESK_REJECTED', 'REJECTED'],
  withdrawn: ['WITHDRAWAL_REQUESTED', 'WITHDRAWN'],
} as const satisfies Record<string, readonly PaperStatus[]>;
export type SubmissionStage = keyof typeof SUBMISSION_STAGE_STATUSES;

/** Live totals behind the four menu items of the Submissions area (GET /admin/papers/stage-counts). */
export interface StageCountsDTO {
  new: number;
  reviewing: number;
  reviewSubmitted: number;
  /** Every submission that is not a draft. */
  all: number;
}

export type ReviewAgreement = 'BOTH_ACCEPT' | 'MIXED' | 'BOTH_REJECT';

/**
 * What the reviews of a finished round add up to. ADMIN-ONLY (identities, recommendations and scores): it exists only
 * in the admin list, for papers waiting for an editorial decision.
 */
export interface ReviewSummaryDTO {
  reviews: Array<{
    slotNumber: 1 | 2;
    evaluatorName: string;
    recommendation: ReviewRecommendation;
  }>;
  /** Mean of every criterion score of those reviews (1–5, one decimal), or null when there are none. */
  averageScore: number | null;
  /** Null unless both reviews are in. MIXED is anything other than two ACCEPTs or two REJECTs. */
  agreement: ReviewAgreement | null;
  /** The editor chose to decide on a revision without external re-review. */
  isEditorOnly: boolean;
}

export interface AdminPaperListItemDTO {
  id: string;
  paperNumber: number;
  paperCode: string;
  title: string;
  subjectCategory: string;
  /** Multi-journal support (AGENTS.md §3.6): null only for legacy rows backfilled before chunk 1. */
  journalName: string | null;
  status: PaperStatus;
  currentVersion: number;
  submittedAt: string | null;
  updatedAt: string;
  submittingUser: { id: string; name: string; email: string };
  /** Active (non-declined, non-cancelled) assignments in the latest round. */
  evaluatorCount: number;
  latestRoundNumber: number | null;
  /** True when the latest round was opened by "Continue with the same panel" (evaluator continuity). */
  openedViaContinuity: boolean;
  /** What the editor may do with the evaluator slots right now (derived from the paper status). */
  assignmentAccess: AssignmentAccess;
  /** Slot 1 and Slot 2 of the round the editor can act on (empty when a new round would be opened). Admin-only. */
  slots: EvaluatorSlotDTO[];
  /** Only for REVIEWS_COMPLETED and DECISION_PENDING; null otherwise. Admin-only. */
  reviewSummary: ReviewSummaryDTO | null;
  reviewPath: ReviewPath;
  directPublish: DirectPublishStateDTO;
}

/** Whether "Publish directly (editorial)" applies to a paper right now. The server checks everything again. */
export interface DirectPublishStateDTO {
  available: boolean;
  /** Assignments (invited, accepted or in progress) that publishing directly would cancel. */
  openAssignments: number;
  /** The request must carry `confirmCancelOpenReviews: true`. */
  needsCancelConfirmation: boolean;
}

export const DIRECT_REASON_MIN = 25;
export const DIRECT_REASON_MAX = 2000;

export interface DirectPublishPayload {
  reason: string;
  /** The paper's `updatedAt` as the editor saw it. */
  expectedUpdatedAt: string;
  confirmCancelOpenReviews?: boolean;
  articleType?: ArticleType;
}

export interface DirectPublishResultDTO {
  paperId: string;
  paperStatus: PaperStatus;
  reviewPath: ReviewPath;
  /** Null when the paper stays ACCEPTED because its publication fee must be settled first. */
  publicationId: string | null;
  decisionId: string;
  cancelledAssignments: number;
}

/**
 * OPEN: assign, change, remove. CHANGE_ONLY: a round is running; change or remove only. NEEDS_SCREENING: not yet
 * screened, so no assignment yet. READ_ONLY: the round is finished or the paper is closed.
 */
export type AssignmentAccess = 'OPEN' | 'CHANGE_ONLY' | 'NEEDS_SCREENING' | 'READ_ONLY';

/** Who sits in a slot. Contains the evaluator's identity: admin-only, never part of an author, evaluator or public payload. */
export interface SlotEvaluatorDTO {
  id: string;
  name: string;
  salutation: string | null;
  email: string;
  affiliation: string | null;
  department: string | null;
  discipline: string | null;
}

export interface SlotAssignmentDTO {
  assignmentId: string;
  status: AssignmentStatus;
  evaluator: SlotEvaluatorDTO;
  invitedAt: string;
  respondedAt: string | null;
  /** When the review was submitted (null until then). */
  submittedAt: string | null;
  /** When this evaluator's review is due. */
  deadlineAt: string;
  /** Past due while the evaluator has accepted and not yet submitted. */
  isOverdue: boolean;
}

export interface EvaluatorSlotDTO {
  slotNumber: 1 | 2;
  /** The active assignment, or null when the slot is empty. */
  assignment: SlotAssignmentDTO | null;
  /** The most recent declined or cancelled record of an empty slot, so the history stays visible. */
  vacated: { status: 'DECLINED' | 'CANCELLED'; evaluatorName: string; at: string } | null;
}

export interface AdminAssignmentDTO {
  id: string;
  slotNumber: number;
  status: AssignmentStatus;
  evaluator: { id: string; name: string; email: string; affiliation: string | null };
  invitedAt: string;
  respondedAt: string | null;
  deadlineAt: string;
  declineReason: string | null;
  cancelledAt: string | null;
  hasSubmittedReview: boolean;
  isOverdue: boolean;
}

export interface ReviewRoundDTO {
  id: string;
  roundNumber: number;
  status: RoundStatus;
  isEditorOnly: boolean;
  paperVersionId: string;
  versionNumber: number;
  targetDeadline: string;
  startedAt: string | null;
  completedAt: string | null;
  assignments: AdminAssignmentDTO[];
  /** True for a round opened by "Continue with the same panel" (evaluator continuity) rather than a free pick. */
  openedViaContinuity: boolean;
}

/** Admin-only: it carries the editor's name, the override reason and the reason of a direct publication. */
export interface EditorialDecisionDTO {
  id: string;
  /** Null for an editorial-direct decision, which belongs to no review round. */
  roundNumber: number | null;
  basis: DecisionBasis;
  /** Why the paper was accepted without review; null for a peer-review decision. */
  directReason: string | null;
  decisionType: EditorialDecisionType;
  decisionLetter: string;
  revisionDeadline: string | null;
  isCurrent: boolean;
  isOverride: boolean;
  overrideReason: string | null;
  previousDecisionId: string | null;
  editorName: string;
  renderedAt: string;
}

export interface AdminPaperDetailDTO {
  id: string;
  reviewPath: ReviewPath;
  articleType: ArticleType | null;
  directPublish: DirectPublishStateDTO;
  paperNumber: number;
  paperCode: string;
  title: string;
  abstract: string;
  /** Null for a CONFERENCE paper, which uses `track` instead. */
  subjectCategory: string | null;
  submissionTarget: SubmissionTarget;
  conference?: { id: string; slug: string; name: string; acronym: string } | null;
  track?: { id: string; name: string } | null;
  keywords: string[];
  status: PaperStatus;
  currentVersion: number;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  screeningNotes: string | null;
  revisionDeadline: string | null;
  withdrawalReason: string | null;
  withdrawalRequestedAt: string | null;
  submittingUser: { id: string; name: string; email: string };
  authors: PaperAuthorDTO[];
  versions: PaperVersionDTO[];
  rounds: ReviewRoundDTO[];
  decisions: EditorialDecisionDTO[];
  publicationId: string | null;
  payment: AdminPaymentDTO | null;
  publicationPlan: PublicationPlanDTO | null;
  /** Server-computed workflow actions currently permitted for this paper. */
  availableActions: AdminPaperAction[];
  /** The 3-real-round cap (design, `isCountedRealRound`/`MAX_REAL_REVIEW_ROUNDS`): once reached, only an
   * ACCEPT/REJECT editorial decision is possible — no further review round, including via continuity. */
  reviewRoundCap: { reached: boolean; realRoundCount: number; max: number };
}

export type AdminPaperAction =
  | 'START_SCREENING'
  | 'DESK_SCREEN'
  | 'ASSIGN_EVALUATORS'
  | 'REPLACE_EVALUATOR'
  | 'CONTINUE_WITH_PANEL'
  | 'RENDER_DECISION'
  | 'OVERRIDE_DECISION'
  | 'START_EDITOR_ONLY_ROUND'
  | 'RESOLVE_WITHDRAWAL'
  | 'MOVE_TO_PRODUCTION'
  | 'END_REVIEW';

export interface DeskScreeningPayload {
  action: 'PROCEED_TO_REVIEW' | 'DESK_REJECT';
  /** Required (≥10 chars, shown to the author) for DESK_REJECT; optional internal note otherwise. */
  decisionNotes?: string;
}

/** Editors' private rating of a submitted review (1–5). ADMIN-ONLY: never part of any author, evaluator or public DTO. */
export interface ReviewQualityRatingDTO {
  rating: number;
  note: string | null;
  ratedAt: string;
}

export interface RateReviewQualityPayload {
  rating: number;
  note?: string;
}

export interface EvaluatorDirectoryItemDTO {
  userId: string;
  name: string;
  email: string;
  affiliation: string | null;
  discipline: string;
  specializations: string[];
  activeReviewCount: number;
  maxActiveReviews: number;
  completedReviewCount: number;
  isAvailable: boolean;
  isActive: boolean;
  /** True when a profile photo can be fetched from `/admin/evaluators/:userId/photo`. */
  hasPhoto: boolean;
  /** Mean of the editors' private review-quality ratings (admin-only), or null when none exist. */
  qualityAverage: number | null;
  qualityRatingCount: number;
}

/** Directory entry decorated with eligibility for one specific paper. */
export interface EvaluatorCandidateDTO extends EvaluatorDirectoryItemDTO {
  /**
   * Blocking reasons: DECLARED_CONFLICT | IS_AUTHOR | SHARED_INSTITUTION_DOMAIN | ALREADY_ASSIGNED_THIS_ROUND |
   * DECLINED_THIS_ROUND | SAME_AFFILIATION. Only SAME_AFFILIATION can be overridden (with an audited reason). An
   * evaluator whom an editor removed from the round (cancelled assignment) has no conflict from that.
   */
  conflicts: string[];
  /** Non-blocking notices: AT_CAPACITY | UNAVAILABLE */
  warnings: string[];
  /** True when nothing blocks the assignment. */
  isEligible: boolean;
  /** True when the only blocking reason is one an editor may override with a reason (same affiliation). */
  canOverride: boolean;
}

/** A keyword-matched, conflict-free evaluator suggestion for one manuscript (admin-only). */
export interface EvaluatorSuggestionDTO {
  userId: string;
  name: string;
  email: string;
  affiliation: string | null;
  discipline: string;
  specializations: string[];
  /** Manuscript terms (keywords, subject category, title words) that matched this evaluator's expertise. */
  matchedTerms: string[];
  score: number;
  activeReviewCount: number;
  maxActiveReviews: number;
  completedReviewCount: number;
  qualityAverage: number | null;
  qualityRatingCount: number;
}

export interface EvaluatorSuggestionsDTO {
  paperId: string;
  /** What the matching used, so editors can see why the list looks the way it does. */
  basis: { keywords: string[]; subjectCategory: string; titleTerms: string[] };
  suggestions: EvaluatorSuggestionDTO[];
  /** How many evaluators were left out, and why (counts only). */
  excluded: {
    conflict: number;
    sameAffiliation: number;
    unavailable: number;
    atCapacity: number;
    noKeywordOverlap: number;
  };
}

/** Same-affiliation override: both fields together, the reason being at least 20 characters. */
export interface AffiliationOverrideFields {
  overrideAffiliation?: boolean;
  affiliationOverrideReason?: string;
}

export interface AssignEvaluatorsPayload extends AffiliationOverrideFields {
  evaluatorIds: string[];
  reviewDeadlineDays?: number;
  overrideCapacity?: boolean;
}

export interface ReplaceSlotPayload extends AffiliationOverrideFields {
  evaluatorId: string;
  reviewDeadlineDays?: number;
  overrideCapacity?: boolean;
}

/** Fill, change or clear one slot in a single transaction. */
export interface AssignSlotPayload extends AffiliationOverrideFields {
  /** The evaluator for the slot, or null to leave the slot empty. */
  evaluatorId: string | null;
  /** The assignment the editor saw in the slot (null = empty): if it changed since, the call is refused as stale. */
  expectedAssignmentId: string | null;
  /** Required (20+ characters) to change or remove an evaluator who accepted or started; optional before that. */
  reason?: string;
  reviewDeadlineDays?: number;
  overrideCapacity?: boolean;
}

export interface SlotAssignmentResultDTO {
  slotNumber: number;
  reviewRoundNumber: number;
  /** The new assignment, or null when the slot was cleared. */
  assignmentId: string | null;
  evaluatorId: string | null;
  status: AssignmentStatus | null;
  /** The assignment that was cancelled to make room, if any (its record is kept). */
  replacedAssignmentId: string | null;
  message: string;
}

export interface AssignmentResultDTO {
  reviewRoundNumber: number;
  assignments: Array<{
    assignmentId: string;
    slotNumber: number;
    evaluatorId: string;
    status: AssignmentStatus;
  }>;
  message: string;
}

/** Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §9.1): re-invite the paper's existing panel. */
export interface ContinueWithPanelPayload {
  reviewDeadlineDays?: number;
}

export interface ContinuityRoundResultDTO {
  reviewRoundNumber: number;
  assignments: Array<{
    assignmentId: string;
    slotNumber: number;
    evaluatorId: string;
    status: AssignmentStatus;
  }>;
  vacantSlots: Array<{ slotNumber: number; evaluatorId: string; reason: string }>;
  message: string;
}

/** Admin-only read of a journal paper's current review panel (design §3.1, §9.1). */
export interface ReviewPanelDTO {
  members: Array<{
    slotNumber: number;
    evaluatorId: string;
    evaluatorName: string;
    assignedAt: string;
    establishedInRound: number;
  }>;
}

/** End/decline a paper at any stage (design §5). */
export interface EndReviewPayload {
  reason: string;
  expectedUpdatedAt: string;
  confirmCancelOpenReviews?: boolean;
}

export interface AdminReviewDTO {
  assignmentId: string;
  slotNumber: number;
  evaluatorId: string;
  evaluatorName: string;
  evaluatorEmail: string;
  recommendation: ReviewRecommendation;
  scores: ReviewScoreDTO[];
  commentsForAuthor: string;
  confidentialComments: string | null;
  submittedAt: string;
  /** Admin-only editorial rating of this review's quality; null until an editor rates it. */
  qualityRating: ReviewQualityRatingDTO | null;
  /** The evaluator's own final "ready to publish" check (design §4). Recommendation only — Rule 14 is
   * unchanged. Null only for a review submitted before this field existed (never backfilled). */
  readyToPublish: boolean | null;
}

export interface ReviewsForDecisionDTO {
  roundId: string;
  roundNumber: number;
  paperVersionNumber: number;
  roundStatus: RoundStatus;
  isEditorOnly: boolean;
  reviews: AdminReviewDTO[];
  currentDecision: EditorialDecisionDTO | null;
}

export interface RenderDecisionPayload {
  decisionType: EditorialDecisionType;
  decisionLetter: string;
  revisionDeadlineDays?: number;
}

export interface OverrideDecisionPayload {
  newDecisionType: EditorialDecisionType;
  overrideReason: string;
  decisionLetter: string;
  revisionDeadlineDays?: number;
}

export interface DecisionResultDTO {
  decisionId: string;
  paperStatus: PaperStatus;
  decisionType: EditorialDecisionType;
  isCurrent: boolean;
  isOverride: boolean;
  previousDecisionId: string | null;
  renderedAt: string;
}

export interface WithdrawPaperPayload {
  reason: string;
}

export interface ResolveWithdrawalPayload {
  action: 'APPROVE' | 'REJECT';
  note?: string;
}

/** Anonymised reviewer feedback visible to the submitting author after a decision. */
export interface AuthorFeedbackReviewDTO {
  label: string; // "Reviewer 1" / "Reviewer 2" (by slot) — identities are never revealed
  scores: ReviewScoreDTO[];
  commentsForAuthor: string;
  submittedAt: string;
}

export interface AuthorFeedbackRoundDTO {
  roundNumber: number;
  versionNumber: number;
  decision: {
    decisionType: EditorialDecisionType;
    decisionLetter: string;
    revisionDeadline: string | null;
    isOverride: boolean;
    renderedAt: string;
  } | null;
  reviews: AuthorFeedbackReviewDTO[];
}

export interface AuthorFeedbackDTO {
  paperStatus: PaperStatus;
  screeningNotes: string | null;
  rounds: AuthorFeedbackRoundDTO[];
}

/** One side of a version comparison. Only what the author themselves supplied or the system recorded about their upload. */
export interface RevisionVersionSummaryDTO {
  versionId: string;
  versionNumber: number;
  submittedAt: string;
  fileSizeBytes: number;
  /** The author's own summary of what changed (null for the first version). */
  changeSummary: string | null;
  hasResponseLetter: boolean;
  hasBlindedManuscript: boolean;
}

/** The author's view of what changed between two of their own manuscript versions. */
export interface RevisionComparisonDTO {
  paperId: string;
  paperCode: string;
  availableVersions: number[];
  from: RevisionVersionSummaryDTO;
  to: RevisionVersionSummaryDTO;
  differences: {
    fileSizeDeltaBytes: number;
    /** False when the uploaded manuscript is byte-for-byte identical (the revision changed nothing in the file). */
    fileChanged: boolean;
    daysBetween: number;
    responseLetterAdded: boolean;
  };
  /**
   * The editorial decision and anonymised, author-visible reviews of the round that evaluated `from`: what the revision
   * responds to. Built from the same projection as GET /papers/:id/feedback (no identities, no recommendations).
   */
  respondsTo: AuthorFeedbackRoundDTO | null;
}

export interface PaperTimelineEventDTO {
  id: string;
  label: string;
  occurredAt: string;
}

// ---- Analytics dashboard (admin) ----------------------------------------------------------------------------------
/** Duration statistics in days. `null` figures mean "no data", never zero. `n` is how many cases the figures rest on. */
export interface DurationStatDTO {
  n: number;
  medianDays: number | null;
  meanDays: number | null;
  p90Days: number | null;
}

export type TurnaroundStageKey =
  | 'SCREENING'
  | 'REVIEWER_RECRUITMENT'
  | 'PEER_REVIEW'
  | 'EDITORIAL_DECISION'
  | 'AUTHOR_REVISION'
  | 'END_TO_END';

export interface TurnaroundStageDTO extends DurationStatDTO {
  key: TurnaroundStageKey;
  label: string;
  /** Which two moments the duration runs between. */
  description: string;
}

export interface AnalyticsDashboardDTO {
  generatedAt: string;
  range: { from: string; to: string; granularity: 'week' | 'month' };
  /** False when nothing at all happened in the range: the page then says so instead of drawing empty charts. */
  hasData: boolean;
  submissionsOverTime: Array<{ periodStart: string; label: string; count: number }>;
  /** Articles published in the range, counted by review path. */
  publications: { peerReviewed: number; editorialDirect: number };
  /** Papers SUBMITTED in the range, by where they stand now. */
  outcomes: {
    submitted: number;
    /** Of those submitted: accepted without review. Counted here only; never part of a rate or of `accepted`. */
    editorialDirect: number;
    accepted: number;
    rejected: number;
    deskRejected: number;
    withdrawn: number;
    inRevision: number;
    inProgress: number;
    /** accepted + rejected + deskRejected: the papers whose fate is settled. */
    decided: number;
    /** accepted / decided, percent with one decimal; null when nothing is decided yet. */
    acceptanceRate: number | null;
    /** (rejected + deskRejected) / decided. */
    rejectionRate: number | null;
  };
  /** Editorial decisions rendered in the range (the current decision of each round). */
  decisions: {
    ACCEPT: number;
    MINOR_REVISION: number;
    MAJOR_REVISION: number;
    REJECT: number;
    total: number;
  };
  turnaround: TurnaroundStageDTO[];
  reviewers: {
    turnaround: DurationStatDTO;
    responseTime: DurationStatDTO;
    /** Reviews submitted in the range that arrived by their deadline. */
    onTime: { n: number; rate: number | null };
  };
  /** A snapshot of today, not of the range. Aggregates only: no names. */
  load: {
    evaluators: number;
    available: number;
    atCapacity: number;
    unavailable: number;
    /** Open assignments / capacity of the available evaluators, percent; null when there is no capacity. */
    utilisation: number | null;
    openAssignments: number;
    byOpenCount: Array<{ label: string; evaluators: number }>;
  };
  overdue: {
    total: number;
    byAge: Array<{ label: string; count: number }>;
    /** Invitations still unanswered after 7 days. */
    unansweredInvitations: number;
  };
}
