import React from 'react';
import { Link } from 'react-router-dom';
import { Star } from 'lucide-react';
import type { PublicIssueDetailDTO } from '@journal/shared-types';
import { Alert, Badge } from '../ui/index.js';
import { formatDate } from '../../utils/format.js';
import { pagesText } from './placement.js';
import { ReviewNotice } from './ReviewNotice.js';
import { journalBasePath } from '../../utils/journal-path.js';

interface Props {
  issue: PublicIssueDetailDTO;
  /** Where the cover can be loaded from, if there is one. */
  coverUrl?: string | null;
  /** In the editors' preview nothing is public yet, so article titles are not links. */
  preview?: boolean;
  /** The level of the issue's own heading. */
  headingLevel?: 'h1' | 'h2' | 'h3';
  /** Multi-journal support (AGENTS.md §3.6): which journal's own archive to link article titles into. */
  journalSlug?: string;
}

/**
 * A released issue as readers see it: cover, special-issue banner, editorial note, retraction notice and the table of
 * contents in order. The public issue page and the editors' preview both use it, so they cannot drift apart.
 */
export const IssueContents: React.FC<Props> = ({
  issue,
  coverUrl,
  preview = false,
  headingLevel = 'h1',
  journalSlug,
}) => {
  const base = journalBasePath(journalSlug);
  const Heading = headingLevel;
  const Sub = headingLevel === 'h1' ? 'h2' : headingLevel === 'h2' ? 'h3' : 'h4';
  const ItemTitle = headingLevel === 'h1' ? 'h3' : 'h4';
  return (
    <div className="space-y-6">
      {issue.isSpecialIssue ? (
        <div
          data-special-issue
          className="flex items-start gap-3 rounded-xl border border-indigo-300 bg-indigo-50 p-4 text-indigo-950"
        >
          <Star className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden="true" />
          <div className="text-sm">
            <p className="font-semibold">Special issue</p>
            {issue.guestEditors ? <p>Guest editors: {issue.guestEditors}</p> : null}
          </div>
        </div>
      ) : null}

      <header className="flex flex-col gap-5 border-b border-slate-200 pb-6 sm:flex-row">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={`Cover of Volume ${issue.volume}, Issue ${issue.issue}`}
            className="h-52 w-36 flex-shrink-0 rounded-lg border border-slate-200 object-cover shadow-sm"
          />
        ) : null}
        <div className="min-w-0 space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">
            Volume {issue.volume} ({issue.volumeYear}) · Issue {issue.issue}
          </p>
          <Heading className="break-words font-serif text-2xl font-bold text-slate-900">
            {issue.title ?? `Volume ${issue.volume}, Issue ${issue.issue}`}
          </Heading>
          <p className="text-sm text-slate-600">
            {issue.releasedAt ? `Released ${formatDate(issue.releasedAt)}` : 'Not yet released'} ·{' '}
            {issue.articleCount} article{issue.articleCount === 1 ? '' : 's'}
          </p>
          {issue.description ? (
            <p className="max-w-prose text-sm leading-relaxed text-slate-700">
              {issue.description}
            </p>
          ) : null}
        </div>
      </header>

      {issue.retractedCount > 0 ? (
        <Alert
          tone="warning"
          title={
            issue.retractedCount === 1
              ? 'One article in this issue has been retracted'
              : `${issue.retractedCount} articles in this issue have been retracted`
          }
        >
          Retracted articles stay listed with their citation record. Their full text is no longer
          distributed.
        </Alert>
      ) : null}

      {issue.editorialNote ? (
        <section aria-label="Editorial note" className="space-y-2">
          <Sub className="text-xs font-semibold uppercase tracking-wider text-slate-600">
            Editorial note
          </Sub>
          <p className="max-w-prose whitespace-pre-line font-serif text-sm leading-relaxed text-slate-800">
            {issue.editorialNote}
          </p>
        </section>
      ) : null}

      <section aria-label="Table of contents" className="space-y-3">
        <Sub className="text-xs font-semibold uppercase tracking-wider text-slate-600">
          Table of contents
        </Sub>
        <ol className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {issue.articles.map((a) => (
            <li key={a.id} className="flex flex-col gap-1 p-4 sm:flex-row sm:gap-4">
              <p className="w-32 flex-shrink-0 text-xs tabular-nums text-slate-600">
                {pagesText(a) || '—'}
              </p>
              <div className="min-w-0 space-y-1">
                <ItemTitle className="break-words font-serif text-base font-bold leading-snug text-slate-900">
                  {preview ? (
                    a.title
                  ) : (
                    <Link
                      to={`${base}/archive/${a.id}`}
                      className="hover:text-indigo-800 hover:underline"
                    >
                      {a.title}
                    </Link>
                  )}
                </ItemTitle>
                <p className="text-sm text-slate-700">{a.authors.map((x) => x.name).join(', ')}</p>
                <ReviewNotice notice={a.reviewNotice} />
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  {a.isRetracted ? <Badge tone="rose">Retracted</Badge> : null}
                  {a.doi ? <span className="break-all font-mono">DOI: {a.doi}</span> : null}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
};
