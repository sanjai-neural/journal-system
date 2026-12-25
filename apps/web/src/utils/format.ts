const dateFmt = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});
const dateTimeFmt = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** Fixed "25 Nov 2026" form for dense tables: same width pattern for every row, independent of the viewer's locale. */
const tableDateFmt = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
export const formatTableDate = (iso?: string | null): string =>
  iso ? tableDateFmt.format(new Date(iso)) : '—';

export const formatDate = (iso?: string | null): string =>
  iso ? dateFmt.format(new Date(iso)) : '—';
export const formatDateTime = (iso?: string | null): string =>
  iso ? dateTimeFmt.format(new Date(iso)) : '—';

/** Whole rupees with Indian digit grouping: ₹1,50,000 */
export const formatInr = (amount: number): string => `₹${amount.toLocaleString('en-IN')}`;

/** "UNDER_REVIEW" → "Under review" */
export const humanize = (value: string): string => {
  const text = value.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Whole days from now (negative when in the past). */
export const daysUntil = (iso: string): number =>
  Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);

export function deadlineLabel(iso: string): { text: string; overdue: boolean; soon: boolean } {
  const days = daysUntil(iso);
  if (days < 0)
    return {
      text: `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} overdue`,
      overdue: true,
      soon: false,
    };
  if (days === 0) return { text: 'Due today', overdue: false, soon: true };
  return { text: `${days} day${days === 1 ? '' : 's'} left`, overdue: false, soon: days <= 3 };
}

export const fileSizeLabel = (bytes: number | string): string => {
  const n = Number(bytes);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
};
