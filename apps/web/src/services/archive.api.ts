import type {
  ArchiveVolumeDTO,
  CitationDTO,
  PublicArticleDetailDTO,
  PublicArticleSummaryDTO,
  PublicIssueDetailDTO,
  PublicIssueSummaryDTO,
} from '@journal/shared-types';
import { apiClient, type DownloadedFile } from './api-client.js';
import { qs, toPaged, type Paged } from './query.js';

export interface ArchiveSearchParams {
  query?: string;
  author?: string;
  category?: string;
  volume?: number;
  issue?: number;
  sort?: 'newest' | 'oldest' | 'title';
  page?: number;
  pageSize?: number;
}

/**
 * Multi-journal support (AGENTS.md §3.6, chunk 2): every method takes an optional journal slug. Omitted, it
 * is the default journal's bare alias (`/public/archive/...`); given, it is that journal's own namespace
 * (`/public/journals/:slug/archive/...`) — the same base path split the backend uses.
 */
const base = (journalSlug?: string): string =>
  journalSlug ? `/public/journals/${journalSlug}/archive` : '/public/archive';

export const archiveApi = {
  async search(
    params: ArchiveSearchParams,
    journalSlug?: string,
  ): Promise<Paged<PublicArticleSummaryDTO>> {
    return toPaged(
      await apiClient.get<PublicArticleSummaryDTO[]>(
        `${base(journalSlug)}/papers${qs({ ...params })}`,
      ),
    );
  },
  async volumes(journalSlug?: string): Promise<ArchiveVolumeDTO[]> {
    return (await apiClient.get<ArchiveVolumeDTO[]>(`${base(journalSlug)}/volumes`)).data;
  },
  async article(identifier: string, journalSlug?: string): Promise<PublicArticleDetailDTO> {
    return (
      await apiClient.get<PublicArticleDetailDTO>(
        `${base(journalSlug)}/papers/${encodeURIComponent(identifier)}`,
      )
    ).data;
  },
  async citation(
    identifier: string,
    format: 'bibtex' | 'apa',
    journalSlug?: string,
  ): Promise<CitationDTO> {
    return (
      await apiClient.get<CitationDTO>(
        `${base(journalSlug)}/papers/${encodeURIComponent(identifier)}/citation?format=${format}`,
      )
    ).data;
  },
  async issues(journalSlug?: string): Promise<PublicIssueSummaryDTO[]> {
    return (await apiClient.get<PublicIssueSummaryDTO[]>(`${base(journalSlug)}/issues`)).data;
  },
  async issue(issueId: string, journalSlug?: string): Promise<PublicIssueDetailDTO> {
    return (
      await apiClient.get<PublicIssueDetailDTO>(
        `${base(journalSlug)}/issues/${encodeURIComponent(issueId)}`,
      )
    ).data;
  },
  async currentIssue(journalSlug?: string): Promise<PublicIssueDetailDTO | null> {
    return (await apiClient.get<PublicIssueDetailDTO | null>(`${base(journalSlug)}/current-issue`))
      .data;
  },
  async onlineFirst(
    page: number,
    pageSize: number,
    journalSlug?: string,
  ): Promise<Paged<PublicArticleSummaryDTO>> {
    return toPaged(
      await apiClient.get<PublicArticleSummaryDTO[]>(
        `${base(journalSlug)}/online-first${qs({ page, pageSize })}`,
      ),
    );
  },
  coverUrl(issueId: string, journalSlug?: string): string {
    return `/api/v1${base(journalSlug)}/issues/${encodeURIComponent(issueId)}/cover`;
  },
  /** Public, unauthenticated URL: a plain link is correct here (open access). */
  pdfUrl(identifier: string, journalSlug?: string): string {
    return `/api/v1${base(journalSlug)}/papers/${encodeURIComponent(identifier)}/download`;
  },
  /** Same public PDF, fetched as a blob for the in-browser viewer (no auth needed — it's open access). */
  async fetchPdf(identifier: string, journalSlug?: string): Promise<DownloadedFile> {
    const response = await fetch(this.pdfUrl(identifier, journalSlug));
    if (!response.ok) {
      throw new Error("This article's PDF could not be loaded.");
    }
    return { blob: await response.blob(), fileName: `${identifier}.pdf` };
  },
};
