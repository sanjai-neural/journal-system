import type { AssignmentStatus, ReviewRecommendation } from './enums.js';

/** Evaluator self-service: profile, availability, workload (Phase D1). Contains no author information. */
export interface EvaluatorProfileDTO {
  email: string;
  /** True when a profile photo can be fetched from `/evaluator/profile/photo`. */
  hasPhoto: boolean;
  salutation: string | null;
  firstName: string;
  lastName: string;
  affiliation: string;
  department: string | null;
  country: string;
  orcid: string | null;
  discipline: string;
  specializations: string[];
  isAvailable: boolean;
  /** Capacity set by the editors. */
  maxActiveReviews: number;
  /** The evaluator's own preference, or null to follow the journal default. */
  reminderLeadDays: number | null;
  /** What the reminder sweep will actually use. */
  effectiveReminderLeadDays: number;
}

export interface UpdateEvaluatorProfilePayload {
  affiliation?: string;
  department?: string | null;
  country?: string;
  orcid?: string | null;
  discipline?: string;
  specializations?: string[];
  isAvailable?: boolean;
  reminderLeadDays?: number | null;
}

export interface EvaluatorWorkloadItemDTO {
  assignmentId: string;
  paperCode: string;
  paperTitle: string;
  assignmentStatus: AssignmentStatus;
  roundNumber: number;
  deadlineAt: string;
  daysLeft: number;
  isOverdue: boolean;
}

export interface EvaluatorWorkloadDTO {
  isAvailable: boolean;
  capacity: { max: number; used: number; remaining: number };
  effectiveReminderLeadDays: number;
  assignments: EvaluatorWorkloadItemDTO[];
}

/** One review the evaluator has submitted. Their own recommendation only; nothing about authors or the other evaluator. */
export interface EvaluatorReviewHistoryItemDTO {
  assignmentId: string;
  paperCode: string;
  paperTitle: string;
  roundNumber: number;
  versionNumber: number;
  recommendation: ReviewRecommendation;
  invitedAt: string;
  submittedAt: string;
  /** Whole days between the invitation and the submission. */
  turnaroundDays: number;
  submittedOnTime: boolean;
  /** Every submitted review has a certificate. */
  certificateAvailable: true;
  /** Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §6.2, §9.1): decided rounds of this paper
   * strictly earlier than this evaluator's own latest round there, for which a decision letter download
   * is available — empty once this evaluator is no longer an active panel member for the paper. */
  earlierDecisionLetterRounds: number[];
}

export interface EvaluatorReviewHistoryDTO {
  totalSubmitted: number;
  onTimeCount: number;
  averageTurnaroundDays: number | null;
  items: EvaluatorReviewHistoryItemDTO[];
}
