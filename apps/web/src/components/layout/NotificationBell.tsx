import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import {
  useNotificationList,
  useNotificationMutations,
  useUnreadCount,
} from '../../hooks/useNotifications.js';
import { formatDateTime } from '../../utils/format.js';

/** Header notification bell: unread badge, latest notifications, mark-as-read and deep links. */
export const NotificationBell: React.FC = () => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { data: unread = 0 } = useUnreadCount();
  const { data } = useNotificationList({ page: 1, pageSize: 8 }, open);
  const { markRead, markAllRead } = useNotificationMutations();
  // The badge caps at "99+"; the accessible name must contain exactly what is shown (WCAG 2.5.3 Label in Name).
  const badgeText = unread > 99 ? '99+' : String(unread);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const openNotification = (id: string, isRead: boolean, actionUrl: string | null) => {
    if (!isRead) markRead.mutate(id);
    setOpen(false);
    if (actionUrl) navigate(actionUrl);
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications, ${badgeText} unread`}
        aria-haspopup="true"
        aria-expanded={open}
        className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unread > 0 ? (
          <span
            data-testid="unread-badge"
            className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white"
          >
            {badgeText}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="region"
          aria-label="Recent notifications"
          className="absolute right-0 z-40 mt-2 w-80 rounded-xl border border-slate-200 bg-white shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Notifications
            </h2>
            <button
              type="button"
              onClick={() => markAllRead.mutate()}
              disabled={unread === 0}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 disabled:opacity-40"
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" /> Mark all read
            </button>
          </div>
          <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
            {(data?.notifications ?? []).length === 0 ? (
              <li className="px-4 py-8 text-center text-xs text-slate-500">
                You’re all caught up.
              </li>
            ) : (
              data!.notifications.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => openNotification(n.id, n.isRead, n.actionUrl)}
                    className={`block w-full px-4 py-3 text-left hover:bg-slate-50 focus:outline-none focus-visible:bg-slate-50 ${n.isRead ? '' : 'bg-indigo-50/40'}`}
                  >
                    <div className="flex items-start gap-2">
                      {!n.isRead ? (
                        <span
                          className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-600"
                          aria-label="Unread"
                        />
                      ) : (
                        <span className="w-2" />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900">{n.title}</p>
                        <p className="line-clamp-2 text-[11px] text-slate-600">{n.message}</p>
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          {formatDateTime(n.createdAt)}
                        </p>
                      </div>
                    </div>
                  </button>
                </li>
              ))
            )}
          </ul>
          <div className="border-t border-slate-100 px-4 py-2.5 text-center">
            <Link
              to="/notifications"
              onClick={() => setOpen(false)}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
            >
              View all notifications
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
};
