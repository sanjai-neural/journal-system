import React from 'react';
import { AlertTriangle, CheckCircle2, Info, Inbox } from 'lucide-react';

export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`animate-pulse rounded bg-slate-200 ${className}`} aria-hidden="true" />
);

export const TableSkeleton: React.FC<{ rows?: number; cols?: number }> = ({
  rows = 5,
  cols = 5,
}) => (
  <div role="status" aria-label="Loading" className="divide-y divide-slate-100">
    {Array.from({ length: rows }, (_, r) => (
      <div
        key={r}
        className="grid gap-4 px-4 py-4"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: cols }, (_, c) => (
          <Skeleton key={c} className="h-4 w-full" />
        ))}
      </div>
    ))}
  </div>
);

export const Spinner: React.FC<{ label?: string }> = ({ label = 'Loading...' }) => (
  <div
    role="status"
    aria-live="polite"
    className="flex flex-col items-center gap-3 p-12 text-center"
  >
    <div className="h-10 w-10 animate-spin rounded-full border-4 border-slate-200 border-t-slate-800" />
    <p className="text-sm text-slate-500">{label}</p>
  </div>
);

interface EmptyStateProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ title, description, action, icon }) => (
  <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
    <div className="rounded-full bg-slate-100 p-3 text-slate-500">
      {icon ?? <Inbox className="h-7 w-7" aria-hidden="true" />}
    </div>
    <h3 className="font-serif text-base font-bold text-slate-900">{title}</h3>
    {description ? (
      <p className="max-w-md text-xs leading-relaxed text-slate-500">{description}</p>
    ) : null}
    {action}
  </div>
);

type AlertTone = 'error' | 'success' | 'warning' | 'info';
const ALERT_STYLES: Record<AlertTone, { box: string; icon: React.ReactNode }> = {
  error: {
    box: 'border-danger-200 bg-danger-50 text-danger-800',
    icon: <AlertTriangle className="h-4 w-4 shrink-0 text-danger-700" aria-hidden="true" />,
  },
  success: {
    box: 'border-success-200 bg-success-50 text-success-800',
    icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-success-700" aria-hidden="true" />,
  },
  warning: {
    box: 'border-warning-200 bg-warning-50 text-warning-900',
    icon: <AlertTriangle className="h-4 w-4 shrink-0 text-warning-700" aria-hidden="true" />,
  },
  info: {
    box: 'border-info-200 bg-info-50 text-info-800',
    icon: <Info className="h-4 w-4 shrink-0 text-info-700" aria-hidden="true" />,
  },
};

export const Alert: React.FC<{ tone?: AlertTone; title?: string; children: React.ReactNode }> = ({
  tone = 'info',
  title,
  children,
}) => (
  <div
    role={tone === 'error' ? 'alert' : 'status'}
    className={`flex gap-2.5 rounded-lg border p-3 text-xs ${ALERT_STYLES[tone].box}`}
  >
    {ALERT_STYLES[tone].icon}
    <div className="space-y-0.5">
      {title ? <p className="font-semibold">{title}</p> : null}
      <div className="leading-relaxed">{children}</div>
    </div>
  </div>
);
