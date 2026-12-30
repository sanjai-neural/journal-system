import type { Prisma } from '@prisma/client';
import type { PublicArticleSummaryDTO, IssueTocArticleDTO } from '@journal/shared-types';
import { isIssueReleased } from './visibility.js';
import { reviewNoticeFor } from '../publications/review-notice.js';

/**
 * Only fields safe for the public are ever selected: no e-mail addresses, no account ids, no storage keys, no workflow
 * state. The issue is selected with its release state so that unreleased placement can be withheld.
 */
export const publicArticleSelect = {
  id: true,
  doi: true,
  articleNumber: true,
  startPage: true,
  endPage: true,
  orderInIssue: true,
  isOnlineFirst: true,
  publishedAt: true,
  isUnpublished: true,
  unpublishReason: true,
  unpublishedAt: true,
  cameraReadyFileKey: true,
  issueId: true,
  issue: {
    select: {
      id: true,
      number: true,
      status: true,
      releasedAt: true,
      volume: { select: { number: true, year: true } },
    },
  },
  paper: {
    select: {
      title: true,
      abstract: true,
      keywords: true,
      subjectCategory: true,
      subjectCategoryRef: { select: { name: true } },
      // the article's own journal (AGENTS.md §3.6) — citation tags and the landing page read THIS, never a
      // global call, so an article always carries its own journal's identity regardless of which journal's
      // URL it is reached through.
      journalId: true,
      // shown only as the public notice of a direct publication
      reviewPath: true,
      authors: {
        orderBy: { authorOrder: 'asc' },
        select: { firstName: true, lastName: true, affiliation: true, orcid: true },
      },
    },
  },
} satisfies Prisma.PublicationSelect;

export type PublicArticleRecord = Prisma.PublicationGetPayload<{
  select: typeof publicArticleSelect;
}>;

export interface Placement {
  issueId: string | null;
  volume: number | null;
  issue: number | null;
  year: number | null;
  startPage: number | null;
  endPage: number | null;
}

/**
 * What the public may know about where an article sits. `asReleased` is only for the editors' preview, which shows an
 * unreleased issue as it will look.
 */
export function placementOf(p: PublicArticleRecord, asReleased = false): Placement {
  if (p.issue && (asReleased || isIssueReleased(p.issue))) {
    return {
      issueId: p.issue.id,
      volume: p.issue.volume.number,
      issue: p.issue.number,
      year: p.issue.volume.year,
      startPage: p.startPage,
      endPage: p.endPage,
    };
  }
  // waiting in an unreleased issue: its volume, issue AND page range are the editors' draft
  const hidden = Boolean(p.issueId);
  return {
    issueId: null,
    volume: null,
    issue: null,
    year: null,
    startPage: hidden ? null : p.startPage,
    endPage: hidden ? null : p.endPage,
  };
}

export function toTocArticle(p: PublicArticleRecord, asReleased = false): IssueTocArticleDTO {
  const place = placementOf(p, asReleased);
  return {
    id: p.id,
    title: p.paper.title,
    abstract: p.paper.abstract,
    authors: p.paper.authors.map((a) => ({
      name: `${a.firstName} ${a.lastName}`.trim(),
      affiliation: a.affiliation,
      orcid: a.orcid,
    })),
    keywords: p.paper.keywords,
    // Only a JOURNAL paper can be published in this phase; CHECK "chk_paper_subject_required_for_journal"
    // guarantees subjectCategory or subjectCategoryId is set — prefer the structured name when present.
    subjectCategory: p.paper.subjectCategoryRef?.name ?? p.paper.subjectCategory!,
    doi: p.doi,
    volume: place.volume,
    issue: place.issue,
    articleNumber: p.articleNumber,
    startPage: place.startPage,
    endPage: place.endPage,
    publishedAt: p.publishedAt?.toISOString() ?? null,
    reviewNotice: reviewNoticeFor(p.paper.reviewPath),
    isRetracted: p.isUnpublished,
    // an article is "Online First" only while it has no released issue to belong to
    isOnlineFirst: p.isOnlineFirst && place.issueId === null,
    issueId: place.issueId,
  };
}

/** A public record always has a publication date. */
export const toPublicSummary = (p: PublicArticleRecord): PublicArticleSummaryDTO => ({
  ...toTocArticle(p),
  publishedAt: p.publishedAt!.toISOString(),
});
