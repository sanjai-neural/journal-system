import type { Prisma } from '@prisma/client';

/**
 * Effective deadline for one author on one conference (docs/CONFERENCE_DESIGN.md §0.E): the latest of the base
 * deadline and any matching, non-revoked extension (conference-wide, authorUserId null, or this author's own).
 * The boundary is inclusive: `now <= effective` passes.
 */
export async function effectiveSubmissionDeadline(
  tx: Prisma.TransactionClient,
  conferenceId: string,
  baseDeadline: Date,
  authorUserId: string,
): Promise<Date> {
  const extensions = await tx.conferenceDeadlineExtension.findMany({
    where: {
      conferenceId,
      revokedAt: null,
      OR: [{ authorUserId }, { authorUserId: null }],
    },
    select: { newSubmissionDeadline: true },
    orderBy: { newSubmissionDeadline: 'desc' },
    take: 1,
  });
  const extended = extensions[0]?.newSubmissionDeadline ?? null;
  return extended && extended > baseDeadline ? extended : baseDeadline;
}

export function isWithinDeadline(now: Date, effective: Date): boolean {
  return now <= effective;
}
