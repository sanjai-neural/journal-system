import {
  AssignmentStatus,
  DecisionBasis,
  PaperStatus,
  ReviewPath,
  SubmissionTarget,
  UserRole,
} from '@prisma/client';
import type { AdminOverviewDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { addDays } from '../../utils/dates.js';
import { toAuditDTO } from '../audit/audit.queries.js';
import { publishedCounts } from './review-path-filters.js';

/** Executive overview metrics for the editorial dashboard. All figures are computed live from the database. */
export class AnalyticsService {
  public static async overview(now = new Date()): Promise<AdminOverviewDTO> {
    const since = addDays(now, -30);

    const [
      statusRows,
      evaluators,
      active,
      invited,
      overdue,
      submitted30,
      decisions30,
      published30,
      avgRows,
      decisionMix,
      recent,
    ] = await Promise.all([
      prisma.paper.groupBy({
        by: ['status'],
        // JOURNAL-only: a conference paper would otherwise inflate these queue counts (AGENTS.md §3.4).
        where: { status: { not: PaperStatus.DRAFT }, submissionTarget: SubmissionTarget.JOURNAL },
        _count: { _all: true },
      }),
      prisma.user.count({ where: { role: UserRole.EVALUATOR, isActive: true } }),
      prisma.reviewAssignment.count({
        where: { status: { in: [AssignmentStatus.ACCEPTED, AssignmentStatus.IN_PROGRESS] } },
      }),
      prisma.reviewAssignment.count({ where: { status: AssignmentStatus.INVITED } }),
      prisma.reviewAssignment.count({
        where: {
          status: { in: [AssignmentStatus.ACCEPTED, AssignmentStatus.IN_PROGRESS] },
          deadlineAt: { lt: now },
        },
      }),
      prisma.paper.count({
        where: { submittedAt: { gte: since }, submissionTarget: SubmissionTarget.JOURNAL },
      }),
      // decisions that followed review; direct acceptances show up in the publication split
      prisma.editorialDecision.count({
        where: { renderedAt: { gte: since }, basis: DecisionBasis.PEER_REVIEW },
      }),
      publishedCounts({ gte: since }),
      prisma.$queryRaw<Array<{ avg_days: number | null }>>`
        SELECT AVG(EXTRACT(EPOCH FROM (d.first_decision - p."submittedAt")) / 86400.0)::float AS avg_days
        FROM (SELECT "paperId", MIN("renderedAt") AS first_decision FROM "EditorialDecision" GROUP BY "paperId") d
        JOIN "Paper" p ON p.id = d."paperId"
        WHERE p."submittedAt" IS NOT NULL AND p."reviewPath" = 'PEER_REVIEWED'
      `,
      prisma.editorialDecision.groupBy({
        by: ['decisionType'],
        where: {
          isCurrent: true,
          decisionType: { in: ['ACCEPT', 'REJECT'] },
          basis: DecisionBasis.PEER_REVIEW,
          paper: { reviewPath: ReviewPath.PEER_REVIEWED },
        },
        _count: { _all: true },
      }),
      prisma.auditLog.findMany({
        where: { action: { notIn: ['MANUSCRIPT_DOWNLOADED', 'REVIEW_STARTED', 'USER_LOGIN'] } },
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: { user: { select: { id: true, email: true, role: true } } },
      }),
    ]);

    const statusCounts: AdminOverviewDTO['statusCounts'] = {};
    for (const row of statusRows) statusCounts[row.status] = row._count._all;
    const count = (s: PaperStatus) => statusCounts[s] ?? 0;

    const accepted = decisionMix.find((d) => d.decisionType === 'ACCEPT')?._count._all ?? 0;
    const rejected = decisionMix.find((d) => d.decisionType === 'REJECT')?._count._all ?? 0;
    const avg = avgRows[0]?.avg_days;

    return {
      statusCounts,
      queues: {
        awaitingScreening: count('SUBMITTED') + count('ADMIN_SCREENING'),
        awaitingAssignment: count('AWAITING_REVIEWER_ASSIGNMENT'),
        underReview: count('UNDER_REVIEW'),
        decisionPending: count('DECISION_PENDING') + count('REVIEWS_COMPLETED'),
        revisionRequired: count('REVISION_REQUIRED'),
        revisionSubmitted: count('REVISION_SUBMITTED'),
        acceptedAwaitingProduction: count('ACCEPTED'),
        paidAwaitingPublication: count('PAID_AWAITING_PUBLICATION'),
        inProduction: count('IN_PRODUCTION'),
        withdrawalRequests: count('WITHDRAWAL_REQUESTED'),
      },
      reviewers: {
        totalEvaluators: evaluators,
        activeAssignments: active,
        pendingInvitations: invited,
        overdueReviews: overdue,
      },
      throughput: {
        submittedLast30Days: submitted30,
        decisionsLast30Days: decisions30,
        publishedLast30Days: published30.peerReviewed + published30.editorialDirect,
        publishedDirectLast30Days: published30.editorialDirect,
      },
      avgDaysToFirstDecision: avg == null ? null : Math.round(avg * 10) / 10,
      acceptanceRate:
        accepted + rejected === 0
          ? null
          : Math.round((accepted / (accepted + rejected)) * 1000) / 10,
      recentActivity: recent.map(toAuditDTO),
    };
  }
}
