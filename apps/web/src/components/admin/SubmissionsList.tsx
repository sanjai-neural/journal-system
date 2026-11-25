import React from 'react';
import { Link } from 'react-router-dom';
import type { AdminPaperListItemDTO } from '@journal/shared-types';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { formatDate } from '../../utils/format.js';
import { PaperStatusBadge } from '../papers/PaperStatusBadge.js';
import { EvaluatorsCell } from './EvaluatorsCell.js';

/** Below this width each submission becomes a stacked card instead of a table row (no horizontal scrolling). */
export const TABLE_BREAKPOINT = '(min-width: 1024px)';

const reviewersText = (p: AdminPaperListItemDTO): string =>
  p.latestRoundNumber ? `${p.evaluatorCount}/2 · round ${p.latestRoundNumber}` : 'No round yet';

const TitleLink: React.FC<{ paper: AdminPaperListItemDTO; id?: string }> = ({ paper, id }) => (
  <Link
    id={id}
    to={`/admin/papers/${paper.id}`}
    title={paper.title}
    className="line-clamp-2 break-words rounded text-sm font-semibold leading-5 text-slate-900 hover:text-indigo-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
  >
    {paper.title}
  </Link>
);

const head =
  'bg-slate-50 px-2.5 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-600';
const cell = 'px-2.5 py-3 align-top text-sm text-slate-700';

/**
 * Wide screens. Fixed column widths so nothing is squeezed or pushed off: the title takes whatever is left (at least
 * about 320 px at 1280 px). From 1024 to 1279 px the "Submitted" column moves under the title.
 */
const SubmissionsTable: React.FC<{ papers: AdminPaperListItemDTO[] }> = ({ papers }) => (
  <table className="w-full table-fixed divide-y divide-slate-200 text-left">
    <caption className="sr-only">Submitted manuscripts</caption>
    <colgroup>
      <col className="w-[104px]" />
      <col />
      <col className="w-[256px] xl:w-[280px]" />
      <col className="hidden xl:table-column xl:w-[132px]" />
      <col className="w-[142px]" />
    </colgroup>
    <thead>
      <tr>
        <th scope="col" className={`${head} pl-4`}>
          ID
        </th>
        <th scope="col" className={head}>
          Title
        </th>
        <th scope="col" className={head}>
          Evaluators
        </th>
        <th scope="col" className={`${head} hidden xl:table-cell`}>
          Submitted
        </th>
        <th scope="col" className={`${head} pr-4`}>
          Status
        </th>
      </tr>
    </thead>
    <tbody className="divide-y divide-slate-100">
      {papers.map((p) => (
        <tr key={p.id} className="hover:bg-slate-50/70">
          <th
            scope="row"
            className={`${cell} whitespace-nowrap pl-4 text-left font-mono !text-[11px] font-semibold !text-indigo-700`}
          >
            {p.paperCode}
          </th>
          <td className={cell}>
            <TitleLink paper={p} />
            <p className="mt-0.5 truncate text-[11px] text-slate-600">
              {p.subjectCategory} · v{p.currentVersion}
            </p>
            <p
              className="truncate text-[11px] text-slate-600 xl:hidden"
              title={`${p.submittingUser.name} (${p.submittingUser.email})`}
            >
              {p.submittingUser.name} · {formatDate(p.submittedAt)}
            </p>
          </td>
          <td className={cell}>
            <EvaluatorsCell paper={p} />
          </td>
          <td className={`${cell} hidden xl:table-cell`}>
            <p
              className="truncate text-xs font-medium text-slate-900"
              title={p.submittingUser.name}
            >
              {p.submittingUser.name}
            </p>
            <p className="truncate text-[11px] text-slate-600" title={p.submittingUser.email}>
              {p.submittingUser.email}
            </p>
            <p className="mt-0.5 whitespace-nowrap text-xs">{formatDate(p.submittedAt)}</p>
          </td>
          <td className={`${cell} pr-4`}>
            <PaperStatusBadge status={p.status} compact />
            <p className="mt-1 whitespace-nowrap text-[11px] text-slate-600">{reviewersText(p)}</p>
          </td>
        </tr>
      ))}
    </tbody>
  </table>
);

/** Narrow screens: one card per submission: ID and status, title, evaluators, then who submitted it and when. */
const SubmissionsCards: React.FC<{ papers: AdminPaperListItemDTO[] }> = ({ papers }) => (
  <ul aria-label="Submitted manuscripts" className="divide-y divide-slate-100">
    {papers.map((p) => (
      <li key={p.id} aria-labelledby={`title-${p.id}`} className="space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] font-semibold text-indigo-700">{p.paperCode}</span>
          <PaperStatusBadge status={p.status} compact />
        </div>
        <div>
          <TitleLink paper={p} id={`title-${p.id}`} />
          <p className="mt-0.5 text-[11px] text-slate-600">
            {p.subjectCategory} · v{p.currentVersion}
          </p>
        </div>
        <EvaluatorsCell paper={p} />
        <p className="break-words text-[11px] text-slate-600">
          {p.submittingUser.name} · {formatDate(p.submittedAt)} · {reviewersText(p)}
        </p>
      </li>
    ))}
  </ul>
);

export const SubmissionsList: React.FC<{ papers: AdminPaperListItemDTO[] }> = ({ papers }) => {
  const wide = useMediaQuery(TABLE_BREAKPOINT);
  return wide ? <SubmissionsTable papers={papers} /> : <SubmissionsCards papers={papers} />;
};
