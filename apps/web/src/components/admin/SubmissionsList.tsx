import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { AdminPaperListItemDTO } from '@journal/shared-types';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { formatTableDate } from '../../utils/format.js';
import { Skeleton } from '../ui/index.js';
import { PaperStatusBadge } from '../papers/PaperStatusBadge.js';
import { EvaluatorsCell } from './EvaluatorsCell.js';
import { DirectBadge } from './direct/DirectBadge.js';
import { DirectPublishDialog } from './direct/DirectPublishDialog.js';
import { PaperRowActions } from './direct/PaperRowActions.js';
import {
  AgreementCell,
  DecideCell,
  DueCell,
  ProgressCell,
  RecommendationsCell,
  ScoreCell,
} from './submissions/ReviewCells.js';
import { SUBMISSION_PAGES, type ColumnId } from './submissions/pages.js';
import { type SortKey, type SortState } from './submissions/filters.js';

export { DEFAULT_SORT, SORT_KEYS, type SortKey, type SortState } from './submissions/filters.js';

/**
 * Below this width each submission becomes a stacked card instead of a table row (no horizontal scrolling): beside the
 * left menu, a narrower window has no room for the columns.
 */
export const TABLE_BREAKPOINT = '(min-width: 1280px)';

/** The direction a column starts with: newest first for numbers and dates, A to Z and lifecycle order otherwise. */
const FIRST_ORDER: Record<SortKey, SortState['sortOrder']> = {
  paperNumber: 'desc',
  title: 'asc',
  status: 'asc',
  submittedAt: 'desc',
  updatedAt: 'desc',
};
export const nextSort = (current: SortState, key: SortKey): SortState =>
  current.sortBy === key
    ? { sortBy: key, sortOrder: current.sortOrder === 'asc' ? 'desc' : 'asc' }
    : { sortBy: key, sortOrder: FIRST_ORDER[key] };

/** What a page changes about the shared cells. */
export interface ListOptions {
  /** Opens the direct-publication dialog for a row; the row menu exists only when this is given. */
  onPublishDirectly?: (paper: AdminPaperListItemDTO) => void;
  columns?: ColumnId[];
  revisionTag?: boolean;
  showUpdated?: boolean;
}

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

/** A revised manuscript that came back for another round. */
const RevisionTag: React.FC<{ paper: AdminPaperListItemDTO; show?: boolean }> = ({
  paper,
  show,
}) =>
  show && paper.status === 'REVISION_SUBMITTED' ? (
    <span
      data-tag="revision"
      className="mr-1 inline-block rounded border border-teal-300 bg-teal-100 px-1 text-[11px] font-semibold leading-4 text-teal-800"
    >
      Revision
    </span>
  ) : null;

interface ColumnDefinition {
  label: string;
  sortKey?: SortKey;
  /** Fixed; the title takes what is left. Beside the left menu the table is about 980 px wide. */
  width: string;
  /** How many lines the loading placeholder draws. */
  lines: 1 | 2;
  cell: (paper: AdminPaperListItemDTO, options: ListOptions) => React.ReactNode;
}

/** Under the paper's ID: the "Direct" badge, or the row menu while direct publication is possible. */
const PathMarker: React.FC<{
  paper: AdminPaperListItemDTO;
  onPublishDirectly?: ListOptions['onPublishDirectly'];
}> = ({ paper, onPublishDirectly }) => (
  <>
    <DirectBadge reviewPath={paper.reviewPath} />
    {onPublishDirectly ? (
      <PaperRowActions paper={paper} onPublishDirectly={onPublishDirectly} />
    ) : null}
  </>
);

/** One definition per column drives the header AND the cells, so a label can never sit over the wrong content. */
export const COLUMN_DEFINITIONS: Record<ColumnId, ColumnDefinition> = {
  id: {
    label: 'ID',
    sortKey: 'paperNumber',
    width: 'w-[112px]',
    lines: 1,
    cell: (p, o) => (
      <div data-cell="id" className="flex flex-col items-start gap-1">
        <span
          data-testid="paper-code"
          className="block whitespace-nowrap font-mono text-xs text-indigo-700"
        >
          {p.paperCode}
        </span>
        <PathMarker paper={p} onPublishDirectly={o.onPublishDirectly} />
      </div>
    ),
  },
  title: {
    label: 'Title',
    sortKey: 'title',
    width: '',
    lines: 2,
    cell: (p, o) => (
      <div data-cell="title" className="min-w-0">
        <TitleLink paper={p} />
        <p className="mt-0.5 truncate text-xs leading-4 text-slate-600">
          <RevisionTag paper={p} show={o.revisionTag} />
          {p.subjectCategory}
          {p.journalName ? ` · ${p.journalName}` : ''} · v{p.currentVersion}
        </p>
      </div>
    ),
  },
  submitter: {
    label: 'Submitted by',
    width: 'w-[128px]',
    lines: 2,
    cell: (p) => (
      <div data-cell="submitter" className="min-w-0">
        <p className="truncate leading-5 text-slate-900" title={p.submittingUser.name}>
          {p.submittingUser.name}
        </p>
        <p className="truncate text-xs leading-4 text-slate-600" title={p.submittingUser.email}>
          {p.submittingUser.email}
        </p>
      </div>
    ),
  },
  evaluators: {
    label: 'Evaluators',
    width: 'w-[264px]',
    lines: 2,
    cell: (p) => (
      <div data-cell="evaluators">
        <EvaluatorsCell paper={p} />
      </div>
    ),
  },
  status: {
    label: 'Status',
    sortKey: 'status',
    width: 'w-[156px]',
    lines: 2,
    cell: (p) => (
      <div data-cell="status" className="flex flex-col items-start">
        <PaperStatusBadge status={p.status} compact />
        <p className="mt-1 whitespace-nowrap text-xs leading-4 text-slate-600">{progressText(p)}</p>
      </div>
    ),
  },
  submitted: {
    label: 'Submitted',
    sortKey: 'submittedAt',
    width: 'w-[112px]',
    lines: 1,
    cell: (p, o) => (
      <div data-cell="submitted">
        <time
          dateTime={p.submittedAt ?? undefined}
          className="block whitespace-nowrap tabular-nums"
        >
          {formatTableDate(p.submittedAt)}
        </time>
        {o.showUpdated ? (
          <p data-updated className="text-xs leading-4 text-slate-600">
            Updated
            <time dateTime={p.updatedAt} className="block whitespace-nowrap tabular-nums">
              {formatTableDate(p.updatedAt)}
            </time>
          </p>
        ) : null}
      </div>
    ),
  },
  progress: {
    label: 'Progress',
    width: 'w-[112px]',
    lines: 1,
    cell: (p) => (
      <div data-cell="progress">
        <ProgressCell paper={p} />
      </div>
    ),
  },
  due: {
    label: 'Review due',
    width: 'w-[264px]',
    lines: 2,
    cell: (p) => (
      <div data-cell="due">
        <DueCell paper={p} />
      </div>
    ),
  },
  recommendations: {
    label: 'Recommendations',
    width: 'w-[312px]',
    lines: 2,
    cell: (p) => (
      <div data-cell="recommendations">
        <RecommendationsCell paper={p} />
      </div>
    ),
  },
  score: {
    label: 'Average',
    width: 'w-[88px]',
    lines: 1,
    cell: (p) => (
      <div data-cell="score">
        <ScoreCell paper={p} />
      </div>
    ),
  },
  agreement: {
    label: 'Agreement',
    width: 'w-[112px]',
    lines: 1,
    cell: (p) => (
      <div data-cell="agreement">
        <AgreementCell paper={p} />
      </div>
    ),
  },
  decide: {
    label: 'Decision',
    width: 'w-[152px]',
    lines: 1,
    cell: (p) => (
      <div data-cell="decide">
        <DecideCell paper={p} />
      </div>
    ),
  },
};

const DEFAULT_COLUMNS = SUBMISSION_PAGES.new.columns;

// the same horizontal padding and left alignment for every header and cell; one vertical-align rule for every cell
const PAD = 'px-2 text-left align-middle';
const HEAD = `${PAD} sticky top-[65px] z-10 whitespace-nowrap bg-slate-50 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600 shadow-[inset_0_-1px_0_#e2e8f0]`;
const CELL = `${PAD} py-3 text-sm font-normal text-slate-700`;
/** Height of the tallest cell content (two evaluator lines): 60 px, giving 85 px rows. */
const CONTENT = 'flex h-[60px] flex-col justify-center';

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
  columns: ColumnId[];
  sort: SortState;
  onSort?: (next: SortState) => void;
  children: React.ReactNode;
}> = ({ caption, columns, sort, onSort, children }) => (
  <table className="w-full table-fixed text-left">
    <caption className="sr-only">{caption}</caption>
    <colgroup>
      {columns.map((id) => (
        <col key={id} className={COLUMN_DEFINITIONS[id].width} />
      ))}
    </colgroup>
    <thead>
      <tr>
        {columns.map((id) => {
          const { label, sortKey } = COLUMN_DEFINITIONS[id];
          return (
            <th
              key={id}
              scope="col"
              data-column={id}
              aria-sort={
                sortKey && sort.sortBy === sortKey
                  ? sort.sortOrder === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : undefined
              }
              className={HEAD}
            >
              {sortKey ? (
                <SortHeader label={label} sortKey={sortKey} sort={sort} onSort={onSort} />
              ) : (
                label
              )}
            </th>
          );
        })}
      </tr>
    </thead>
    <tbody className="divide-y divide-slate-200">{children}</tbody>
  </table>
);

interface ListProps extends ListOptions {
  papers: AdminPaperListItemDTO[];
  sort: SortState;
  onSort: (next: SortState) => void;
  caption?: string;
}

const SubmissionsTable: React.FC<ListProps> = (props) => {
  const { papers, sort, onSort, columns = DEFAULT_COLUMNS, caption } = props;
  return (
    <TableFrame
      caption={caption ?? 'Submitted manuscripts'}
      columns={columns}
      sort={sort}
      onSort={onSort}
    >
      {papers.map((p) => (
        <tr key={p.id} className="hover:bg-slate-50">
          {columns.map((id) =>
            id === 'id' ? (
              <th key={id} scope="row" className={CELL}>
                {COLUMN_DEFINITIONS[id].cell(p, props)}
              </th>
            ) : (
              <td key={id} className={CELL}>
                {COLUMN_DEFINITIONS[id].cell(p, props)}
              </td>
            ),
          )}
        </tr>
      ))}
    </TableFrame>
  );
};

/** The columns a card folds into its heading instead of drawing as a block of its own. */
const IN_CARD_HEADING: ColumnId[] = ['id', 'title', 'submitter', 'submitted'];

/** Narrow screens: title, then who submitted it and when, then one block per remaining column. */
const SubmissionsCards: React.FC<ListProps> = (props) => {
  const { papers, columns = DEFAULT_COLUMNS, revisionTag, showUpdated, caption } = props;
  const { onPublishDirectly } = props;
  return (
    <ul aria-label={caption ?? 'Submitted manuscripts'} className="divide-y divide-slate-200">
      {papers.map((p) => (
        <li key={p.id} aria-labelledby={`title-${p.id}`} className="space-y-2 px-4 py-3">
          <div data-part="title">
            <TitleLink paper={p} id={`title-${p.id}`} />
            <p className="mt-0.5 text-xs leading-4 text-slate-600">
              <RevisionTag paper={p} show={revisionTag} />
              <span className="font-mono text-indigo-700">{p.paperCode}</span> · {p.subjectCategory}
              {p.journalName ? ` · ${p.journalName}` : ''} · v{p.currentVersion}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2 empty:hidden">
              <PathMarker paper={p} onPublishDirectly={onPublishDirectly} />
            </div>
          </div>
          <p data-part="submitter" className="break-words text-xs leading-4 text-slate-600">
            <span className="text-sm text-slate-900">{p.submittingUser.name}</span> ·{' '}
            <time dateTime={p.submittedAt ?? undefined} className="tabular-nums">
              {formatTableDate(p.submittedAt)}
            </time>
            {showUpdated ? (
              <span className="tabular-nums"> · Updated {formatTableDate(p.updatedAt)}</span>
            ) : null}
          </p>
          {columns
            .filter((id) => !IN_CARD_HEADING.includes(id))
            .map((id) =>
              id === 'status' ? (
                <div key={id} data-part="status" className="flex flex-wrap items-center gap-2">
                  <PaperStatusBadge status={p.status} compact />
                  <span className="text-xs text-slate-600">{progressText(p)}</span>
                </div>
              ) : (
                <div key={id} data-part={id} className="text-sm text-slate-700">
                  {id === 'evaluators' ? (
                    <EvaluatorsCell paper={p} />
                  ) : id === 'score' ? (
                    <div className="flex items-center gap-1 text-sm">
                      <span className="text-xs text-slate-600">Average score:</span>
                      <ScoreCell paper={p} />
                    </div>
                  ) : (
                    COLUMN_DEFINITIONS[id].cell(p, props)
                  )}
                </div>
              ),
            )}
        </li>
      ))}
    </ul>
  );
};

export const SubmissionsList: React.FC<Omit<ListProps, 'onPublishDirectly'>> = (props) => {
  const wide = useMediaQuery(TABLE_BREAKPOINT);
  const [target, setTarget] = useState<AdminPaperListItemDTO | null>(null);
  const List = wide ? SubmissionsTable : SubmissionsCards;
  return (
    <>
      <List {...props} onPublishDirectly={setTarget} />
      {target ? <DirectPublishDialog paper={target} onClose={() => setTarget(null)} /> : null}
    </>
  );
};

const SKELETON_ROWS = 5;

/** Loading placeholder with the real columns and the real row height, so nothing jumps when the data arrives. */
export const SubmissionsSkeleton: React.FC<{ sort: SortState; columns?: ColumnId[] }> = ({
  sort,
  columns = DEFAULT_COLUMNS,
}) => {
  const wide = useMediaQuery(TABLE_BREAKPOINT);
  const rows = Array.from({ length: SKELETON_ROWS }, (_, i) => i);
  return (
    <div data-testid="submissions-skeleton">
      <p role="status" className="sr-only">
        Loading submissions…
      </p>
      {wide ? (
        <TableFrame caption="Loading submissions" columns={columns} sort={sort}>
          {rows.map((i) => (
            <tr key={i} data-skeleton-row aria-hidden="true">
              {columns.map((id) => (
                <td key={id} className={CELL}>
                  <div className={`${CONTENT} gap-2`}>
                    <Skeleton className="h-3.5 w-4/5" />
                    {COLUMN_DEFINITIONS[id].lines === 2 ? <Skeleton className="h-3 w-3/5" /> : null}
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
