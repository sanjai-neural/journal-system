import type {
  ConferenceCommitteeMemberDTO,
  ConferenceDeadlineExtensionDTO,
  ConferenceDecisionEmailDTO,
  ConferenceDetailDTO,
  ConferenceFileDTO,
  ConferenceListItemDTO,
  ConferenceReleasePreviewDTO,
  ConferenceReleaseResultDTO,
  ConferenceStatus,
  ConferenceTrackDTO,
  CreateConferencePayload,
  CreateExtensionPayload,
  CreateTrackPayload,
  InviteCommitteeMemberPayload,
  UpdateConferencePayload,
} from '@journal/shared-types';
import { apiClient } from './api-client.js';
import { qs } from './query.js';

const BASE = '/admin/conferences';
const data = <T>(response: Promise<{ data: T }>): Promise<T> => response.then((r) => r.data);

export interface ConferencePapersQuery {
  status?: string;
  trackId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export const conferencesAdminApi = {
  list: (filter: { status?: ConferenceStatus; search?: string } = {}) =>
    data(apiClient.get<ConferenceListItemDTO[]>(`${BASE}${qs(filter)}`)),
  get: (id: string) => data(apiClient.get<ConferenceDetailDTO>(`${BASE}/${id}`)),
  create: (body: CreateConferencePayload) => data(apiClient.post<ConferenceDetailDTO>(BASE, body)),
  update: (id: string, body: UpdateConferencePayload) =>
    data(apiClient.patch<ConferenceDetailDTO>(`${BASE}/${id}`, body)),
  remove: (id: string, expectedVersion: number) =>
    data(
      apiClient.delete<{ deleted: boolean }>(`${BASE}/${id}?expectedVersion=${expectedVersion}`),
    ),
  publish: (id: string, expectedVersion: number) =>
    data(apiClient.post<ConferenceDetailDTO>(`${BASE}/${id}/publish`, { expectedVersion })),
  closeSubmissions: (id: string, expectedVersion: number) =>
    data(
      apiClient.post<ConferenceDetailDTO>(`${BASE}/${id}/close-submissions`, { expectedVersion }),
    ),
  reopenSubmissions: (id: string, expectedVersion: number, newSubmissionDeadline?: string) =>
    data(
      apiClient.post<ConferenceDetailDTO>(`${BASE}/${id}/reopen-submissions`, {
        expectedVersion,
        newSubmissionDeadline,
      }),
    ),
  archive: (id: string, expectedVersion: number) =>
    data(apiClient.post<ConferenceDetailDTO>(`${BASE}/${id}/archive`, { expectedVersion })),
  startReview: (id: string, expectedVersion: number) =>
    data(apiClient.post<ConferenceDetailDTO>(`${BASE}/${id}/start-review`, { expectedVersion })),

  committee: (id: string) =>
    data(apiClient.get<ConferenceCommitteeMemberDTO[]>(`${BASE}/${id}/committee`)),
  inviteCommitteeMember: (id: string, body: InviteCommitteeMemberPayload) =>
    data(apiClient.post<ConferenceCommitteeMemberDTO>(`${BASE}/${id}/committee`, body)),
  cancelCommitteeMember: (id: string, memberId: string) =>
    data(apiClient.post<{ cancelled: boolean }>(`${BASE}/${id}/committee/${memberId}/cancel`, {})),

  tracks: (id: string) => data(apiClient.get<ConferenceTrackDTO[]>(`${BASE}/${id}/tracks`)),
  createTrack: (id: string, body: CreateTrackPayload) =>
    data(apiClient.post<ConferenceTrackDTO>(`${BASE}/${id}/tracks`, body)),
  updateTrack: (id: string, trackId: string, body: Partial<CreateTrackPayload>) =>
    data(apiClient.patch<ConferenceTrackDTO>(`${BASE}/${id}/tracks/${trackId}`, body)),
  reorderTracks: (id: string, trackIds: string[]) =>
    data(apiClient.put<ConferenceTrackDTO[]>(`${BASE}/${id}/tracks/reorder`, { trackIds })),
  deleteTrack: (id: string, trackId: string) =>
    data(apiClient.delete<{ deleted: boolean }>(`${BASE}/${id}/tracks/${trackId}`)),

  files: (id: string) => data(apiClient.get<ConferenceFileDTO[]>(`${BASE}/${id}/files`)),
  uploadFile: (id: string, kind: string, title: string, file: File) => {
    const form = new FormData();
    form.append('kind', kind);
    form.append('title', title);
    form.append('file', file);
    return data(apiClient.upload<ConferenceFileDTO>(`${BASE}/${id}/files`, form));
  },
  deleteFile: (id: string, fileId: string) =>
    data(apiClient.delete<{ deleted: boolean }>(`${BASE}/${id}/files/${fileId}`)),
  // A raw href, not routed through apiClient: the /api/v1 prefix must be given explicitly (see the matching
  // note in conferences-public.api.ts, found by the same Playwright check).
  fileDownloadUrl: (id: string, fileId: string) => `/api/v1${BASE}/${id}/files/${fileId}`,

  extensions: (id: string) =>
    data(apiClient.get<ConferenceDeadlineExtensionDTO[]>(`${BASE}/${id}/deadline-extensions`)),
  createExtension: (id: string, body: CreateExtensionPayload) =>
    data(apiClient.post<ConferenceDeadlineExtensionDTO>(`${BASE}/${id}/deadline-extensions`, body)),
  revokeExtension: (id: string, extensionId: string, reason?: string) =>
    data(
      apiClient.post<{ revoked: boolean }>(
        `${BASE}/${id}/deadline-extensions/${extensionId}/revoke`,
        { reason },
      ),
    ),

  releasePreview: (id: string) =>
    data(apiClient.get<ConferenceReleasePreviewDTO>(`${BASE}/${id}/release-preview`)),
  releaseDecisions: (id: string, expectedVersion: number) =>
    data(
      apiClient.post<ConferenceReleaseResultDTO>(`${BASE}/${id}/release-decisions`, {
        expectedVersion,
      }),
    ),
  failedReleaseEmails: (id: string) =>
    data(apiClient.get<ConferenceDecisionEmailDTO[]>(`${BASE}/${id}/failed-release-emails`)),
  retryFailedReleaseEmails: (id: string) =>
    data(
      apiClient.post<{ retried: number; sent: number; failed: number }>(
        `${BASE}/${id}/retry-failed-release-emails`,
        {},
      ),
    ),

  papers: (id: string, query: ConferencePapersQuery = {}) =>
    data(
      apiClient.get<{
        items: Array<{
          id: string;
          paperCode: string;
          title: string;
          status: string;
          track: { id: string; name: string } | null;
          submittingUser: { name: string; email: string };
          submittedAt: string | null;
        }>;
        totalCount: number;
        page: number;
        pageSize: number;
        totalPages: number;
        countsByStatus: Record<string, number>;
        countsByTrack: Record<string, number>;
      }>(`${BASE}/${id}/papers${qs({ ...query })}`),
    ),
};
