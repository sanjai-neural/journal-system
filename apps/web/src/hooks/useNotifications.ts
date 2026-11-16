import { useQuery } from '@tanstack/react-query';
import { notificationsApi } from '../services/notifications.api.js';
import { useApiMutation } from './useApiMutation.js';

export function useUnreadCount(enabled = true) {
  return useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => notificationsApi.unreadCount(),
    enabled,
    refetchInterval: 30_000,
  });
}

export function useNotificationList(
  params: { page?: number; pageSize?: number; unreadOnly?: boolean },
  enabled = true,
) {
  return useQuery({
    queryKey: ['notifications', 'list', params],
    queryFn: () => notificationsApi.list(params),
    enabled,
  });
}

export function useNotificationMutations() {
  const invalidate = [['notifications']];
  const markRead = useApiMutation((id: string) => notificationsApi.markRead(id), {
    invalidate,
    silentError: true,
  });
  const markAllRead = useApiMutation(() => notificationsApi.markAllRead(), {
    invalidate,
    success: 'All notifications marked as read.',
  });
  return { markRead, markAllRead };
}
