import { PaperStatus, UserRole } from './enums.js';

export interface AuditLogEntryDTO {
  id: string;
  timestamp: string;
  user: { id: string; email: string; role: UserRole } | null;
  userRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  ipAddress: string | null;
}

export interface AdminOverviewDTO {
  statusCounts: Partial<Record<PaperStatus, number>>;
  queues: {
    awaitingScreening: number;
    awaitingAssignment: number;
    underReview: number;
    decisionPending: number;
    revisionRequired: number;
    revisionSubmitted: number;
    acceptedAwaitingProduction: number;
    paidAwaitingPublication: number;
    inProduction: number;
    withdrawalRequests: number;
  };
  reviewers: {
    totalEvaluators: number;
    activeAssignments: number;
    pendingInvitations: number;
    overdueReviews: number;
  };
  throughput: {
    submittedLast30Days: number;
    decisionsLast30Days: number;
    publishedLast30Days: number;
    /** How many of those were published without peer review (editorial direct). */
    publishedDirectLast30Days: number;
  };
  avgDaysToFirstDecision: number | null;
  acceptanceRate: number | null;
  recentActivity: AuditLogEntryDTO[];
}

export interface EvaluatorInvitationDTO {
  id: string;
  email: string;
  purpose: string;
  discipline: string | null;
  isAccepted: boolean;
  isExpired: boolean;
  expiresAt: string;
  createdAt: string;
  usedAt: string | null;
}

export interface EvaluatorInvitationListDTO {
  invitations: EvaluatorInvitationDTO[];
  pagination: { page: number; limit: number; total: number };
}

export interface ReminderSweepResultDTO {
  invitationReminders: number;
  reviewReminders: number;
  overdueNotices: number;
  expiredInvitations: number;
  revisionReminders: number;
}
