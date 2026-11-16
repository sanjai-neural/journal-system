import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { useNotificationList, useNotificationMutations } from '../hooks/useNotifications.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Pagination,
  TableSkeleton,
} from '../components/ui/index.js';
import { formatDateTime, humanize } from '../utils/format.js';

export const NotificationsPage: React.FC = () => {
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const navigate = useNavigate();
  const { data, isLoading } = useNotificationList({ page, pageSize: 15, unreadOnly });
  const { markRead, markAllRead } = useNotificationMutations();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Notifications"
        subtitle={data ? `${data.unreadCount} unread` : undefined}
        actions={
          <>
            <label className="flex items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => {
                  setUnreadOnly(e.target.checked);
                  setPage(1);
                }}
              />
              Unread only
            </label>
            <Button
              size="sm"
              variant="secondary"
              icon={<CheckCheck className="h-3.5 w-3.5" />}
              onClick={() => markAllRead.mutate()}
              disabled={!data?.unreadCount}
            >
              Mark all read
            </Button>
          </>
        }
      />
      <Card>
        {isLoading ? (
          <TableSkeleton rows={6} cols={2} />
        ) : data && data.notifications.length > 0 ? (
          <>
            <ul className="divide-y divide-slate-100">
              {data.notifications.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!n.isRead) markRead.mutate(n.id);
                      if (n.actionUrl) navigate(n.actionUrl);
                    }}
                    className={`flex w-full items-start gap-3 px-5 py-4 text-left hover:bg-slate-50 ${n.isRead ? '' : 'bg-indigo-50/40'}`}
                  >
                    <Bell
                      className={`mt-0.5 h-4 w-4 shrink-0 ${n.isRead ? 'text-slate-500' : 'text-indigo-600'}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900">{n.title}</p>
                        <Badge tone="slate">{humanize(n.type)}</Badge>
                        {!n.isRead ? <Badge tone="indigo">New</Badge> : null}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600">{n.message}</p>
                      <p className="mt-1 text-[10px] text-slate-500">
                        {formatDateTime(n.createdAt)}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            <Pagination
              page={page}
              totalPages={data.meta?.totalPages ?? 1}
              totalCount={data.meta?.totalCount}
              onPageChange={setPage}
            />
          </>
        ) : (
          <EmptyState
            title="No notifications"
            description="Workflow events such as invitations, decisions and deadlines will appear here."
          />
        )}
      </Card>
    </div>
  );
};
