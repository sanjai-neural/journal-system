import { AssignmentStatus, ReviewRecommendation, RoundStatus, ScoreCriterion } from './enums.js';

/** The exactly-six evaluation criteria, in display order (Rule: standardized scorecard). */
export const SCORE_CRITERIA: readonly ScoreCriterion[] = [
  ScoreCriterion.RESEARCH_ORIGINALITY,
  ScoreCriterion.TECHNICAL_QUALITY,
  ScoreCriterion.METHODOLOGY,
  ScoreCriterion.RESULTS_ANALYSIS,
  ScoreCriterion.WRITING_PRESENTATION,
  ScoreCriterion.REFERENCES_CITATIONS,
];

export const SCORE_CRITERION_LABELS: Record<ScoreCriterion, string> = {
  RESEARCH_ORIGINALITY: 'Research Originality',
  TECHNICAL_QUALITY: 'Technical Quality',
  METHODOLOGY: 'Methodology',
  RESULTS_ANALYSIS: 'Results and Analysis',
  WRITING_PRESENTATION: 'Writing and Presentation',
  REFERENCES_CITATIONS: 'References and Citations',
};

export const SCORE_MIN = 1;
export const SCORE_MAX = 5;

export interface ReviewScoreDTO {
  criterion: ScoreCriterion;
  score: number;
  remarks?: string | null;
}

export interface SubmitReviewPayload {
  recommendation: ReviewRecommendation;
  scores: Array<{ criterion: ScoreCriterion; score: number; remarks?: string }>;
  commentsForAuthor: string;
  confidentialComments?: string;
  /** The evaluator's own final "ready to publish" check (design §4). Required; immutable once submitted. */
  readyToPublish: boolean;
}

export interface ReviewDraftPayload {
  recommendation?: ReviewRecommendation | null;
  scores?: Array<{ criterion: ScoreCriterion; score: number; remarks?: string }>;
  commentsForAuthor?: string;
  confidentialComments?: string;
}

export interface ReviewDraftDTO {
  recommendation: ReviewRecommendation | null;
  scores: ReviewScoreDTO[];
  commentsForAuthor: string;
  confidentialComments: string;
  updatedAt: string;
}

/** A review as seen by the evaluator who wrote it. */
export interface SubmittedReviewDTO {
  id: string;
  recommendation: ReviewRecommendation;
  scores: ReviewScoreDTO[];
  commentsForAuthor: string;
  confidentialComments: string | null;
  submittedAt: string;
  /** The evaluator's own answer (design §6: "Allowed — it is their own submitted answer"). Never a peer's.
   * Null only for a review submitted before this field existed (never backfilled). */
  readyToPublish: boolean | null;
}

/** Blinded paper information shown to evaluators. NEVER contains author identity data. */
export interface EvaluatorAssignmentListItemDTO {
  assignmentId: string;
  paperCode: string;
  paperTitle: string;
  subjectCategory: string;
  versionNumber: number;
  roundNumber: number;
  roundStatus: RoundStatus;
  assignmentStatus: AssignmentStatus;
  invitedAt: string;
  respondedAt: string | null;
  deadlineAt: string;
  isSubmitted: boolean;
  isOverdue: boolean;
  /** Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §6.2, §9.1): decided rounds of this paper
   * strictly earlier than this evaluator's own latest round there, for which a decision letter download
   * is available — empty once this evaluator is no longer an active panel member for the paper. */
  earlierDecisionLetterRounds: number[];
}

export interface EvaluatorAssignmentDetailDTO extends EvaluatorAssignmentListItemDTO {
  paperId: string;
  versionId: string;
  abstract: string;
  keywords: string[];
  /** The review can only be submitted once BOTH evaluators accepted and the round is running. */
  canSubmit: boolean;
  hasBlindedManuscript: boolean;
  myReview: SubmittedReviewDTO | null;
  draft: ReviewDraftDTO | null;
  /** True once this evaluator has submitted AND the other evaluator has submitted too. */
  peerReviewAvailable: boolean;
}

export interface PeerReviewDTO {
  /** Anonymous label only ("Reviewer A"); identities are never revealed. */
  label: string;
  recommendation: ReviewRecommendation;
  scores: ReviewScoreDTO[];
  commentsForAuthor: string;
  submittedAt: string;
}

export interface EvaluatorDashboardDTO {
  pendingInvitations: number;
  activeReviews: number;
  completedReviews: number;
  overdueReviews: number;
  upcoming: EvaluatorAssignmentListItemDTO[];
}

/** Token-based (public) invitation preview. Strictly blinded. */
export interface InvitationDetailsDTO {
  assignmentId: string;
  paperTitle: string;
  abstract: string;
  subjectCategory: string;
  keywords: string[];
  reviewDeadline: string;
  assignmentStatus: AssignmentStatus;
  invitationExpiresAt: string;
  canRespond: boolean;
}

export interface RespondToInvitationPayload {
  action: 'ACCEPT' | 'DECLINE';
  declineReason?: string;
}

/** Token-based (public) Program Committee invitation preview (C3). */
export interface CommitteeInvitationDetailsDTO {
  memberId: string;
  conferenceName: string;
  conferenceAcronym: string;
  status: 'INVITED' | 'ACCEPTED' | 'DECLINED';
  invitationExpiresAt: string;
  canRespond: boolean;
}

export interface DeclareConflictPayload {
  reason: string;
}
