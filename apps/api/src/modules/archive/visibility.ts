import { IssueStatus, type Prisma } from '@prisma/client';

/**
 * THE visibility rule of the public archive. Every public query, feed, sitemap, citation, crawler page and file download
 * goes through this module; nothing else decides what the public may see.
 *
 *  - A RELEASED ISSUE has a release date and is RELEASED, or was CLOSED after release. (A closed issue that was never
 *    released has no release date and stays invisible.)
 *  - A PUBLIC RECORD is published AND (Online First OR in a released issue).
 *  - A LIVE ARTICLE is a public record that is not retracted. A retracted article stays public as a notice (owner's
 *    decision, docs/ARCHIVE_SETTINGS_DESIGN.md): it keeps its citation record, loses its full text, and is left out of
 *    the feed, the sitemap and the search-engine tags.
 *  - Placement (volume, issue, pages) of an Online First article waiting in an UNRELEASED issue is draft data and is
 *    never shown.
 */
const RELEASED_STATUSES: IssueStatus[] = [IssueStatus.RELEASED, IssueStatus.CLOSED];

export const releasedIssueWhere = (): Prisma.IssueWhereInput => ({
  releasedAt: { not: null },
  status: { in: RELEASED_STATUSES },
});

export const publicRecordWhere = (): Prisma.PublicationWhereInput => ({
  publishedAt: { not: null },
  OR: [{ isOnlineFirst: true }, { issue: { is: releasedIssueWhere() } }],
});

export const liveArticleWhere = (): Prisma.PublicationWhereInput => ({
  AND: [publicRecordWhere(), { isUnpublished: false }],
});

interface IssueState {
  status: IssueStatus;
  releasedAt: Date | null;
}

export const isIssueReleased = (issue: IssueState | null | undefined): boolean =>
  Boolean(issue && issue.releasedAt !== null && RELEASED_STATUSES.includes(issue.status));

interface PublicationState {
  publishedAt: Date | null;
  isUnpublished: boolean;
  isOnlineFirst: boolean;
  issue?: IssueState | null;
}

export const isPublicRecord = (p: PublicationState): boolean =>
  p.publishedAt !== null && (p.isOnlineFirst || isIssueReleased(p.issue));

export const isLiveArticle = (p: PublicationState): boolean =>
  isPublicRecord(p) && !p.isUnpublished;
