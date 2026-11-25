import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { AdminPaperListItemDTO } from '@journal/shared-types';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { formatTableDate } from '../../utils/format.js';
import { Skeleton } from '../ui/index.js';
import { PaperStatusBadge } from '../papers/PaperStatusBadge.js';
import { EvaluatorsCell } from './EvaluatorsCell.js';

/** Below this width each submission becomes a stacked card instead of a table row (no horizontal scrolling). */
export const TABLE_BREAKPOINT = '(min-width: 1024px)';

/** The columns the API can sort the whole result set by (`sortBy` of GET /admin/papers). */
export const SORT_KEYS = ['paperNumber', 'title', 'status', 'submittedAt'] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export interface SortState {
  sortBy: SortKey;
  sortOrder: 'asc' | 'desc';
}
export const DEFAULT_SORT: SortState = { sortBy: 'submittedAt', sortOrder: 'desc' };

/** The direction a column starts with: newest first for numbers and dates, A to Z and lifecycle order otherwise. */
const FIRST_ORDER: Record<SortKey, SortState['sortOrder']> = {
  paperNumber: 'desc',
  title: 'asc',
  status: 'asc',
  submittedAt: 'desc',
};
export const nextSort = (current: SortState, key: SortKey): SortState =>
  current.sortBy === key
    ? { sortBy: key, sortOrder: current.sortOrder === 'asc' ? 'desc' : 'asc' }
    : { sortBy: key, sortOrder: FIRST_ORDER[key] };

/**
 * One definition per column drives the header AND the cells, so a label can never sit over the wrong content.
 * Widths are fixed (the title takes what is left): from 1280 px the sizes are 120 / ≥280 / 200 / 280 / 190 / 120;
 * from 1024 to 1279 px every column stays and the fixed ones are slightly narrower so the title can shrink.
 */
const COLUMNS: Array<{ id: string; label: string; sortKey?: SortKey; width: string }> = [
  { id: 'id', label: 'ID', sortKey: 'paperNumber', width: 'w-[120px]' },
  { id: 'title', label: 'Title', sortKey: 'title', width: '' },
  { id: 'submitter', label: 'Submitted by', width: 'w-[132px] xl:w-[200px]' },
  { id: 'evaluators', label: 'Evaluators', width: 'w-[256px] xl:w-[280px]' },
  { id: 'status', label: 'Status', sortKey: 'status', width: 'w-[164px] xl:w-[190px]' },
  { id: 'submitted', label: 'Submitted', sortKey: 'submittedAt', width: 'w-[120px]' },
];

// the same horizontal padding and left alignment for every header and cell; one vertical-align rule for every cell
const PAD = 'px-3 text-left align-middle';
const HEAD = `${PAD} sticky top-[65px] z-10 whitespace-nowrap bg-slate-50 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600 shadow-[inset_0_-1px_0_#e2e8f0]`;
const CELL = `${PAD} py-3 text-sm font-normal text-slate-700`;
/** Height of the tallest cell content (two evaluator lines): 60 px, giving 85 px rows. */
const CONTENT = 'flex h-[60px] flex-col justify-center';

const progressText = (p: AdminPaperListItemDTO): string =>
  p.latestRoundNumber ? `${p.evaluatorCount}/2 · round ${p.latestRoundNumber}` : 'No round yet';

const TitleLink: React.FC<{ paper: AdminPaperListItemDTO; id?: string }> = ({ paper, id }) => (
  <Link
    id={id}
    to={`/admin/papers/${paper.id}`}
    title={paper.title}
    className="line-clamp-2 break-words rounded text-sm font-medium leading-5 text-slate-900 hover:text-indigo-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
  >
    {paper.title}
  </Link>
);

const SortHeader: React.FC<{
  label: string;
  sortKey: SortKey;
  sort: SortState;
  onSort?: (next: SortState) => void;
}> = ({ label, sortKey, sort, onSort }) => {
  const active = sort.sortBy === sortKey;
  const Icon = !active ? ArrowUpDown : sort.sortOrder === 'asc' ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      disabled={!onSort}
      onClick={() => onSort?.(nextSort(sort, sortKey))}
      className={`inline-flex items-center gap-1 rounded font-semibold uppercase tracking-wide hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${active ? 'text-slate-900' : ''}`}
    >
      {label}
      <Icon aria-hidden="true" className={`h-3.5 w-3.5 ${active ? '' : 'text-slate-400'}`} />
    </button>
  );
};

const TableFrame: React.FC<{
  caption: string;
  sort: SortState;
  onSort?: (next: SortState) => void;
  children: React.ReactNode;
}> = ({ caption, sort, onSort, children }) => (
  <table className="w-full table-fixed text-left">
    <caption className="sr-only">{caption}</caption>
    <colgroup>
      {COLUMNS.map((c) => (
        <col key={c.id} className={c.width} />
      ))}
    </colgroup>
    <thead>
      <tr>
        {COLUMNS.map((c) => (
          <th
            key={c.id}
            scope="col"
            data-column={c.id}
            aria-sort={
              c.sortKey && sort.sortBy === c.sortKey
                ? sort.sortOrder === 'asc'
                  ? 'ascending'
                  : 'descending'
                : undefined
            }
            className={HEAD}
          >
            {c.sortKey ? (
              <SortHeader label={c.label} sortKey={c.sortKey} sort={sort} onSort={onSort} />
            ) : (
              c.label
            )}
          </th>
        ))}
      </tr>
    </thead>
    <tbody className="divide-y divide-slate-200">{children}</tbody>
  </table>
);

interface ListProps {
  papers: AdminPaperListItemDTO[];
  sort: SortState;
  onSort: (next: SortState) => void;
}

const SubmissionsTable: React.FC<ListProps> = ({ papers, sort, onSort }) => (
  <TableFrame caption="Submitted manuscripts" sort={sort} onSort={onSort}>
    {papers.map((p) => (
      <tr key={p.id} className="hover:bg-slate-50">
        <th scope="row" className={CELL}>
          <span
            data-cell="id"
            className="block whitespace-nowrap font-mono text-xs text-indigo-700"
          >
            {p.paperCode}
          </span>
        </th>
        <td className={CELL}>
          <div data-cell="title" className="min-w-0">
            <TitleLink paper={p} />
            <p className="mt-0.5 truncate text-xs leading-4 text-slate-600">
              {p.subjectCategory} · v{p.currentVersion}
            </p>
          </div>
        </td>
        <td className={CELL}>
          <div data-cell="submitter" className="min-w-0">
            <p className="truncate leading-5 text-slate-900" title={p.submittingUser.name}>
              {p.submittingUser.name}
            </p>
            <p className="truncate text-xs leading-4 text-slate-600" title={p.submittingUser.email}>
              {p.submittingUser.email}
            </p>
          </div>
        </td>
        <td className={CELL}>
          <div data-cell="evaluators">
            <EvaluatorsCell paper={p} />
          </div>
        </td>
        <td className={CELL}>
          <div data-cell="status" className="flex flex-col items-start">
            <PaperStatusBadge status={p.status} compact />
            <p className="mt-1 whitespace-nowrap text-xs leading-4 text-slate-600">
              {progressText(p)}
            </p>
          </div>
        </td>
        <td className={CELL}>
          <time
            data-cell="submitted"
            dateTime={p.submittedAt ?? undefined}
            className="block whitespace-nowrap tabular-nums"
          >
            {formatTableDate(p.submittedAt)}
          </time>
        </td>
      </tr>
    ))}
  </TableFrame>
);

/** Narrow screens: title, then who submitted it and when, then the evaluators, then the status. */
const SubmissionsCards: React.FC<{ papers: AdminPaperListItemDTO[] }> = ({ papers }) => (
  <ul aria-label="Submitted manuscripts" className="divide-y divide-slate-200">
    {papers.map((p) => (
      <li key={p.id} aria-labelledby={`title-${p.id}`} className="space-y-2 px-4 py-3">
        <div data-part="title">
          <TitleLink paper={p} id={`title-${p.id}`} />
          <p className="mt-0.5 text-xs leading-4 text-slate-600">
            <span className="font-mono text-indigo-700">{p.paperCode}</span> · {p.subjectCategory} ·
            v{p.currentVersion}
          </p>
        </div>
        <p data-part="submitter" className="break-words text-xs leading-4 text-slate-600">
          <span className="text-sm text-slate-900">{p.submittingUser.name}</span> ·{' '}
          <time dateTime={p.submittedAt ?? undefined} className="tabular-nums">
            {formatTableDate(p.submittedAt)}
          </time>
        </p>
        <div data-part="evaluators">
          <EvaluatorsCell paper={p} />
        </div>
        <div data-part="status" className="flex flex-wrap items-center gap-2">
          <PaperStatusBadge status={p.status} compact />
          <span className="text-xs text-slate-600">{progressText(p)}</span>
        </div>
      </li>
    ))}
  </ul>
);

export const SubmissionsList: React.FC<ListProps> = (props) => {
  const wide = useMediaQuery(TABLE_BREAKPOINT);
  return wide ? <SubmissionsTable {...props} /> : <SubmissionsCards papers={props.papers} />;
};

const SKELETON_ROWS = 5;

/** Loading placeholder with the real columns and the real row height, so nothing jumps when the data arrives. */
export const SubmissionsSkeleton: React.FC<{ sort: SortState }> = ({ sort }) => {
  const wide = useMediaQuery(TABLE_BREAKPOINT);
  const rows = Array.from({ length: SKELETON_ROWS }, (_, i) => i);
  return (
    <div data-testid="submissions-skeleton">
      <p role="status" className="sr-only">
        Loading submissions…
      </p>
      {wide ? (
        <TableFrame caption="Loading submissions" sort={sort}>
          {rows.map((i) => (
            <tr key={i} data-skeleton-row aria-hidden="true">
              {COLUMNS.map((c) => (
                <td key={c.id} className={CELL}>
                  <div className={`${CONTENT} gap-2`}>
                    <Skeleton className="h-3.5 w-4/5" />
                    {c.id === 'id' || c.id === 'submitted' ? null : (
                      <Skeleton className="h-3 w-3/5" />
                    )}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </TableFrame>
      ) : (
        <ul aria-hidden="true" className="divide-y divide-slate-200">
          {rows.map((i) => (
            <li key={i} data-skeleton-row className="space-y-3 px-4 py-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-[60px] w-full" />
              <Skeleton className="h-5 w-2/3" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
