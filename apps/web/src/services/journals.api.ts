import type { PublicJournalSummaryDTO } from '@journal/shared-types';
import { apiClient } from './api-client.js';

/** Multi-journal support (AGENTS.md §3.6, chunk 2): the minimal public journal list. */
export const journalsApi = {
  async list(): Promise<PublicJournalSummaryDTO[]> {
    return (await apiClient.get<PublicJournalSummaryDTO[]>('/public/journals')).data;
  },
};
