import type { PaperStatus } from './enums.js';
import type { PublicArticleSummaryDTO } from './publications.js';

export type PublicationFrequency =
  'MONTHLY' | 'BIMONTHLY' | 'QUARTERLY' | 'SEMIANNUAL' | 'ANNUAL' | 'CONTINUOUS';
export type VolumeStatus = 'DRAFT' | 'OPEN' | 'CLOSED';
export type IssueStatus = 'DRAFT' | 'OPEN' | 'SCHEDULED' | 'RELEASED' | 'CLOSED';

export interface JournalDetailsFields {
  journalName: string;
  shortName: string | null;
  printIssn: string | null;
  onlineIssn: string | null;
  publisher: string | null;
  doiPrefix: string | null;
  publicationFrequency: PublicationFrequency | null;
  /** Information only: nothing enforces it. */
  issuesPerVolumeHint: number | null;
  licenseName: string | null;
  licenseUrl: string | null;
  contactEmail: string | null;
}

export interface JournalSettingsDTO extends JournalDetailsFields {
  version: number;
  updatedAt: string;
  updatedByName: string | null;
  /** Whether this server releases scheduled issues by itself. */
  releaseSchedulerEnabled: boolean;
  /** Multi-journal support (AGENTS.md §3.6, chunk 3): which journal this is, for the picker. */
  journalId: string;
  journalSlug: string;
  isDefault: boolean;
}

export type UpdateJournalSettingsPayload = JournalDetailsFields & {
  expectedVersion: number;
  /** Omitted (or the default journal's id): edits the default journal, same as before chunk 3. */
  journalId?: string;
};

/** Multi-journal support (AGENTS.md §3.6): the minimal public journal list. */
export interface PublicJournalSummaryDTO {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  status: 'ACTIVE' | 'ARCHIVED';
}

export interface VolumeDTO {
  id: string;
  number: number;
  year: number;
  title: string | null;
  status: VolumeStatus;
  version: number;
  issueCount: number;
  articleCount: number;
  /** A released issue makes the number and year part of citations: they can no longer change. */
  hasReleasedIssue: boolean;
}

export interface CreateVolumePayload {
  number: number;
  year: number;
  title?: string | null;
  status?: 'DRAFT' | 'OPEN';
}
export type UpdateVolumePayload = Partial<CreateVolumePayload> & { expectedVersion: number };

export interface IssueSummaryDTO {
  id: string;
  volumeId: string;
  volumeNumber: number;
  volumeYear: number;
  number: number;
  title: string | null;
  status: IssueStatus;
  isSpecialIssue: boolean;
  plannedReleaseAt: string | null;
  scheduledReleaseAt: string | null;
  releasedAt: string | null;
  /** Why the last scheduled release did not happen. */
  releaseFailureReason: string | null;
  articleCount: number;
  version: number;
}

export interface IssueArticleDTO {
  publicationId: string;
  paperId: string;
  paperCode: string;
  title: string;
  authorsLabel: string;
  paperStatus: PaperStatus;
  position: number;
  doi: string | null;
  articleNumber: string | null;
  startPage: number | null;
  endPage: number | null;
  hasCameraReadyFile: boolean;
  cameraReadyPageCount: number | null;
  publishedAt: string | null;
  isOnlineFirst: boolean;
  isRetracted: boolean;
}

/** One reason an issue cannot be released (or scheduled) yet. */
export interface ReleaseBlockerDTO {
  code:
    | 'ISSUE_NOT_OPEN'
    | 'VOLUME_CLOSED'
    | 'NO_ARTICLES'
    | 'PAPER_NOT_IN_PRODUCTION'
    | 'MISSING_PUBLICATION_EVIDENCE'
    | 'MISSING_CAMERA_READY'
    | 'MISSING_PAGE_RANGE'
    | 'INVALID_PAGE_RANGE'
    | 'OVERLAPPING_PAGES'
    | 'DUPLICATE_ARTICLE_NUMBER'
    | 'INVALID_DOI';
  message: string;
  publicationId: string | null;
}

export interface ReleaseEmailSummaryDTO {
  sent: number;
  pending: number;
  failed: number;
}

export interface IssueDetailDTO extends IssueSummaryDTO {
  description: string | null;
  guestEditors: string | null;
  editorialNote: string | null;
  hasCover: boolean;
  volumeStatus: VolumeStatus;
  /** Whether articles can be added, removed, reordered or repaged right now. */
  contentsEditable: boolean;
  articles: IssueArticleDTO[];
  /** What the release gate says today (empty = it can be released or scheduled). Not computed after release. */
  blockers: ReleaseBlockerDTO[];
  releaseEmails: ReleaseEmailSummaryDTO | null;
}

export interface CreateIssuePayload {
  volumeId: string;
  number: number;
  title?: string | null;
  description?: string | null;
  plannedReleaseAt?: string | null;
  isSpecialIssue?: boolean;
  guestEditors?: string | null;
  editorialNote?: string | null;
}
export type UpdateIssuePayload = Partial<Omit<CreateIssuePayload, 'volumeId'>> & {
  expectedVersion: number;
};

/** A paper that can be put into an issue. */
export interface UnassignedPaperDTO {
  paperId: string;
  paperCode: string;
  title: string;
  authorsLabel: string;
  paperStatus: PaperStatus;
  publicationId: string | null;
  hasCameraReadyFile: boolean;
  isOnlineFirst: boolean;
}

export interface PageRangeRowDTO {
  publicationId: string;
  paperCode: string;
  title: string;
  position: number;
  pageCount: number | null;
  current: { startPage: number | null; endPage: number | null };
  /** Null when it cannot be computed (a page count earlier in the order, or this one, is unknown). */
  proposed: { startPage: number; endPage: number } | null;
  problem: string | null;
}

export interface PageRangePreviewDTO {
  firstPage: number;
  rows: PageRangeRowDTO[];
  /** Overlaps among the pages stored NOW. They are reported, never silently changed. */
  currentOverlaps: string[];
  canApply: boolean;
}

// ---- Public archive: issues ----

export interface PublicIssueSummaryDTO {
  id: string;
  volume: number;
  volumeYear: number;
  issue: number;
  title: string | null;
  description: string | null;
  isSpecialIssue: boolean;
  guestEditors: string | null;
  hasCover: boolean;
  releasedAt: string;
  articleCount: number;
}

/** An article in a table of contents. `publishedAt` is null only in the editors' preview of an unreleased issue. */
export type IssueTocArticleDTO = Omit<PublicArticleSummaryDTO, 'publishedAt'> & {
  publishedAt: string | null;
};

export interface PublicIssueDetailDTO extends Omit<PublicIssueSummaryDTO, 'releasedAt'> {
  /** Null only in the editors' preview of an unreleased issue. */
  releasedAt: string | null;
  editorialNote: string | null;
  articles: IssueTocArticleDTO[];
  retractedCount: number;
}
