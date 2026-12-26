/**
 * Standard System Roles
 */
export const UserRole = {
  AUTHOR: 'AUTHOR',
  EVALUATOR: 'EVALUATOR',
  ADMIN: 'ADMIN',
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

/**
 * 17 Discrete Lifecycle Paper Statuses
 */
export const PaperStatus = {
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  ADMIN_SCREENING: 'ADMIN_SCREENING',
  DESK_REJECTED: 'DESK_REJECTED',
  AWAITING_REVIEWER_ASSIGNMENT: 'AWAITING_REVIEWER_ASSIGNMENT',
  UNDER_REVIEW: 'UNDER_REVIEW',
  REVIEWS_COMPLETED: 'REVIEWS_COMPLETED',
  DECISION_PENDING: 'DECISION_PENDING',
  REVISION_REQUIRED: 'REVISION_REQUIRED',
  REVISION_SUBMITTED: 'REVISION_SUBMITTED',
  ACCEPTED: 'ACCEPTED',
  PAID_AWAITING_PUBLICATION: 'PAID_AWAITING_PUBLICATION',
  REJECTED: 'REJECTED',
  IN_PRODUCTION: 'IN_PRODUCTION',
  PUBLISHED: 'PUBLISHED',
  WITHDRAWAL_REQUESTED: 'WITHDRAWAL_REQUESTED',
  WITHDRAWN: 'WITHDRAWN',
} as const;
export type PaperStatus = (typeof PaperStatus)[keyof typeof PaperStatus];

/**
 * Evaluator Assignment Lifecycle Statuses
 */
export const AssignmentStatus = {
  INVITED: 'INVITED',
  ACCEPTED: 'ACCEPTED',
  DECLINED: 'DECLINED',
  IN_PROGRESS: 'IN_PROGRESS',
  SUBMITTED: 'SUBMITTED',
  CANCELLED: 'CANCELLED',
} as const;
export type AssignmentStatus = (typeof AssignmentStatus)[keyof typeof AssignmentStatus];

/**
 * Evaluator Recommendation (Decoupled from Admin Decision)
 */
export const ReviewRecommendation = {
  ACCEPT: 'ACCEPT',
  MINOR_REVISION: 'MINOR_REVISION',
  MAJOR_REVISION: 'MAJOR_REVISION',
  REJECT: 'REJECT',
} as const;
export type ReviewRecommendation = (typeof ReviewRecommendation)[keyof typeof ReviewRecommendation];

/**
 * Admin Editorial Decision Verdict
 */
export const EditorialDecisionType = {
  ACCEPT: 'ACCEPT',
  MINOR_REVISION: 'MINOR_REVISION',
  MAJOR_REVISION: 'MAJOR_REVISION',
  REJECT: 'REJECT',
} as const;
export type EditorialDecisionType =
  (typeof EditorialDecisionType)[keyof typeof EditorialDecisionType];

/**
 * Exactly 6 Evaluation Criteria (Scored 1 to 5)
 */
export const ScoreCriterion = {
  RESEARCH_ORIGINALITY: 'RESEARCH_ORIGINALITY',
  TECHNICAL_QUALITY: 'TECHNICAL_QUALITY',
  METHODOLOGY: 'METHODOLOGY',
  RESULTS_ANALYSIS: 'RESULTS_ANALYSIS',
  WRITING_PRESENTATION: 'WRITING_PRESENTATION',
  REFERENCES_CITATIONS: 'REFERENCES_CITATIONS',
} as const;
export type ScoreCriterion = (typeof ScoreCriterion)[keyof typeof ScoreCriterion];

/**
 * Review Round Status
 */
export const RoundStatus = {
  PENDING: 'PENDING',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  /** Closed unfinished because the paper was published on the editorial direct path. */
  CANCELLED: 'CANCELLED',
} as const;
export type RoundStatus = (typeof RoundStatus)[keyof typeof RoundStatus];

/**
 * Transactional Notification Types
 */
export const NotificationType = {
  PAPER_SUBMITTED: 'PAPER_SUBMITTED',
  DESK_SCREENING_UPDATE: 'DESK_SCREENING_UPDATE',
  REVIEW_INVITATION: 'REVIEW_INVITATION',
  REVIEW_SUBMITTED: 'REVIEW_SUBMITTED',
  REVISION_REQUESTED: 'REVISION_REQUESTED',
  REVISION_SUBMITTED: 'REVISION_SUBMITTED',
  EDITORIAL_DECISION: 'EDITORIAL_DECISION',
  PAPER_PUBLISHED: 'PAPER_PUBLISHED',
  ASSIGNMENT_REMINDER: 'ASSIGNMENT_REMINDER',
  ASSIGNMENT_UPDATE: 'ASSIGNMENT_UPDATE',
  WITHDRAWAL_UPDATE: 'WITHDRAWAL_UPDATE',
  ARCHIVE_UPDATE: 'ARCHIVE_UPDATE',
  PAYMENT_UPDATE: 'PAYMENT_UPDATE',
} as const;
export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];

/** A publication fee's own state, separate from the paper's status (AGENTS.md §3.7). */
export const PaymentStatus = {
  REQUESTED: 'REQUESTED',
  PAID: 'PAID',
  WAIVED: 'WAIVED',
  CANCELLED: 'CANCELLED',
} as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export const PaymentMode = {
  TEST: 'TEST',
  LIVE: 'LIVE',
} as const;
export type PaymentMode = (typeof PaymentMode)[keyof typeof PaymentMode];

export const PublicationMode = {
  MANUAL: 'MANUAL',
  AUTOMATIC: 'AUTOMATIC',
} as const;
export type PublicationMode = (typeof PublicationMode)[keyof typeof PublicationMode];

/** How a paper reaches publication (AGENTS.md Rule 14). */
export const ReviewPath = {
  PEER_REVIEWED: 'PEER_REVIEWED',
  EDITORIAL_DIRECT: 'EDITORIAL_DIRECT',
} as const;
export type ReviewPath = (typeof ReviewPath)[keyof typeof ReviewPath];

/** What an editorial decision rests on. */
export const DecisionBasis = {
  PEER_REVIEW: 'PEER_REVIEW',
  EDITORIAL_DIRECT: 'EDITORIAL_DIRECT',
  ADMIN_TERMINATED: 'ADMIN_TERMINATED',
} as const;
export type DecisionBasis = (typeof DecisionBasis)[keyof typeof DecisionBasis];

export const ArticleType = {
  RESEARCH: 'RESEARCH',
  EDITORIAL: 'EDITORIAL',
  INVITED: 'INVITED',
  COMMENTARY: 'COMMENTARY',
  PROCEEDINGS: 'PROCEEDINGS',
  CORRECTION: 'CORRECTION',
  OTHER: 'OTHER',
} as const;
export type ArticleType = (typeof ArticleType)[keyof typeof ArticleType];

/** Whether a paper was submitted to the journal or to a conference (AGENTS.md §3.4). */
export const SubmissionTarget = {
  JOURNAL: 'JOURNAL',
  CONFERENCE: 'CONFERENCE',
} as const;
export type SubmissionTarget = (typeof SubmissionTarget)[keyof typeof SubmissionTarget];

/** A conference edition's own lifecycle. Only DRAFT/PUBLISHED/SUBMISSIONS_CLOSED/ARCHIVED transitions are
 * implemented in phases C1-C2; the rest are reserved for C3-C5. */
export const ConferenceStatus = {
  DRAFT: 'DRAFT',
  PUBLISHED: 'PUBLISHED',
  SUBMISSIONS_CLOSED: 'SUBMISSIONS_CLOSED',
  IN_REVIEW: 'IN_REVIEW',
  DECISIONS_RELEASED: 'DECISIONS_RELEASED',
  CAMERA_READY: 'CAMERA_READY',
  CONFERENCE_HELD: 'CONFERENCE_HELD',
  PROCEEDINGS_PUBLISHED: 'PROCEEDINGS_PUBLISHED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type ConferenceStatus = (typeof ConferenceStatus)[keyof typeof ConferenceStatus];

export const ConferenceFileKind = {
  CALL_FOR_PAPERS: 'CALL_FOR_PAPERS',
  GUIDELINES: 'GUIDELINES',
  TEMPLATE: 'TEMPLATE',
  OTHER: 'OTHER',
} as const;
export type ConferenceFileKind = (typeof ConferenceFileKind)[keyof typeof ConferenceFileKind];

export const AttendanceMode = {
  IN_PERSON: 'IN_PERSON',
  VIRTUAL: 'VIRTUAL',
  HYBRID: 'HYBRID',
} as const;
export type AttendanceMode = (typeof AttendanceMode)[keyof typeof AttendanceMode];

export const ConferenceCommitteeStatus = {
  INVITED: 'INVITED',
  ACCEPTED: 'ACCEPTED',
  DECLINED: 'DECLINED',
} as const;
export type ConferenceCommitteeStatus =
  (typeof ConferenceCommitteeStatus)[keyof typeof ConferenceCommitteeStatus];

export const ConferenceDecisionOutcome = {
  ACCEPT: 'ACCEPT',
  REJECT: 'REJECT',
} as const;
export type ConferenceDecisionOutcome =
  (typeof ConferenceDecisionOutcome)[keyof typeof ConferenceDecisionOutcome];

/** A journal's own lifecycle (AGENTS.md §3.6). An archived journal keeps its public archive. */
export const JournalStatus = {
  ACTIVE: 'ACTIVE',
  ARCHIVED: 'ARCHIVED',
} as const;
export type JournalStatus = (typeof JournalStatus)[keyof typeof JournalStatus];
