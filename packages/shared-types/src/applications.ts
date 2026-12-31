/**
 * Public evaluator applications. An application is NOT an account: evaluators remain invite-only, and an approved
 * application simply triggers the normal single-use invitation.
 */
export const ApplicationStatus = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const;
export type ApplicationStatus = (typeof ApplicationStatus)[keyof typeof ApplicationStatus];

export interface EvaluatorApplicationListItemDTO {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  affiliation: string;
  discipline: string;
  keywords: string[];
  status: ApplicationStatus;
  createdAt: string;
  reviewedAt: string | null;
}

export interface EvaluatorApplicationDetailDTO extends EvaluatorApplicationListItemDTO {
  orcid: string | null;
  conflictDeclaration: boolean;
  declaredAt: string;
  cvFileName: string;
  cvFileSizeBytes: number;
  hasPhoto: boolean;
  /** Internal editor notes — never sent to the applicant. */
  reviewerNotes: string | null;
  reviewedBy: { firstName: string; lastName: string } | null;
  /** State of the invitation created on approval. */
  invitation: {
    status: 'PENDING' | 'ACCEPTED' | 'EXPIRED';
    expiresAt: string;
    usedAt: string | null;
  } | null;
}

export interface EvaluatorApplicationQueueDTO {
  items: EvaluatorApplicationListItemDTO[];
  counts: Record<ApplicationStatus, number>;
}

export interface ApplicationDecisionPayload {
  notes?: string;
}

export interface ApplicationSubmissionResult {
  message: string;
}
