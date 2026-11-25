import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { PaperStatus } from '@journal/shared-types';
import { useAdminPapers } from '../../hooks/useAdmin.js';
import {
  DEFAULT_SORT,
  SORT_KEYS,
  SubmissionsList,
  SubmissionsSkeleton,
  type SortKey,
  type SortState,
} from '../../components/admin/SubmissionsList.js';
import { EvaluatorStatusLegend } from '../../components/admin/EvaluatorStatusDot.js';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Pagination,
  SelectInput,
  TextInput,
} from '../../components/ui/index.js';
import { humanize } from '../../utils/format.js';

const STATUSES = Object.values(PaperStatus).filter((s) => s !== 'DRAFT');

/** Reads the sort from the address bar, falling back to the default for anything unknown. */
const readSort = (params: URLSearchParams): SortState => {
  const sortBy = params.get('sortBy') as SortKey | null;
  const sortOrder = params.get('sortOrder');
  if (!sortBy || !SORT_KEYS.includes(sortBy)) return DEFAULT_SORT;
  return { sortBy, sortOrder: sortOrder === 'asc' ? 'asc' : 'desc' };
};

export const AdminPapersPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const search = params.get('search') ?? '';
  const category = params.get('subjectCategory') ?? '';
  const page = Number(params.get('page') ?? '1');
  const sort = readSort(params);
  const [searchInput, setSearchInput] = useState(search);

  // debounce free-text search into the URL
  useEffect(() => {
    const handle = setTimeout(() => {
      if (searchInput !== search) update({ search: searchInput, page: '' });
    }, 350);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const filtering = Boolean(status || search || category || searchInput);
  const clearFilters = () => {
    setSearchInput('');
    update({ search: '', status: '', subjectCategory: '', page: '' });
  };
  const onSort = (next: SortState) => {
    const isDefault =
      next.sortBy === DEFAULT_SORT.sortBy && next.sortOrder === DEFAULT_SORT.sortOrder;
    update({
      sortBy: isDefault ? '' : next.sortBy,
      sortOrder: isDefault ? '' : next.sortOrder,
      page: '',
    });
  };

  // sorting is done by the API over the whole result set, not just the page on screen
  const { data, isLoading, isError, isFetching, refetch } = useAdminPapers({
    status: status || undefined,
    search: search || undefined,
    subjectCategory: category || undefined,
    page,
    pageSize: 15,
    sortBy: sort.sortBy,
    sortOrder: sort.sortOrder,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Submissions"
        subtitle="Triage, assign reviewers and decide. Drafts are never shown to editors."
      />

      <Card>
        <div
          role="search"
          aria-label="Filter submissions"
          className={`grid items-end gap-3 border-b border-slate-200 p-4 ${
            filtering ? 'md:grid-cols-[1fr_1fr_1fr_auto]' : 'md:grid-cols-3'
          }`}
        >
          <TextInput
            label="Search"
            type="search"
            className="h-10"
            placeholder="Title, manuscript ID, author name or e-mail"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search submissions"
          />
          <SelectInput
            label="Status"
            className="h-10"
            value={status}
            onChange={(e) => update({ status: e.target.value, page: '' })}
          >
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </SelectInput>
          <TextInput
            label="Subject category"
            className="h-10"
            value={category}
            onChange={(e) => update({ subjectCategory: e.target.value, page: '' })}
            placeholder="e.g. Computer Science"
          />
          {filtering ? (
            <Button variant="secondary" className="h-10 whitespace-nowrap" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : null}
        </div>

        {isError ? (
          <div className="space-y-3 p-5">
            <Alert tone="error">Submissions could not be loaded.</Alert>
            <Button variant="secondary" onClick={() => void refetch()} loading={isFetching}>
              Try again
            </Button>
          </div>
        ) : isLoading ? (
          <SubmissionsSkeleton sort={sort} />
        ) : data && data.items.length > 0 ? (
          <div className={isFetching ? 'opacity-70 transition-opacity' : ''}>
            <SubmissionsList papers={data.items} sort={sort} onSort={onSort} />
            <EvaluatorStatusLegend />
            <Pagination
              page={data.meta.page}
              totalPages={data.meta.totalPages}
              totalCount={data.meta.totalCount}
              onPageChange={(n) => update({ page: String(n) })}
            />
          </div>
        ) : (
          <EmptyState
            icon={<Search className="h-7 w-7" aria-hidden="true" />}
            title={filtering ? 'No submissions match these filters' : 'No submissions yet'}
            description={
              filtering
                ? 'Adjust the search, status or subject, or clear all filters.'
                : 'New submissions appear here as soon as authors submit them.'
            }
            action={
              filtering ? (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear all filters
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>
    </div>
  );
};
