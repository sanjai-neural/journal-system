import React from 'react';
import { Link } from 'react-router-dom';
import type { PublicIssueSummaryDTO } from '@journal/shared-types';
import { usePublicIssues } from '../../hooks/useArchive.js';
import { archiveApi } from '../../services/archive.api.js';
import { Alert, Skeleton } from '../ui/index.js';
import { formatDate } from '../../utils/format.js';
import { journalBasePath } from '../../utils/journal-path.js';

/** Released issues grouped by volume, newest first. */
export const IssueBrowser: React.FC<{ journalSlug?: string }> = ({ journalSlug }) => {
  const base = journalBasePath(journalSlug);
  const { data, isLoading, isError } = usePublicIssues(journalSlug);
  if (isError) return <Alert tone="error">The list of issues could not be loaded.</Alert>;
  if (isLoading) return <Skeleton className="h-32 w-full rounded-xl" />;
  if (!data || data.length === 0) return null;

  const volumes = new Map<number, PublicIssueSummaryDTO[]>();
  for (const issue of data)
    volumes.set(issue.volume, [...(volumes.get(issue.volume) ?? []), issue]);

  return (
    <section aria-labelledby="browse-issues" className="space-y-4">
      <h2 id="browse-issues" className="font-serif text-xl font-bold text-slate-900">
        Volumes and issues
      </h2>
      {[...volumes.entries()].map(([volume, issues]) => (
        <div key={volume} className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Volume {volume} ({issues[0].volumeYear})
          </h3>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {issues.map((i) => (
              <li key={i.id}>
                <Link
                  to={`${base}/archive/issues/${i.id}`}
                  className="flex h-full gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:border-indigo-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                >
                  {i.hasCover ? (
                    <img
                      src={archiveApi.coverUrl(i.id, journalSlug)}
                      alt=""
                      className="h-20 w-14 flex-shrink-0 rounded border border-slate-200 object-cover"
                    />
                  ) : null}
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">
                      Volume {i.volume}, Issue {i.issue}
                    </span>
                    {i.title ? (
                      <span className="block break-words text-sm text-slate-700">{i.title}</span>
                    ) : null}
                    <span className="block text-xs text-slate-600">
                      {formatDate(i.releasedAt)} · {i.articleCount} article
                      {i.articleCount === 1 ? '' : 's'}
                      {i.isSpecialIssue ? ' · Special issue' : ''}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
};
