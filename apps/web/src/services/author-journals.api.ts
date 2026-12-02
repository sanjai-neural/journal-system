import type {
  AuthorIssueSummaryDTO,
  AuthorJournalSummaryDTO,
  AuthorSubjectCategorySummaryDTO,
  AuthorVolumeSummaryDTO,
} from '@journal/shared-types';
import { apiClient } from './api-client.js';

const BASE = '/author/journals';

/** "Paper position" linked lists for the journal submission wizard (AGENTS.md §3.6, chunk 4). */
export const authorJournalsApi = {
  async list(): Promise<AuthorJournalSummaryDTO[]> {
    return (await apiClient.get<AuthorJournalSummaryDTO[]>(BASE)).data;
  },
  async volumes(journalId: string): Promise<AuthorVolumeSummaryDTO[]> {
    return (await apiClient.get<AuthorVolumeSummaryDTO[]>(`${BASE}/${journalId}/volumes`)).data;
  },
  async issues(journalId: string, volumeId?: string): Promise<AuthorIssueSummaryDTO[]> {
    return (
      await apiClient.get<AuthorIssueSummaryDTO[]>(
        `${BASE}/${journalId}/issues${volumeId ? `?volumeId=${volumeId}` : ''}`,
      )
    ).data;
  },
  async subjectCategories(journalId: string): Promise<AuthorSubjectCategorySummaryDTO[]> {
    return (
      await apiClient.get<AuthorSubjectCategorySummaryDTO[]>(
        `${BASE}/${journalId}/subject-categories`,
      )
    ).data;
  },
};
