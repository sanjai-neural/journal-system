import {
  AssignmentStatus,
  EditorialDecisionType,
  PaperStatus,
  ReviewRecommendation,
  RoundStatus,
} from './enums.js';
import type { PaperAuthorDTO, PaperVersionDTO } from './papers.js';
import type { ReviewScoreDTO } from './reviews.js';

export interface AdminPaperListItemDTO {
  id: string;
  paperNumber: number;
  paperCode: string;
  title: string;
  subjectCategory: string;
  status: PaperStatus;
  currentVersion: number;
  submittedAt: string | null;
  updatedAt: string;
  submittingUser: { id: string; name: string; email: string };
  /** Active (non-declined, non-cancelled) assignments in the latest round. */
  evaluatorCount: number;
  latestRoundNumber: number | null;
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
}

export interface EditorialDecisionDTO {
  id: string;
  roundNumber: number;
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
  paperNumber: number;
  paperCode: string;
  title: string;
  abstract: string;
  subjectCategory: string;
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
  /** Server-computed workflow actions currently permitted for this paper. */
  availableActions: AdminPaperAction[];
}

export type AdminPaperAction =
  | 'START_SCREENING'
  | 'DESK_SCREEN'
  | 'ASSIGN_EVALUATORS'
  | 'REPLACE_EVALUATOR'
  | 'RENDER_DECISION'
  | 'OVERRIDE_DECISION'
  | 'START_EDITOR_ONLY_ROUND'
  | 'RESOLVE_WITHDRAWAL'
  | 'MOVE_TO_PRODUCTION';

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
  /** Mean of the editors' private review-quality ratings (admin-only), or null when none exist. */
  qualityAverage: number | null;
  qualityRatingCount: number;
}

/** Directory entry decorated with eligibility for one specific paper. */
export interface EvaluatorCandidateDTO extends EvaluatorDirectoryItemDTO {
  /** Blocking reasons: DECLARED_CONFLICT | IS_AUTHOR | SHARED_INSTITUTION_DOMAIN | ALREADY_ASSIGNED_THIS_ROUND */
  conflicts: string[];
  /** Non-blocking notices: AT_CAPACITY | UNAVAILABLE | SAME_AFFILIATION */
  warnings: string[];
  isEligible: boolean;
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

export interface AssignEvaluatorsPayload {
  evaluatorIds: string[];
  reviewDeadlineDays?: number;
  overrideCapacity?: boolean;
}

export interface ReplaceSlotPayload {
  evaluatorId: string;
  reviewDeadlineDays?: number;
  overrideCapacity?: boolean;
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
  /** Papers SUBMITTED in the range, by where they stand now. */
  outcomes: {
    submitted: number;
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
