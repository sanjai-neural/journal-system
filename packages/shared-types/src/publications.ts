import type { ReviewPath } from './enums.js';
import { PaperStatus } from './enums.js';
import type { IssueStatus } from './archive.js';

export type PublicationState = 'IN_PRODUCTION' | 'PUBLISHED' | 'RETRACTED';

export interface PublicationDTO {
  id: string;
  paperId: string;
  paperCode: string;
  title: string;
  paperStatus: PaperStatus;
  reviewPath: ReviewPath;
  doi: string | null;
  /** The issue the article is placed in, if any. */
  issueId: string | null;
  issueStatus: IssueStatus | null;
  volume: number | null;
  issue: number | null;
  orderInIssue: number | null;
  isOnlineFirst: boolean;
  /** Whether anyone can see it in the public archive right now. */
  isPublic: boolean;
  articleNumber: string | null;
  startPage: number | null;
  endPage: number | null;
  hasCameraReadyFile: boolean;
  cameraReadyPageCount: number | null;
  /** Send it back as `expectedUpdatedAt` to refuse a save over someone else's change. */
  updatedAt: string;
  state: PublicationState;
  publishedAt: string | null;
  isUnpublished: boolean;
  unpublishReason: string | null;
  unpublishedAt: string | null;
  createdAt: string;
}

export interface CreatePublicationPayload {
  paperId: string;
  doi?: string | null;
  /** A draft or open issue. Left out or null: the paper waits in the unassigned queue. */
  issueId?: string | null;
  articleNumber?: string | null;
  startPage?: number | null;
  endPage?: number | null;
}

export type UpdatePublicationPayload = Partial<Omit<CreatePublicationPayload, 'paperId'>> & {
  expectedUpdatedAt?: string;
};

export interface ProductionQueueItemDTO {
  paperId: string;
  paperCode: string;
  title: string;
  status: PaperStatus;
  authorsLabel: string;
  reviewPath: ReviewPath;
  publicationId: string | null;
  decidedAt: string | null;
  /** The publication fee is neither paid nor waived, so the paper cannot move to production yet. */
  feeUnpaid: boolean;
}

export interface UnpublishPayload {
  unpublishReason: string;
}

export interface PublicAuthorDTO {
  name: string;
  affiliation: string;
  orcid?: string | null;
}

export interface PublicArticleSummaryDTO {
  id: string;
  title: string;
  abstract: string;
  authors: PublicAuthorDTO[];
  keywords: string[];
  subjectCategory: string;
  doi: string | null;
  /** Null for an Online First article that is not part of a released issue. */
  volume: number | null;
  issue: number | null;
  articleNumber: string | null;
  startPage: number | null;
  endPage: number | null;
  publishedAt: string;
  /** "Editorially accepted — not externally peer reviewed" for a direct publication; null if peer reviewed. */
  reviewNotice: string | null;
  isRetracted: boolean;
  /** Public ahead of (or without) a released issue. */
  isOnlineFirst: boolean;
  /** The released issue's public id, or null. */
  issueId: string | null;
}

export interface PublicArticleDetailDTO extends PublicArticleSummaryDTO {
  retraction: { reason: string; retractedAt: string } | null;
  pdfAvailable: boolean;
}

export interface ArchiveVolumeDTO {
  volume: number;
  issues: Array<{ issue: number; articleCount: number }>;
}

export interface CitationDTO {
  format: 'bibtex' | 'apa';
  text: string;
}
