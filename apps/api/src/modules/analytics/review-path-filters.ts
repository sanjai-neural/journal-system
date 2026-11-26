import { Prisma, ReviewPath } from '@prisma/client';
import { prisma } from '../../db/client.js';

/**
 * Editorial direct publications were not peer reviewed, so they enter no review, decision-time or acceptance
 * statistic. These are the filters every such query uses; publications are counted by path, side by side.
 */
export const PEER_PAPER = Prisma.sql`p."reviewPath" = 'PEER_REVIEWED'`;

/** Keeps only assignments `a` whose paper is on the peer-reviewed path. */
export const PEER_ASSIGNMENT = Prisma.sql`
  JOIN "ReviewRound" pr ON pr.id = a."reviewRoundId"
  JOIN "Paper" pp ON pp.id = pr."paperId" AND pp."reviewPath" = 'PEER_REVIEWED'`;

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
