import React from 'react';

export const Card: React.FC<{
  className?: string;
  children: React.ReactNode;
  as?: 'div' | 'section';
}> = ({ className = '', children, as: Tag = 'div' }) => (
  <Tag className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
    {children}
  </Tag>
);

export const CardHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  icon?: React.ReactNode;
}> = ({ title, subtitle, actions, icon }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
    <div className="flex items-center gap-2">
      {icon}
      <div>
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</h2>
        {subtitle ? <p className="text-[11px] text-slate-400">{subtitle}</p> : null}
      </div>
    </div>
    {actions}
  </div>
);

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  badge?: React.ReactNode;
}> = ({ title, subtitle, actions, badge }) => (
  <div className="flex flex-col gap-3 border-b border-slate-200 pb-5 md:flex-row md:items-center md:justify-between">
    <div>
      {badge}
      <h1 className="mt-1 font-serif text-2xl font-bold text-slate-900">{title}</h1>
      {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
    </div>
    {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
  </div>
);

type Tone = 'slate' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'sky';
const TONES: Record<Tone, string> = {
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  rose: 'bg-rose-50 text-rose-700 border-rose-200',
  sky: 'bg-sky-50 text-sky-700 border-sky-200',
};

export const Badge: React.FC<{ tone?: Tone; children: React.ReactNode; className?: string }> = ({
  tone = 'slate',
  children,
  className = '',
}) => (
  <span
    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${TONES[tone]} ${className}`}
  >
    {children}
  </span>
);

export const StatCard: React.FC<{
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.ReactNode;
  tone?: Tone;
}> = ({ label, value, hint, icon, tone = 'slate' }) => (
  <div
    className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    data-testid={`stat-${label.toLowerCase().replace(/\s+/g, '-')}`}
  >
    <div className="flex items-start justify-between">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</span>
      {icon ? <span className={`rounded-md border p-1.5 ${TONES[tone]}`}>{icon}</span> : null}
    </div>
    <div className="mt-2 font-serif text-3xl font-bold text-slate-900">{value}</div>
    {hint ? <p className="mt-1 text-[11px] text-slate-500">{hint}</p> : null}
  </div>
);

export const DataTable: React.FC<{
  caption: string;
  children: React.ReactNode;
  className?: string;
}> = ({ caption, children, className = '' }) => (
  <div className={`overflow-x-auto ${className}`}>
    <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
      <caption className="sr-only">{caption}</caption>
      {children}
    </table>
  </div>
);

export const Th: React.FC<{ children?: React.ReactNode; className?: string }> = ({
  children,
  className = '',
}) => (
  <th
    scope="col"
    className={`bg-slate-50 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 ${className}`}
  >
    {children}
  </th>
);

export const Td: React.FC<{ children?: React.ReactNode; className?: string; colSpan?: number }> = ({
  children,
  className = '',
  colSpan,
}) => (
  <td colSpan={colSpan} className={`px-4 py-3 align-top text-sm text-slate-700 ${className}`}>
    {children}
  </td>
);
