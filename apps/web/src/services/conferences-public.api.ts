import type { PublicConferenceDetailDTO, PublicConferenceListItemDTO } from '@journal/shared-types';
import { apiClient } from './api-client.js';
import { qs } from './query.js';

const BASE = '/public/conferences';
const data = <T>(response: Promise<{ data: T }>): Promise<T> => response.then((r) => r.data);

export const conferencesPublicApi = {
  list: (filter: { openOnly?: boolean; upcomingOnly?: boolean } = {}) =>
    data(apiClient.get<PublicConferenceListItemDTO[]>(`${BASE}${qs(filter)}`)),
  get: (slug: string) => data(apiClient.get<PublicConferenceDetailDTO>(`${BASE}/${slug}`)),
  fileUrl: (slug: string, fileId: string) => `${BASE}/${slug}/files/${fileId}`,
};
