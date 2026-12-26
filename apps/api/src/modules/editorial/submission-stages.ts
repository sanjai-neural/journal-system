import { PaperStatus, ReviewRecommendation } from '@prisma/client';
import type { ReviewAgreement, SubmissionStage } from '@journal/shared-types';

/**
 * The workflow stages of the admin Submissions area. Every status except DRAFT belongs to exactly one stage; drafts
 * belong to none, so no stage can ever show one. Kept identical to SUBMISSION_STAGE_STATUSES in shared-types (tested):
 * the API only imports types from that package.
 */
export const STAGE_STATUSES: Record<SubmissionStage, PaperStatus[]> = {
  new: ['SUBMITTED', 'ADMIN_SCREENING', 'AWAITING_REVIEWER_ASSIGNMENT', 'REVISION_SUBMITTED'],
  reviewing: ['UNDER_REVIEW'],
  'review-submitted': ['REVIEWS_COMPLETED', 'DECISION_PENDING'],
  decided: ['ACCEPTED', 'PAID_AWAITING_PUBLICATION'],
  revision: ['REVISION_REQUIRED'],
  production: ['IN_PRODUCTION'],
  published: ['PUBLISHED'],
  rejected: ['DESK_REJECTED', 'REJECTED'],
  withdrawn: ['WITHDRAWAL_REQUESTED', 'WITHDRAWN'],
};

export const SUBMISSION_STAGES = Object.keys(STAGE_STATUSES) as [
  SubmissionStage,
  ...SubmissionStage[],
];

/** Two ACCEPTs or two REJECTs agree; every other pair is mixed. Null until two reviews are in. */
export function agreementOf(recommendations: ReviewRecommendation[]): ReviewAgreement | null {
  if (recommendations.length < 2) return null;
  if (recommendations.every((r) => r === ReviewRecommendation.ACCEPT)) return 'BOTH_ACCEPT';
  if (recommendations.every((r) => r === ReviewRecommendation.REJECT)) return 'BOTH_REJECT';
  return 'MIXED';
}

/** Mean of all criterion scores, to one decimal. */
export function averageOf(scores: number[]): number | null {
  if (scores.length === 0) return null;
  return Math.round((scores.reduce((sum, s) => sum + s, 0) / scores.length) * 10) / 10;
}
