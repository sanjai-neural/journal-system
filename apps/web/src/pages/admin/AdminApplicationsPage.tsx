import React, { useState } from 'react';
import { Search } from 'lucide-react';
import type { ApplicationStatus } from '@journal/shared-types';
import {
  Alert,
  Badge,
  Button,
  DataTable,
  EmptyState,
  PageHeader,
  Pagination,
  TableSkeleton,
  Tabs,
  Td,
  TextInput,
  Th,
} from '../../components/ui/index.js';
import {
  ApplicationReviewModal,
  STATUS_TONE,
} from '../../components/admin/ApplicationReviewModal.js';
import { Seo } from '../../components/layout/Seo.js';
import { useApplicationQueue } from '../../hooks/useApplications.js';
import { formatDate } from '../../utils/format.js';

type TabId = ApplicationStatus | 'ALL';
const PAGE_SIZE = 15;

export const AdminApplicationsPage: React.FC = () => {
  const [tab, setTab] = useState<TabId>('PENDING');
  const [page, setPage] = useState(1);
  const [searchText, setSearchText] = useState('');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const { data, isLoading, isError, isFetching } = useApplicationQueue({
    status: tab === 'ALL' ? undefined : tab,
    q: query || undefined,
    page,
    pageSize: PAGE_SIZE,
  });
  const counts = data?.data.counts;
  const items = data?.data.items ?? [];

  const table = (
    <div className="space-y-4">
      {isError ? (
        <Alert tone="error">The applications could not be loaded. Please try again.</Alert>
      ) : isLoading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            query
              ? 'No applications match your search'
              : tab === 'PENDING'
                ? 'No applications are waiting'
                : 'No applications here yet'
          }
          description={
            query
              ? 'Try a different name, e-mail or discipline.'
              : 'Applications submitted through the public “Become an evaluator” page will appear here.'
          }
        />
      ) : (
        <>
          <DataTable caption="Evaluator applications">
            <thead>
              <tr>
                <Th>Applicant</Th>
                <Th>Affiliation</Th>
                <Th>Discipline</Th>
                <Th>Submitted</Th>
                <Th>Status</Th>
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((a) => (
                <tr key={a.id}>
                  <Td>
                    <div className="font-medium text-slate-900">
                      {a.firstName} {a.lastName}
                    </div>
                    <div className="text-xs text-slate-600">{a.email}</div>
                  </Td>
                  <Td>{a.affiliation}</Td>
                  <Td>{a.discipline}</Td>
                  <Td>{formatDate(a.createdAt)}</Td>
                  <Td>
                    <Badge tone={STATUS_TONE[a.status]}>{a.status}</Badge>
                  </Td>
                  <Td className="text-right">
                    <Button
                      size="sm"
                      variant={a.status === 'PENDING' ? 'primary' : 'secondary'}
                      onClick={() => setOpenId(a.id)}
                      aria-label={`${a.status === 'PENDING' ? 'Review' : 'View'} application from ${a.firstName} ${a.lastName}`}
                    >
                      {a.status === 'PENDING' ? 'Review' : 'View'}
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <Pagination
            page={data?.meta.page ?? 1}
            totalPages={data?.meta.totalPages ?? 1}
            totalCount={data?.meta.totalCount}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );

  const label = (title: string, key: ApplicationStatus | null) => ({
    id: key ?? 'ALL',
    label: title,
    badge: counts ? (
      <Badge tone={key ? STATUS_TONE[key] : 'slate'}>
        {key ? counts[key] : counts.PENDING + counts.APPROVED + counts.REJECTED}
      </Badge>
    ) : undefined,
    content: table,
  });

  return (
    <div className="space-y-6">
      <Seo title="Evaluator applications" />
      <PageHeader
        title="Evaluator applications"
        subtitle="Review people who applied to join the reviewer panel. Approving creates the normal single-use invitation."
      />

      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQuery(searchText.trim());
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <TextInput
          containerClassName="w-full max-w-sm"
          label="Search applications"
          type="search"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          help="Name, e-mail, affiliation or discipline."
        />
        <Button
          type="submit"
          variant="secondary"
          icon={<Search className="h-4 w-4" aria-hidden="true" />}
        >
          Search
        </Button>
        {query ? (
          <Button
            variant="ghost"
            onClick={() => {
              setSearchText('');
              setQuery('');
              setPage(1);
            }}
          >
            Clear search
          </Button>
        ) : null}
        {isFetching && !isLoading ? (
          <span className="pb-2 text-xs text-slate-500" role="status">
            Updating…
          </span>
        ) : null}
      </form>

      <Tabs
        label="Application status"
        activeId={tab}
        onChange={(id) => {
          setTab(id as TabId);
          setPage(1);
        }}
        tabs={[
          label('Pending', 'PENDING'),
          label('Approved', 'APPROVED'),
          label('Rejected', 'REJECTED'),
          label('All', null),
        ]}
      />

      <ApplicationReviewModal applicationId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
};
