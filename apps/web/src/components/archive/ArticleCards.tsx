import React from 'react';
import { Link } from 'react-router-dom';
import type { PublicArticleSummaryDTO } from '@journal/shared-types';
import { Badge } from '../ui/index.js';
import { formatDate } from '../../utils/format.js';
import { pagesText, placementText } from './placement.js';
import { ReviewNotice } from './ReviewNotice.js';
import { journalBasePath } from '../../utils/journal-path.js';

/** The article summaries of the archive search and of the Online First list. */
export const ArticleCards: React.FC<{
  articles: PublicArticleSummaryDTO[];
  headingLevel?: 'h2' | 'h3';
  journalSlug?: string;
}> = ({ articles, headingLevel = 'h2', journalSlug }) => {
  const base = journalBasePath(journalSlug);
  const Heading = headingLevel;
  return (
    <ul className="space-y-4">
      {articles.map((a) => {
        // The badge already says "Online First": the line beside it then only adds the pages.
        const placed = a.isOnlineFirst && a.volume === null ? pagesText(a) : placementText(a);
        return (
          <li key={a.id}>
            <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                <Badge tone="slate">{a.subjectCategory}</Badge>
                {a.isOnlineFirst ? <Badge tone="sky">Online First</Badge> : null}
                {placed ? <span>{placed}</span> : null}
                <span>· Published {formatDate(a.publishedAt)}</span>
                {a.isRetracted ? <Badge tone="rose">Retracted</Badge> : null}
              </div>
              <Heading className="mt-2 break-words font-serif text-lg font-bold leading-snug text-slate-900">
                <Link
                  to={`${base}/archive/${a.id}`}
                  className="hover:text-indigo-800 hover:underline"
                >
                  {a.title}
                </Link>
              </Heading>
              <p className="mt-1 text-sm text-slate-700">
                {a.authors.map((x) => x.name).join(', ')}
              </p>
              <div className="mt-1 empty:hidden">
                <ReviewNotice notice={a.reviewNotice} />
              </div>
              <p className="mt-2 line-clamp-3 font-serif text-sm leading-relaxed text-slate-600">
                {a.abstract}
              </p>
              {a.doi ? (
                <p className="mt-2 break-all font-mono text-[11px] text-slate-600">DOI: {a.doi}</p>
              ) : null}
            </article>
          </li>
        );
      })}
    </ul>
  );
};
