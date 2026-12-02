import type {
  CreateIssuePayload,
  CreateVolumePayload,
  IssueDetailDTO,
  IssueStatus,
  IssueSummaryDTO,
  JournalSettingsDTO,
  PageRangePreviewDTO,
  PublicIssueDetailDTO,
  UnassignedPaperDTO,
  UpdateIssuePayload,
  UpdateJournalSettingsPayload,
  UpdateVolumePayload,
  VolumeDTO,
} from '@journal/shared-types';
import { apiClient, apiDownload, type DownloadedFile } from './api-client.js';
import { qs } from './query.js';

const BASE = '/admin/archive';
const data = <T>(response: Promise<{ data: T }>): Promise<T> => response.then((r) => r.data);

export type IssueTransition = 'open' | 'unschedule' | 'release' | 'close';

export const archiveAdminApi = {
  // Multi-journal support (AGENTS.md §3.6, chunk 3): omitted journalId reads/writes the default journal.
  settings: (journalId?: string) =>
    data(apiClient.get<JournalSettingsDTO>(`${BASE}/settings${qs({ journalId })}`)),
  saveSettings: (body: UpdateJournalSettingsPayload) =>
    data(apiClient.put<JournalSettingsDTO>(`${BASE}/settings`, body)),

  volumes: () => data(apiClient.get<VolumeDTO[]>(`${BASE}/volumes`)),
  createVolume: (body: CreateVolumePayload) =>
    data(apiClient.post<VolumeDTO>(`${BASE}/volumes`, body)),
  updateVolume: (id: string, body: UpdateVolumePayload) =>
    data(apiClient.patch<VolumeDTO>(`${BASE}/volumes/${id}`, body)),
  closeVolume: (id: string, expectedVersion: number) =>
    data(apiClient.post<VolumeDTO>(`${BASE}/volumes/${id}/close`, { expectedVersion })),
  deleteVolume: (id: string, expectedVersion: number) =>
    data(
      apiClient.delete<{ id: string }>(`${BASE}/volumes/${id}?expectedVersion=${expectedVersion}`),
    ),

  issues: (filter: { volumeId?: string; status?: IssueStatus } = {}) =>
    data(apiClient.get<IssueSummaryDTO[]>(`${BASE}/issues${qs({ ...filter })}`)),
  issue: (id: string) => data(apiClient.get<IssueDetailDTO>(`${BASE}/issues/${id}`)),
  createIssue: (body: CreateIssuePayload) =>
    data(apiClient.post<IssueDetailDTO>(`${BASE}/issues`, body)),
  updateIssue: (id: string, body: UpdateIssuePayload) =>
    data(apiClient.patch<IssueDetailDTO>(`${BASE}/issues/${id}`, body)),
  deleteIssue: (id: string, expectedVersion: number) =>
    data(
      apiClient.delete<{ id: string }>(`${BASE}/issues/${id}?expectedVersion=${expectedVersion}`),
    ),
  transition: (id: string, action: IssueTransition, expectedVersion: number) =>
    data(apiClient.post<IssueDetailDTO>(`${BASE}/issues/${id}/${action}`, { expectedVersion })),
  schedule: (id: string, expectedVersion: number, scheduledReleaseAt: string) =>
    data(
      apiClient.post<IssueDetailDTO>(`${BASE}/issues/${id}/schedule`, {
        expectedVersion,
        scheduledReleaseAt,
      }),
    ),

  candidates: (id: string) =>
    data(apiClient.get<UnassignedPaperDTO[]>(`${BASE}/issues/${id}/candidates`)),
  addArticle: (id: string, expectedVersion: number, paperId: string) =>
    data(
      apiClient.post<IssueDetailDTO>(`${BASE}/issues/${id}/articles`, { expectedVersion, paperId }),
    ),
  removeArticle: (id: string, publicationId: string, expectedVersion: number) =>
    data(
      apiClient.delete<IssueDetailDTO>(
        `${BASE}/issues/${id}/articles/${publicationId}?expectedVersion=${expectedVersion}`,
      ),
    ),
  reorder: (id: string, expectedVersion: number, publicationIds: string[]) =>
    data(
      apiClient.put<IssueDetailDTO>(`${BASE}/issues/${id}/order`, {
        expectedVersion,
        publicationIds,
      }),
    ),
  preview: (id: string) =>
    data(apiClient.get<PublicIssueDetailDTO>(`${BASE}/issues/${id}/preview`)),
  previewPages: (id: string, firstPage: number) =>
    data(
      apiClient.post<PageRangePreviewDTO>(`${BASE}/issues/${id}/page-ranges/preview`, {
        firstPage,
      }),
    ),
  applyPages: (id: string, expectedVersion: number, firstPage: number) =>
    data(
      apiClient.post<IssueDetailDTO>(`${BASE}/issues/${id}/page-ranges/apply`, {
        expectedVersion,
        firstPage,
      }),
    ),

  cover: (id: string): Promise<DownloadedFile> =>
    apiDownload(`${BASE}/issues/${id}/cover`, 'cover'),
  setCover: (id: string, expectedVersion: number, file: File) => {
    const form = new FormData();
    form.append('cover', file);
    return data(
      apiClient.upload<IssueDetailDTO>(
        `${BASE}/issues/${id}/cover?expectedVersion=${expectedVersion}`,
        form,
        'PUT',
      ),
    );
  },
  removeCover: (id: string, expectedVersion: number) =>
    data(
      apiClient.delete<IssueDetailDTO>(
        `${BASE}/issues/${id}/cover?expectedVersion=${expectedVersion}`,
      ),
    ),

  unassigned: () => data(apiClient.get<UnassignedPaperDTO[]>(`${BASE}/unassigned`)),
};
