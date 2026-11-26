import type { Prisma } from '@prisma/client';
import type { PublicIssueDetailDTO, PublicIssueSummaryDTO } from '@journal/shared-types';
import { publicArticleSelect, toTocArticle } from './public-view.js';

/** What a public issue is made of. Used by the public routes and, identically, by the editors' preview. */
export const publicIssueSelect = {
  id: true,
  number: true,
  title: true,
  description: true,
  isSpecialIssue: true,
  guestEditors: true,
  editorialNote: true,
  coverImageKey: true,
  releasedAt: true,
  status: true,
  volume: { select: { number: true, year: true } },
  publications: { orderBy: { orderInIssue: 'asc' }, select: publicArticleSelect },
} satisfies Prisma.IssueSelect;

export type PublicIssueRecord = Prisma.IssueGetPayload<{ select: typeof publicIssueSelect }>;

export const toPublicIssueSummary = (
  issue: PublicIssueRecord,
  articleCount: number,
): Omit<PublicIssueSummaryDTO, 'releasedAt'> & { releasedAt: string | null } => ({
  id: issue.id,
  volume: issue.volume.number,
  volumeYear: issue.volume.year,
  issue: issue.number,
  title: issue.title,
  description: issue.description,
  isSpecialIssue: issue.isSpecialIssue,
  guestEditors: issue.isSpecialIssue ? issue.guestEditors : null,
  hasCover: Boolean(issue.coverImageKey),
  releasedAt: issue.releasedAt?.toISOString() ?? null,
  articleCount,
});

/**
 * The table of contents. For the public, `publications` must already be filtered to public records; the editors'
 * preview passes every article and `asReleased`, so it shows exactly what release will publish.
 */
export function toPublicIssueDetail(
  issue: PublicIssueRecord,
  asReleased = false,
): PublicIssueDetailDTO {
  return {
    ...toPublicIssueSummary(issue, issue.publications.length),
    editorialNote: issue.editorialNote,
    articles: issue.publications.map((p) => toTocArticle(p, asReleased)),
    retractedCount: issue.publications.filter((p) => p.isUnpublished).length,
  };
}
