import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, Search } from 'lucide-react';
import type { PublicArticleSummaryDTO } from '@journal/shared-types';
import { useArchiveSearch, useArchiveVolumes } from '../../hooks/useArchive.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Pagination,
  SelectInput,
  Skeleton,
  TextInput,
} from '../../components/ui/index.js';
import { formatDate } from '../../utils/format.js';

const citationLine = (a: PublicArticleSummaryDTO): string => {
  const pages = a.startPage
    ? `, pp. ${a.startPage}${a.endPage ? `–${a.endPage}` : ''}`
    : a.articleNumber
      ? `, ${a.articleNumber}`
      : '';
  return `Vol. ${a.volume}, Issue ${a.issue}${pages}`;
};

export const ArchivePage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const [query, setQuery] = useState(get('query'));
  const page = Number(params.get('page') ?? '1');

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const volume = get('volume') ? Number(get('volume')) : undefined;
  const issue = get('issue') ? Number(get('issue')) : undefined;
  const { data, isLoading, isError, isFetching } = useArchiveSearch({
    query: get('query') || undefined,
    author: get('author') || undefined,
    category: get('category') || undefined,
    volume,
    issue,
    sort: (get('sort') as 'newest' | 'oldest' | 'title') || 'newest',
    page,
    pageSize: 10,
  });
  const volumes = useArchiveVolumes();
  const issuesOfVolume = volumes.data?.find((v) => v.volume === volume)?.issues ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="space-y-2">
        <Badge tone="emerald">Open access</Badge>
        <h1 className="font-serif text-3xl font-bold text-slate-900">Journal archive</h1>
        <p className="max-w-2xl text-sm text-slate-600">
          Browse peer-reviewed articles published in this journal. All articles are free to read and
          download.
        </p>
      </header>

      <form
        role="search"
        aria-label="Search the archive"
        onSubmit={(e) => {
          e.preventDefault();
          update({ query: query.trim(), page: '' });
        }}
        className="flex flex-col gap-3 sm:flex-row"
      >
        <div className="flex-1">
          <TextInput
            label="Search articles"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Title, abstract, keyword or DOI"
          />
        </div>
        <div className="flex items-end">
          <Button type="submit" icon={<Search className="h-4 w-4" />}>
            Search
          </Button>
        </div>
      </form>

      <div className="grid gap-8 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside aria-label="Filters" className="space-y-5">
          <Card>
            <div className="space-y-4 p-4">
              <SelectInput
                label="Volume"
                value={get('volume')}
                onChange={(e) => update({ volume: e.target.value, issue: '', page: '' })}
              >
                <option value="">All volumes</option>
                {volumes.data?.map((v) => (
                  <option key={v.volume} value={v.volume}>
                    Volume {v.volume}
                  </option>
                ))}
              </SelectInput>
              <SelectInput
                label="Issue"
                value={get('issue')}
                disabled={!volume}
                onChange={(e) => update({ issue: e.target.value, page: '' })}
              >
                <option value="">All issues</option>
                {issuesOfVolume.map((i) => (
                  <option key={i.issue} value={i.issue}>
                    Issue {i.issue} ({i.articleCount})
                  </option>
                ))}
              </SelectInput>
              <TextInput
                label="Subject"
                value={get('category')}
                onChange={(e) => update({ category: e.target.value, page: '' })}
                placeholder="e.g. Computer Science"
              />
              <TextInput
                label="Author"
                value={get('author')}
                onChange={(e) => update({ author: e.target.value, page: '' })}
                placeholder="Surname or first name"
              />
              <SelectInput
                label="Sort by"
                value={get('sort') || 'newest'}
                onChange={(e) => update({ sort: e.target.value, page: '' })}
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="title">Title (A–Z)</option>
              </SelectInput>
              {params.toString() ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setParams({}, { replace: true });
                  }}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  Clear all filters
                </button>
              ) : null}
            </div>
          </Card>
        </aside>

        <section aria-label="Search results" aria-busy={isFetching} className="space-y-4">
          {isError ? (
            <Alert tone="error">
              The archive could not be loaded right now. Please try again shortly.
            </Alert>
          ) : null}
          {isLoading ? (
            Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-36 w-full rounded-xl" />
            ))
          ) : data && data.items.length > 0 ? (
            <>
              <p className="text-xs text-slate-500" aria-live="polite">
                {data.meta.totalCount} article{data.meta.totalCount === 1 ? '' : 's'}
              </p>
              <ul className="space-y-4">
                {data.items.map((a) => (
                  <li key={a.id}>
                    <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <Badge tone="slate">{a.subjectCategory}</Badge>
                        <span>{citationLine(a)}</span>
                        <span>· Published {formatDate(a.publishedAt)}</span>
                        {a.isRetracted ? <Badge tone="rose">Retracted</Badge> : null}
                      </div>
                      <h2 className="mt-2 font-serif text-lg font-bold leading-snug text-slate-900">
                        <Link
                          to={`/archive/${a.id}`}
                          className="hover:text-indigo-800 hover:underline"
                        >
                          {a.title}
                        </Link>
                      </h2>
                      <p className="mt-1 text-sm text-slate-700">
                        {a.authors.map((x) => x.name).join(', ')}
                      </p>
                      <p className="mt-2 line-clamp-3 font-serif text-sm leading-relaxed text-slate-600">
                        {a.abstract}
                      </p>
                      {a.doi ? (
                        <p className="mt-2 font-mono text-[11px] text-slate-500">DOI: {a.doi}</p>
                      ) : null}
                    </article>
                  </li>
                ))}
              </ul>
              <Pagination
                page={data.meta.page}
                totalPages={data.meta.totalPages}
                onPageChange={(n) => update({ page: String(n) })}
              />
            </>
          ) : (
            <Card>
              <EmptyState
                icon={<BookOpen className="h-7 w-7" />}
                title="No published articles found"
                description="Try a different search term or clear the filters. Newly accepted articles appear here as soon as they are published."
              />
            </Card>
          )}
        </section>
      </div>
    </div>
  );
};
