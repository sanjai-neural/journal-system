import type { AssignmentStatus } from './enums.js';

/** Evaluator self-service: profile, availability, workload (Phase D1). Contains no author information. */
export interface EvaluatorProfileDTO {
  email: string;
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
