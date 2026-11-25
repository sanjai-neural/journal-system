import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { PaperStatus } from '@journal/shared-types';
import { useAdminPapers } from '../../hooks/useAdmin.js';
import { SubmissionsList } from '../../components/admin/SubmissionsList.js';
import {
  Alert,
  Card,
  EmptyState,
  PageHeader,
  Pagination,
  SelectInput,
  TableSkeleton,
  TextInput,
} from '../../components/ui/index.js';
import { humanize } from '../../utils/format.js';

const STATUSES = Object.values(PaperStatus).filter((s) => s !== 'DRAFT');

export const AdminPapersPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const search = params.get('search') ?? '';
  const category = params.get('subjectCategory') ?? '';
  const page = Number(params.get('page') ?? '1');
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

  const { data, isLoading, isError, isFetching } = useAdminPapers({
    status: status || undefined,
    search: search || undefined,
    subjectCategory: category || undefined,
    page,
    pageSize: 15,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Submissions"
        subtitle="Triage, assign reviewers and decide. Drafts are never shown to editors."
      />

      <Card>
        <div className="grid gap-4 border-b border-slate-100 p-5 md:grid-cols-3">
          <TextInput
            label="Search"
            type="search"
            placeholder="Title, manuscript ID, author name or e-mail"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search submissions"
          />
          <SelectInput
            label="Status"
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
            value={category}
            onChange={(e) => update({ subjectCategory: e.target.value, page: '' })}
            placeholder="e.g. Computer Science"
          />
        </div>

        {isError ? (
          <div className="p-5">
            <Alert tone="error">Submissions could not be loaded.</Alert>
          </div>
        ) : isLoading ? (
          <TableSkeleton rows={8} cols={5} />
        ) : data && data.items.length > 0 ? (
          <div className={isFetching ? 'opacity-70 transition-opacity' : ''}>
            <SubmissionsList papers={data.items} />
            <Pagination
              page={data.meta.page}
              totalPages={data.meta.totalPages}
              totalCount={data.meta.totalCount}
              onPageChange={(n) => update({ page: String(n) })}
            />
          </div>
        ) : (
          <EmptyState
            icon={<Search className="h-7 w-7" />}
            title="No submissions match these filters"
            description="Adjust the status, category or search term. New submissions appear here as soon as authors submit them."
          />
        )}
      </Card>
    </div>
  );
};
