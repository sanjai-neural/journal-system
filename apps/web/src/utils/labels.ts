import {
  AssignmentStatus,
  EditorialDecisionType,
  ReviewRecommendation,
} from '@journal/shared-types';

export type Tone = 'slate' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'sky';

export const ASSIGNMENT_STATUS_TONE: Record<AssignmentStatus, Tone> = {
  INVITED: 'amber',
  ACCEPTED: 'sky',
  IN_PROGRESS: 'indigo',
  SUBMITTED: 'emerald',
  DECLINED: 'rose',
  CANCELLED: 'slate',
};

export const DECISION_LABEL: Record<EditorialDecisionType, string> = {
  ACCEPT: 'Accept',
  MINOR_REVISION: 'Minor revision',
  MAJOR_REVISION: 'Major revision',
  REJECT: 'Reject',
};

export const DECISION_TONE: Record<EditorialDecisionType, Tone> = {
  ACCEPT: 'emerald',
  MINOR_REVISION: 'amber',
  MAJOR_REVISION: 'amber',
  REJECT: 'rose',
};

export const RECOMMENDATION_LABEL: Record<ReviewRecommendation, string> = DECISION_LABEL;
export const RECOMMENDATION_TONE: Record<ReviewRecommendation, Tone> = DECISION_TONE;

export const CONFLICT_LABEL: Record<string, string> = {
  DECLARED_CONFLICT: 'Declared conflict of interest',
  IS_AUTHOR: 'Author / co-author',
  SHARED_INSTITUTION_DOMAIN: 'Shares institutional e-mail domain',
  ALREADY_ASSIGNED_THIS_ROUND: 'Already in this round',
  DECLINED_THIS_ROUND: 'Declined this round',
  AT_CAPACITY: 'At review capacity',
  UNAVAILABLE: 'Marked unavailable',
  SAME_AFFILIATION: 'Same affiliation as an author',
};
