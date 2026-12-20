import React, { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { BookOpen, SlidersHorizontal, Search } from 'lucide-react';
import { useArchiveSearch, useArchiveVolumes, usePublicIssues } from '../../hooks/useArchive.js';
import { ArticleCards } from '../../components/archive/ArticleCards.js';
import { IssueBrowser } from '../../components/archive/IssueBrowser.js';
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
import { journalBasePath } from '../../utils/journal-path.js';

export const ArchivePage: React.FC = () => {
  const { journalSlug } = useParams<{ journalSlug?: string }>();
  const base = journalBasePath(journalSlug);
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const [query, setQuery] = useState(get('query'));
  const [filtersOpen, setFiltersOpen] = useState(false);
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
  const { data, isLoading, isError, isFetching } = useArchiveSearch(
    {
      query: get('query') || undefined,
      author: get('author') || undefined,
      category: get('category') || undefined,
      volume,
      issue,
      sort: (get('sort') as 'newest' | 'oldest' | 'title') || 'newest',
      page,
      pageSize: 10,
    },
    journalSlug,
  );
  const volumes = useArchiveVolumes(journalSlug);
  const publicIssues = usePublicIssues(journalSlug);
  // Unfiltered, one-row probe: is there anything published at all, regardless of the visitor's own
  // filters? When there is not, the search box and filter sidebar have nothing to act on, so they stay out
  // of the way (docs/ui/REDESIGN_PLAN.md stage 3).
  const anyPublished = useArchiveSearch({ sort: 'newest', page: 1, pageSize: 1 }, journalSlug);
  const nothingPublishedYet = anyPublished.data?.meta.totalCount === 0;
  // an old ?volume=&issue= link gets a way to that issue's own page
  const chosenIssue = publicIssues.data?.find((i) => i.volume === volume && i.issue === issue);
  const filtered = Boolean(params.toString());
  const issuesOfVolume = volumes.data?.find((v) => v.volume === volume)?.issues ?? [];

  const filterFields = (
    <div className="flex flex-col gap-3">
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
          className="self-start text-xs font-semibold text-accent-700 hover:text-accent-900"
        >
          Clear all filters
        </button>
      ) : null}
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="space-y-4 rounded-xl border border-accent-100 bg-accent-50 p-6 sm:p-8">
        <div className="space-y-2">
          <Badge tone="emerald">Open access</Badge>
          <h1 className="font-serif text-3xl font-bold text-slate-900">Journal archive</h1>
          <p className="max-w-2xl text-sm text-slate-700">
            Browse peer-reviewed articles published in this journal. All articles are free to read
            and download.
          </p>
          <nav aria-label="Archive sections" className="flex flex-wrap gap-x-5 gap-y-1 pt-1">
            <Link
              to={`${base}/archive/current-issue`}
              className="text-sm font-semibold text-accent-700 underline underline-offset-2"
            >
              Current issue
            </Link>
            <Link
              to={`${base}/archive/online-first`}
              className="text-sm font-semibold text-accent-700 underline underline-offset-2"
            >
              Online First
            </Link>
            <a
              href={`${base}/rss.xml`}
              className="text-sm font-semibold text-accent-700 underline underline-offset-2"
            >
              RSS feed
            </a>
          </nav>
        </div>
        {nothingPublishedYet ? null : (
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
        )}
      </header>
      {chosenIssue ? (
        <Alert tone="info">
          These are the articles of Volume {chosenIssue.volume}, Issue {chosenIssue.issue}.{' '}
          <Link to={`${base}/archive/issues/${chosenIssue.id}`} className="font-semibold underline">
            Open its table of contents
          </Link>
        </Alert>
      ) : null}
      {filtered ? null : <IssueBrowser journalSlug={journalSlug} />}

      <div className="lg:flex lg:items-start lg:gap-6">
        {nothingPublishedYet ? null : (
          <aside className="lg:w-64 lg:shrink-0">
            <button
              type="button"
              aria-expanded={filtersOpen}
              aria-controls="archive-filters"
              onClick={() => setFiltersOpen((open) => !open)}
              className="mb-3 flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 lg:hidden"
            >
              <span className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" /> Filters
              </span>
            </button>
            <div
              id="archive-filters"
              className={`${filtersOpen ? 'block' : 'hidden'} rounded-xl border border-slate-200 bg-white p-4 lg:block`}
            >
              {filterFields}
            </div>
          </aside>
        )}

        <section
          aria-label="Search results"
          aria-busy={isFetching}
          className="mt-6 flex-1 space-y-4 lg:mt-0"
        >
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
              <ArticleCards articles={data.items} journalSlug={journalSlug} />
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
                description={
                  nothingPublishedYet
                    ? 'Newly accepted articles appear here as soon as they are published.'
                    : 'Try a different search term or clear the filters. Newly accepted articles appear here as soon as they are published.'
                }
              />
            </Card>
          )}
        </section>
      </div>
    </div>
  );
};
