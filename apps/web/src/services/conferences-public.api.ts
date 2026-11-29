import type { PublicConferenceDetailDTO, PublicConferenceListItemDTO } from '@journal/shared-types';
import { apiClient } from './api-client.js';
import { qs } from './query.js';

const BASE = '/public/conferences';
const data = <T>(response: Promise<{ data: T }>): Promise<T> => response.then((r) => r.data);

export const conferencesPublicApi = {
  list: (filter: { openOnly?: boolean; upcomingOnly?: boolean } = {}) =>
    data(apiClient.get<PublicConferenceListItemDTO[]>(`${BASE}${qs(filter)}`)),
  get: (slug: string) => data(apiClient.get<PublicConferenceDetailDTO>(`${BASE}/${slug}`)),
  // A raw href, not routed through apiClient, so the /api/v1 prefix must be given explicitly (the same
  // convention as archive.api.ts's downloadUrl) or the dev server serves it as a static path instead of
  // proxying to the API.
  fileUrl: (slug: string, fileId: string) => `/api/v1${BASE}/${slug}/files/${fileId}`,
};
