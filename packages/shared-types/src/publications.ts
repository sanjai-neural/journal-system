import { PaperStatus } from './enums.js';

export type PublicationState = 'IN_PRODUCTION' | 'PUBLISHED' | 'RETRACTED';

export interface PublicationDTO {
  id: string;
  paperId: string;
  paperCode: string;
  title: string;
  paperStatus: PaperStatus;
  doi: string | null;
  volume: number;
  issue: number;
  articleNumber: string | null;
  startPage: number | null;
  endPage: number | null;
  hasCameraReadyFile: boolean;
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
  volume: number;
  issue: number;
  articleNumber?: string | null;
  startPage?: number | null;
  endPage?: number | null;
}

export type UpdatePublicationPayload = Partial<Omit<CreatePublicationPayload, 'paperId'>>;

export interface ProductionQueueItemDTO {
  paperId: string;
  paperCode: string;
  title: string;
  status: PaperStatus;
  authorsLabel: string;
  publicationId: string | null;
  decidedAt: string | null;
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
  volume: number;
  issue: number;
  articleNumber: string | null;
  startPage: number | null;
  endPage: number | null;
  publishedAt: string;
  isRetracted: boolean;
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
