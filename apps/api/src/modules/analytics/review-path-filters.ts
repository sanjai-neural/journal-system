import { Prisma, ReviewPath } from '@prisma/client';
import { prisma } from '../../db/client.js';

/**
 * Editorial direct publications were not peer reviewed, so they enter no review, decision-time or acceptance
 * statistic. These are the filters every such query uses; publications are counted by path, side by side.
 *
 * A CONFERENCE paper also defaults to reviewPath PEER_REVIEWED (it has no decision yet to set otherwise), so
 * `submissionTarget = 'JOURNAL'` is included here too: without it, a conference paper's screening would be
 * counted in journal analytics (AGENTS.md §3.4). Every query using PEER_PAPER/PEER_ASSIGNMENT also joins
 * through ReviewRound or EditorialDecision, which a conference paper can never have in this phase — so this
 * is the one place the filter is load-bearing rather than belt-and-braces (the editorial-screening-turnaround
 * query in analytics-dashboard.service.ts, which has no such join).
 */
export const PEER_PAPER = Prisma.sql`p."reviewPath" = 'PEER_REVIEWED' AND p."submissionTarget" = 'JOURNAL'`;

/** Keeps only assignments `a` whose paper is on the peer-reviewed journal path. */
export const PEER_ASSIGNMENT = Prisma.sql`
  JOIN "ReviewRound" pr ON pr.id = a."reviewRoundId"
  JOIN "Paper" pp ON pp.id = pr."paperId" AND pp."reviewPath" = 'PEER_REVIEWED' AND pp."submissionTarget" = 'JOURNAL'`;

export async function publishedCounts(
  publishedAt: Prisma.DateTimeNullableFilter,
): Promise<{ peerReviewed: number; editorialDirect: number }> {
  const count = (reviewPath: ReviewPath) =>
    prisma.publication.count({ where: { publishedAt, paper: { reviewPath } } });
  const [peerReviewed, editorialDirect] = await Promise.all([
    count(ReviewPath.PEER_REVIEWED),
    count(ReviewPath.EDITORIAL_DIRECT),
  ]);
  return { peerReviewed, editorialDirect };
}
