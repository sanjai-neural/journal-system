import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useAdminPapers } from '../../hooks/useAdmin.js';
import { SubmissionsList, SubmissionsSkeleton } from '../../components/admin/SubmissionsList.js';
import { EvaluatorStatusLegend } from '../../components/admin/EvaluatorStatusDot.js';
import { FilterBar } from '../../components/admin/submissions/FilterBar.js';
import {
  applyChange,
  CLEARED,
  isFiltering,
  readFilters,
  redirectForOldLink,
  toApiParams,
  writeFilters,
  type SubmissionFilters,
} from '../../components/admin/submissions/filters.js';
import {
  SUBMISSION_PAGES,
  type SubmissionPageConfig,
  type SubmissionPageId,
} from '../../components/admin/submissions/pages.js';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Pagination,
} from '../../components/ui/index.js';

export const PAGE_SIZE = 15;

/** The filters of one page, read from and written to the address bar. */
export function useSubmissionFilters(page: SubmissionPageConfig) {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params, page);
  // a debounced field commits from an older render: always build on what the address says now
  const latest = useRef(filters);
  latest.current = filters;
  const change = useCallback(
    (patch: Partial<SubmissionFilters>, options: { replace?: boolean } = {}) => {
      const next = applyChange(latest.current, patch);
      latest.current = next;
      setParams(writeFilters(next), { replace: options.replace ?? false });
    },
    [setParams],
  );
  return { params, filters, change };
}

const SubmissionsStage: React.FC<{ page: SubmissionPageConfig }> = ({ page }) => {
  const { filters, change } = useSubmissionFilters(page);
  const sort = { sortBy: filters.sortBy, sortOrder: filters.sortOrder };
  // sorting and filtering are done by the API over the whole result set, not just the page on screen
  const { data, isLoading, isError, isFetching, refetch } = useAdminPapers(
    toApiParams(filters, page, PAGE_SIZE),
  );
  const [resetKey, setResetKey] = useState(0);
  const clearFilters = () => {
    setResetKey((k) => k + 1);
    change(CLEARED);
  };

  // papers move between pages: if this page number no longer exists, show the last one that does
  const pastTheEnd = Boolean(data && data.items.length === 0 && data.meta.totalCount > 0);
  const lastPage = data?.meta.totalPages ?? 1;
  useEffect(() => {
    if (pastTheEnd && !isFetching && filters.page > lastPage) {
      change({ page: lastPage }, { replace: true });
    }
  }, [pastTheEnd, isFetching, filters.page, lastPage, change]);

  const filtering = isFiltering(filters);
  const searchEverywhere = new URLSearchParams();
  if (filters.search) searchEverywhere.set('search', filters.search);
  if (filters.subjectCategory) searchEverywhere.set('subjectCategory', filters.subjectCategory);

  return (
    <div className="space-y-6">
      <PageHeader title={page.title} subtitle={page.subtitle} />

      <Card>
        {/* re-created on "clear", so half-typed text cannot come back */}
        <FilterBar
          key={resetKey}
          page={page}
          filters={filters}
          onChange={change}
          onClear={clearFilters}
        />

        {isError ? (
          <div className="space-y-3 p-5">
            <Alert tone="error">Submissions could not be loaded.</Alert>
            <Button variant="secondary" onClick={() => void refetch()} loading={isFetching}>
              Try again
            </Button>
          </div>
        ) : isLoading || pastTheEnd ? (
          <SubmissionsSkeleton sort={sort} columns={page.columns} />
        ) : data && data.items.length > 0 ? (
          <div className={isFetching ? 'opacity-70 transition-opacity' : ''}>
            <SubmissionsList
              papers={data.items}
              sort={sort}
              onSort={(next) => change(next)}
              caption={`${page.title}: submitted manuscripts`}
              columns={page.columns}
              revisionTag={page.revisionTag}
              showUpdated={page.showUpdated}
            />
            {page.columns.includes('evaluators') ? <EvaluatorStatusLegend /> : null}
            <Pagination
              page={data.meta.page}
              totalPages={data.meta.totalPages}
              totalCount={data.meta.totalCount}
              onPageChange={(n) => change({ page: n })}
            />
          </div>
        ) : (
          <EmptyState
            icon={<Search className="h-7 w-7" aria-hidden="true" />}
            title={filtering ? 'No submissions match these filters' : page.empty.title}
            description={
              filtering
                ? page.advancedFilters
                  ? 'Change a filter, or clear them all.'
                  : 'Only this page was searched. Change the search, or look through all papers.'
                : page.empty.description
            }
            action={
              filtering ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear all filters
                  </Button>
                  {page.advancedFilters ? null : (
                    <Link
                      to={`/admin/papers/all?${searchEverywhere.toString()}`}
                      className="inline-flex items-center rounded-lg px-3 py-2 text-sm font-semibold text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
                    >
                      Search all papers
                    </Link>
                  )}
                </div>
              ) : undefined
            }
          />
        )}
      </Card>
    </div>
  );
};

/** The admin Submissions area: one component for the four pages, chosen by `pageId`. */
export const AdminPapersPage: React.FC<{ pageId?: SubmissionPageId }> = ({ pageId = 'new' }) => {
  const page = SUBMISSION_PAGES[pageId];
  const [params] = useSearchParams();
  const redirect = redirectForOldLink(params, page);
  if (redirect) return <Navigate to={redirect} replace />;
  // keyed: nothing typed or open on one page survives a move to another
  return <SubmissionsStage key={page.id} page={page} />;
};
