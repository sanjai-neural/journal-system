import type {
  CreateJournalPayload,
  CreateJournalSubjectCategoryPayload,
  JournalDetailDTO,
  JournalListItemDTO,
  JournalStatus,
  JournalSubjectCategoryDTO,
  UpdateJournalPayload,
} from '@journal/shared-types';
import { apiClient } from './api-client.js';
import { qs } from './query.js';

const BASE = '/admin/journals';
const data = <T>(response: Promise<{ data: T }>): Promise<T> => response.then((r) => r.data);

export const journalsAdminApi = {
  list: (filter: { status?: JournalStatus } = {}) =>
    data(apiClient.get<JournalListItemDTO[]>(`${BASE}${qs(filter)}`)),
  get: (id: string) => data(apiClient.get<JournalDetailDTO>(`${BASE}/${id}`)),
  create: (body: CreateJournalPayload) => data(apiClient.post<JournalDetailDTO>(BASE, body)),
  update: (id: string, body: UpdateJournalPayload) =>
    data(apiClient.patch<JournalDetailDTO>(`${BASE}/${id}`, body)),
  remove: (id: string, expectedVersion: number) =>
    data(
      apiClient.delete<{ deleted: boolean }>(`${BASE}/${id}?expectedVersion=${expectedVersion}`),
    ),
  archive: (id: string, expectedVersion: number) =>
    data(apiClient.post<JournalDetailDTO>(`${BASE}/${id}/archive`, { expectedVersion })),
  unarchive: (id: string, expectedVersion: number) =>
    data(apiClient.post<JournalDetailDTO>(`${BASE}/${id}/unarchive`, { expectedVersion })),

  subjectCategories: (id: string) =>
    data(apiClient.get<JournalSubjectCategoryDTO[]>(`${BASE}/${id}/subject-categories`)),
  createSubjectCategory: (id: string, body: CreateJournalSubjectCategoryPayload) =>
    data(apiClient.post<JournalSubjectCategoryDTO>(`${BASE}/${id}/subject-categories`, body)),
  updateSubjectCategory: (
    id: string,
    categoryId: string,
    body: { name?: string; isActive?: boolean },
  ) =>
    data(
      apiClient.patch<JournalSubjectCategoryDTO>(
        `${BASE}/${id}/subject-categories/${categoryId}`,
        body,
      ),
    ),
};
