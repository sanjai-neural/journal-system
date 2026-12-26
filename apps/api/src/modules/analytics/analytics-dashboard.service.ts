import {
  AssignmentStatus,
  DecisionBasis,
  PaperStatus,
  Prisma,
  ReviewPath,
  SubmissionTarget,
  UserRole,
} from '@prisma/client';
import { z } from 'zod';
import type {
  AnalyticsDashboardDTO,
  DurationStatDTO,
  TurnaroundStageDTO,
  TurnaroundStageKey,
} from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { addDays } from '../../utils/dates.js';
import { WORKLOAD_ASSIGNMENT_STATUSES } from '../assignments/review-round.service.js';
import { PEER_ASSIGNMENT, PEER_PAPER, publishedCounts } from './review-path-filters.js';

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const analyticsDashboardQuery = z
  .object({
    from: DATE.optional(),
    to: DATE.optional(),
    granularity: z.enum(['week', 'month']).optional(),
  })
  .strict();
export type AnalyticsDashboardQuery = z.infer<typeof analyticsDashboardQuery>;

const MAX_RANGE_DAYS = 1096; // three years
const DAY_MS = 86_400_000;
const round1 = (n: number): number => Math.round(n * 10) / 10;

const utcDay = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);
const isoDay = (d: Date): string => d.toISOString().slice(0, 10);

/** Start of the week (Monday) or month containing `d`, in UTC: the same buckets PostgreSQL's date_trunc produces. */
function periodStart(d: Date, granularity: 'week' | 'month'): Date {
  if (granularity === 'month') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow));
}

function nextPeriod(d: Date, granularity: 'week' | 'month'): Date {
  return granularity === 'month'
    ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
    : new Date(d.getTime() + 7 * DAY_MS);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const labelFor = (d: Date, granularity: 'week' | 'month'): string =>
  granularity === 'month'
    ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
    : `Week of ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

interface StatRow {
  n: number;
  median: number | null;
  mean: number | null;
  p90: number | null;
}

const EMPTY_STAT: DurationStatDTO = { n: 0, medianDays: null, meanDays: null, p90Days: null };

/**
 * Management analytics computed live from the database. Rules: real data only (a figure with no cases behind it is
 * `null`, never zero), every statistic reports its sample size, and nothing here names a person: the payload carries
 * counts and durations only, so it shows no more than the existing administrator screens do.
 */
export class AnalyticsDashboardService {
  /** Statistics over a query that returns one numeric column `days` per case. Negative durations (clock anomalies) are dropped. */
  private static async stat(cases: Prisma.Sql): Promise<DurationStatDTO> {
    const rows = await prisma.$queryRaw<StatRow[]>(Prisma.sql`
      SELECT COUNT(*)::int AS n,
             (percentile_cont(0.5) WITHIN GROUP (ORDER BY days))::float AS median,
             AVG(days)::float AS mean,
             (percentile_cont(0.9) WITHIN GROUP (ORDER BY days))::float AS p90
      FROM (${cases}) AS cases WHERE days >= 0`);
    const row = rows[0];
    if (!row || row.n === 0) return { ...EMPTY_STAT };
    return {
      n: row.n,
      medianDays: row.median === null ? null : round1(row.median),
      meanDays: row.mean === null ? null : round1(row.mean),
      p90Days: row.p90 === null ? null : round1(row.p90),
    };
  }

  public static resolveRange(query: AnalyticsDashboardQuery, now = new Date()) {
    const to = query.to ? utcDay(query.to) : utcDay(isoDay(now));
    const from = query.from
      ? utcDay(query.from)
      : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - 11, 1)); // twelve calendar months by default
    if (from > to) throw new AppError('"from" must not be after "to".', 400, 'VALIDATION_ERROR');
    const days = Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1;
    if (days > MAX_RANGE_DAYS) {
      throw new AppError('The range may cover at most three years.', 400, 'VALIDATION_ERROR');
    }
    const granularity = query.granularity ?? (days > 120 ? 'month' : 'week');
    return { from, to, toExclusive: new Date(to.getTime() + DAY_MS), granularity } as const;
  }

  public static async dashboard(
    query: AnalyticsDashboardQuery,
    now = new Date(),
  ): Promise<AnalyticsDashboardDTO> {
    const { from, to, toExclusive, granularity } = this.resolveRange(query, now);
    const inWindow = (column: Prisma.Sql) =>
      Prisma.sql`${column} >= ${from} AND ${column} < ${toExclusive}`;
    const days = (end: Prisma.Sql, start: Prisma.Sql) =>
      Prisma.sql`EXTRACT(EPOCH FROM (${end} - ${start})) / 86400.0`;

    // ---- stages: each runs between two recorded moments and is attributed to the window its END falls in ------------
    const stageQueries: Array<{
      key: TurnaroundStageKey;
      label: string;
      description: string;
      sql: Prisma.Sql;
    }> = [
      {
        key: 'SCREENING',
        label: 'Editorial screening',
        description:
          'Submission to the editor’s screening decision (sent to review, or desk-rejected)',
        sql: Prisma.sql`
          SELECT ${days(Prisma.sql`s.at`, Prisma.sql`p."submittedAt"`)} AS days
          FROM "Paper" p
          JOIN LATERAL (
            SELECT MIN(a."createdAt") AS at FROM "AuditLog" a
            WHERE a."entityType" = 'Paper' AND a."entityId" = p.id AND a.action = 'PAPER_STATUS_CHANGED'
              AND a.details->>'to' IN ('AWAITING_REVIEWER_ASSIGNMENT', 'DESK_REJECTED')
          ) s ON s.at IS NOT NULL
          WHERE p."submittedAt" IS NOT NULL AND ${PEER_PAPER} AND ${inWindow(Prisma.sql`s.at`)}`,
      },
      {
        key: 'REVIEWER_RECRUITMENT',
        label: 'Finding reviewers',
        description: 'First invitation of a round to both reviewers having accepted',
        sql: Prisma.sql`
          SELECT ${days(Prisma.sql`rr."startedAt"`, Prisma.sql`i.first_invited`)} AS days
          FROM "ReviewRound" rr
          JOIN "Paper" p ON p.id = rr."paperId" AND ${PEER_PAPER}
          JOIN (SELECT "reviewRoundId", MIN("invitedAt") AS first_invited FROM "ReviewAssignment" GROUP BY "reviewRoundId") i
            ON i."reviewRoundId" = rr.id
          WHERE rr."startedAt" IS NOT NULL AND rr."isEditorOnly" = false AND ${inWindow(Prisma.sql`rr."startedAt"`)}`,
      },
      {
        key: 'PEER_REVIEW',
        label: 'Peer review',
        description: 'Both reviewers accepted to both reviews submitted',
        sql: Prisma.sql`
          SELECT ${days(Prisma.sql`rr."completedAt"`, Prisma.sql`rr."startedAt"`)} AS days
          FROM "ReviewRound" rr
          JOIN "Paper" p ON p.id = rr."paperId" AND ${PEER_PAPER}
          WHERE rr."startedAt" IS NOT NULL AND rr."completedAt" IS NOT NULL AND rr."isEditorOnly" = false
            AND ${inWindow(Prisma.sql`rr."completedAt"`)}`,
      },
      {
        key: 'EDITORIAL_DECISION',
        label: 'Editorial decision',
        description: 'Reviews complete to the editor’s decision',
        sql: Prisma.sql`
          SELECT ${days(Prisma.sql`d.first_decision`, Prisma.sql`rr."completedAt"`)} AS days
          FROM "ReviewRound" rr
          JOIN "Paper" p ON p.id = rr."paperId" AND ${PEER_PAPER}
          JOIN (SELECT "reviewRoundId", MIN("renderedAt") AS first_decision FROM "EditorialDecision" GROUP BY "reviewRoundId") d
            ON d."reviewRoundId" = rr.id
          WHERE rr."completedAt" IS NOT NULL AND rr."isEditorOnly" = false AND ${inWindow(Prisma.sql`d.first_decision`)}`,
      },
      {
        key: 'AUTHOR_REVISION',
        label: 'Author revision',
        description: 'Revision requested to the revised version being submitted',
        sql: Prisma.sql`
          SELECT ${days(Prisma.sql`v.at`, Prisma.sql`d."renderedAt"`)} AS days
          FROM "EditorialDecision" d
          JOIN "Paper" p ON p.id = d."paperId" AND ${PEER_PAPER}
          JOIN LATERAL (
            SELECT MIN(pv."createdAt") AS at FROM "PaperVersion" pv
            WHERE pv."paperId" = d."paperId" AND pv."createdAt" > d."renderedAt"
          ) v ON v.at IS NOT NULL
          WHERE d."decisionType" IN ('MINOR_REVISION', 'MAJOR_REVISION') AND d."isOverride" = false
            AND ${inWindow(Prisma.sql`v.at`)}`,
      },
      {
        key: 'END_TO_END',
        label: 'Submission to first decision',
        description: 'Submission to the first editorial decision',
        sql: Prisma.sql`
          SELECT ${days(Prisma.sql`d.first_decision`, Prisma.sql`p."submittedAt"`)} AS days
          FROM "Paper" p
          JOIN (SELECT "paperId", MIN("renderedAt") AS first_decision FROM "EditorialDecision" GROUP BY "paperId") d
            ON d."paperId" = p.id
          WHERE p."submittedAt" IS NOT NULL AND ${PEER_PAPER} AND ${inWindow(Prisma.sql`d.first_decision`)}`,
      },
    ];

    const [
      stageStats,
      reviewTurnaround,
      responseTime,
      onTimeRows,
      submissionRows,
      cohortRows,
      decisionRows,
      loadRows,
      openByEvaluator,
      overdueRows,
      unanswered,
      directSubmitted,
      publishedByPath,
    ] = await Promise.all([
      Promise.all(stageQueries.map((s) => this.stat(s.sql))),
      this.stat(Prisma.sql`
        SELECT ${days(Prisma.sql`r."submittedAt"`, Prisma.sql`a."invitedAt"`)} AS days
        FROM "Review" r JOIN "ReviewAssignment" a ON a.id = r."assignmentId" ${PEER_ASSIGNMENT}
        WHERE ${inWindow(Prisma.sql`r."submittedAt"`)}`),
      this.stat(Prisma.sql`
        SELECT ${days(Prisma.sql`a."respondedAt"`, Prisma.sql`a."invitedAt"`)} AS days
        FROM "ReviewAssignment" a ${PEER_ASSIGNMENT}
        WHERE a."respondedAt" IS NOT NULL AND ${inWindow(Prisma.sql`a."respondedAt"`)}`),
      prisma.$queryRaw<Array<{ n: number; on_time: number }>>(Prisma.sql`
        SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE r."submittedAt" <= a."deadlineAt")::int AS on_time
        FROM "Review" r JOIN "ReviewAssignment" a ON a.id = r."assignmentId" ${PEER_ASSIGNMENT}
        WHERE ${inWindow(Prisma.sql`r."submittedAt"`)}`),
      prisma.$queryRaw<Array<{ period: Date; n: number }>>(Prisma.sql`
        SELECT date_trunc(${granularity}, p."submittedAt" AT TIME ZONE 'UTC') AS period, COUNT(*)::int AS n
        FROM "Paper" p
        WHERE p."submittedAt" IS NOT NULL AND p."submissionTarget" = 'JOURNAL'
          AND ${inWindow(Prisma.sql`p."submittedAt"`)}
        GROUP BY 1`),
      prisma.paper.groupBy({
        by: ['status'],
        where: {
          submittedAt: { gte: from, lt: toExclusive },
          reviewPath: ReviewPath.PEER_REVIEWED,
          submissionTarget: SubmissionTarget.JOURNAL,
        },
        _count: { _all: true },
      }),
      prisma.editorialDecision.groupBy({
        by: ['decisionType'],
        where: {
          isCurrent: true,
          renderedAt: { gte: from, lt: toExclusive },
          basis: DecisionBasis.PEER_REVIEW,
          paper: { reviewPath: ReviewPath.PEER_REVIEWED },
        },
        _count: { _all: true },
      }),
      prisma.user.findMany({
        where: { role: UserRole.EVALUATOR, isActive: true },
        select: {
          id: true,
          evaluatorExpertise: { select: { isAvailable: true, maxActiveReviews: true } },
        },
      }),
      prisma.reviewAssignment.groupBy({
        by: ['evaluatorId'],
        where: { status: { in: [...WORKLOAD_ASSIGNMENT_STATUSES] } },
        _count: { _all: true },
      }),
      prisma.reviewAssignment.findMany({
        where: {
          status: { in: [AssignmentStatus.ACCEPTED, AssignmentStatus.IN_PROGRESS] },
          deadlineAt: { lt: now },
        },
        select: { deadlineAt: true },
      }),
      prisma.reviewAssignment.count({
        where: { status: AssignmentStatus.INVITED, invitedAt: { lt: addDays(now, -7) } },
      }),
      prisma.paper.count({
        where: {
          submittedAt: { gte: from, lt: toExclusive },
          reviewPath: ReviewPath.EDITORIAL_DIRECT,
        },
      }),
      publishedCounts({ gte: from, lt: toExclusive }),
    ]);

    // ---- submissions over time (every period in the range, zero where nothing was submitted) -----------------------
    const counts = new Map(submissionRows.map((r) => [isoDay(r.period), r.n]));
    const submissionsOverTime: AnalyticsDashboardDTO['submissionsOverTime'] = [];
    for (let p = periodStart(from, granularity); p <= to; p = nextPeriod(p, granularity)) {
      submissionsOverTime.push({
        periodStart: isoDay(p),
        label: labelFor(p, granularity),
        count: counts.get(isoDay(p)) ?? 0,
      });
    }

    // ---- outcomes of the papers submitted in the range ---------------------------------------------------------------
    const by = (...statuses: PaperStatus[]) =>
      cohortRows
        .filter((r) => statuses.includes(r.status))
        .reduce((sum, r) => sum + r._count._all, 0);
    // the cohort rows hold peer-reviewed papers only; direct ones are counted apart and enter no rate
    const peerSubmitted = cohortRows.reduce((sum, r) => sum + r._count._all, 0);
    const submitted = peerSubmitted + directSubmitted;
    const accepted = by(
      PaperStatus.ACCEPTED,
      PaperStatus.PAID_AWAITING_PUBLICATION,
      PaperStatus.IN_PRODUCTION,
      PaperStatus.PUBLISHED,
    );
    const rejected = by(PaperStatus.REJECTED);
    const deskRejected = by(PaperStatus.DESK_REJECTED);
    const withdrawn = by(PaperStatus.WITHDRAWN);
    const inRevision = by(PaperStatus.REVISION_REQUIRED, PaperStatus.REVISION_SUBMITTED);
    const decided = accepted + rejected + deskRejected;
    const rate = (n: number): number | null => (decided === 0 ? null : round1((n / decided) * 100));

    const decisionCount = (type: string) =>
      decisionRows.find((r) => r.decisionType === type)?._count._all ?? 0;
    const decisions = {
      ACCEPT: decisionCount('ACCEPT'),
      MINOR_REVISION: decisionCount('MINOR_REVISION'),
      MAJOR_REVISION: decisionCount('MAJOR_REVISION'),
      REJECT: decisionCount('REJECT'),
      total: decisionRows.reduce((sum, r) => sum + r._count._all, 0),
    };

    // ---- reviewer load today ---------------------------------------------------------------------------------------
    const open = new Map(openByEvaluator.map((r) => [r.evaluatorId, r._count._all]));
    let available = 0;
    let atCapacity = 0;
    let unavailable = 0;
    let capacity = 0;
    let openAssignments = 0;
    const buckets = [0, 0, 0, 0]; // 0, 1, 2, 3 or more open assignments
    for (const e of loadRows) {
      const load = open.get(e.id) ?? 0;
      const max = e.evaluatorExpertise?.maxActiveReviews ?? 0;
      const isAvailable = e.evaluatorExpertise?.isAvailable ?? false;
      openAssignments += load;
      buckets[Math.min(load, 3)] += 1;
      if (!isAvailable) {
        unavailable += 1;
        continue;
      }
      available += 1;
      capacity += max;
      if (load >= max) atCapacity += 1;
    }
    const availableLoad = loadRows.reduce(
      (sum, e) => sum + (e.evaluatorExpertise?.isAvailable ? (open.get(e.id) ?? 0) : 0),
      0,
    );

    // ---- overdue reviews, by how late ------------------------------------------------------------------------------
    const lateDays = overdueRows.map((r) =>
      Math.floor((now.getTime() - r.deadlineAt.getTime()) / DAY_MS),
    );
    const overdueBuckets = [
      { label: 'Up to 7 days late', count: lateDays.filter((d) => d <= 7).length },
      { label: '8 to 14 days late', count: lateDays.filter((d) => d > 7 && d <= 14).length },
      { label: 'More than 14 days late', count: lateDays.filter((d) => d > 14).length },
    ];

    const onTime = onTimeRows[0] ?? { n: 0, on_time: 0 };
    const turnaround: TurnaroundStageDTO[] = stageQueries.map((s, i) => ({
      key: s.key,
      label: s.label,
      description: s.description,
      ...stageStats[i],
    }));
    const hasData =
      submitted > 0 ||
      decisions.total > 0 ||
      publishedByPath.peerReviewed + publishedByPath.editorialDirect > 0 ||
      reviewTurnaround.n > 0 ||
      turnaround.some((s) => s.n > 0) ||
      submissionsOverTime.some((p) => p.count > 0);

    return {
      generatedAt: now.toISOString(),
      range: { from: isoDay(from), to: isoDay(to), granularity },
      hasData,
      submissionsOverTime,
      publications: publishedByPath,
      outcomes: {
        submitted,
        accepted,
        rejected,
        deskRejected,
        withdrawn,
        inRevision,
        editorialDirect: directSubmitted,
        inProgress: peerSubmitted - accepted - rejected - deskRejected - withdrawn - inRevision,
        decided,
        acceptanceRate: rate(accepted),
        rejectionRate: rate(rejected + deskRejected),
      },
      decisions,
      turnaround,
      reviewers: {
        turnaround: reviewTurnaround,
        responseTime,
        onTime: {
          n: onTime.n,
          rate: onTime.n === 0 ? null : round1((onTime.on_time / onTime.n) * 100),
        },
      },
      load: {
        evaluators: loadRows.length,
        available,
        atCapacity,
        unavailable,
        utilisation: capacity === 0 ? null : round1((availableLoad / capacity) * 100),
        openAssignments,
        byOpenCount: [
          { label: 'No open reviews', evaluators: buckets[0] },
          { label: '1 open review', evaluators: buckets[1] },
          { label: '2 open reviews', evaluators: buckets[2] },
          { label: '3 or more', evaluators: buckets[3] },
        ],
      },
      overdue: { total: lateDays.length, byAge: overdueBuckets, unansweredInvitations: unanswered },
    };
  }
}
