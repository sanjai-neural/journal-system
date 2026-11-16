import type { NotificationListDTO } from '@journal/shared-types';
import { apiClient } from './api-client.js';
import { qs } from './query.js';

export const notificationsApi = {
  async list(params: { page?: number; pageSize?: number; unreadOnly?: boolean } = {}) {
    const res = await apiClient.get<NotificationListDTO>(`/notifications${qs({ ...params })}`);
    return { ...res.data, meta: res.meta };
  },
  async unreadCount(): Promise<number> {
    return (await apiClient.get<{ unreadCount: number }>('/notifications/unread-count')).data
      .unreadCount;
  },
  async markRead(id: string) {
    return (await apiClient.post(`/notifications/${id}/read`)).data;
  },
  async markAllRead() {
    return (await apiClient.post<{ updated: number }>('/notifications/read-all')).data;
  },
};
