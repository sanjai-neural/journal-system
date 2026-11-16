import type {
  ArchiveVolumeDTO,
  CitationDTO,
  PublicArticleDetailDTO,
  PublicArticleSummaryDTO,
} from '@journal/shared-types';
import { apiClient } from './api-client.js';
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

export const archiveApi = {
  async search(params: ArchiveSearchParams): Promise<Paged<PublicArticleSummaryDTO>> {
    return toPaged(
      await apiClient.get<PublicArticleSummaryDTO[]>(`/public/archive/papers${qs({ ...params })}`),
    );
  },
  async volumes(): Promise<ArchiveVolumeDTO[]> {
    return (await apiClient.get<ArchiveVolumeDTO[]>('/public/archive/volumes')).data;
  },
  async article(identifier: string): Promise<PublicArticleDetailDTO> {
    return (
      await apiClient.get<PublicArticleDetailDTO>(
        `/public/archive/papers/${encodeURIComponent(identifier)}`,
      )
    ).data;
  },
  async citation(identifier: string, format: 'bibtex' | 'apa'): Promise<CitationDTO> {
    return (
      await apiClient.get<CitationDTO>(
        `/public/archive/papers/${encodeURIComponent(identifier)}/citation?format=${format}`,
      )
    ).data;
  },
  /** Public, unauthenticated URL: a plain link is correct here (open access). */
  pdfUrl(identifier: string): string {
    return `/api/v1/public/archive/papers/${encodeURIComponent(identifier)}/download`;
  },
};
