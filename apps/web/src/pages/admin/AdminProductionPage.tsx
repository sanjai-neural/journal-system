import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, ExternalLink } from 'lucide-react';
import type { ProductionQueueItemDTO, PublicationDTO } from '@journal/shared-types';
import {
  usePublicationMutations,
  useProductionQueue,
  usePublications,
} from '../../hooks/useAdmin.js';
import { adminApi } from '../../services/admin.api.js';
import { useToast } from '../../components/ui/Toast.js';
import { toErrorMessage } from '../../utils/errors.js';
import { PaperStatusBadge } from '../../components/papers/PaperStatusBadge.js';
import {
  ProductionModal,
  PublishModal,
  RetractModal,
} from '../../components/admin/PublicationModals.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  PageHeader,
  Pagination,
  SelectInput,
  TableSkeleton,
  Tabs,
  Td,
  Th,
} from '../../components/ui/index.js';
import { formatDate } from '../../utils/format.js';
import { PaymentsTable } from '../../components/admin/PaymentsTable.js';
import { DirectBadge } from '../../components/admin/direct/DirectBadge.js';

const STATE_TONE = { IN_PRODUCTION: 'amber', PUBLISHED: 'emerald', RETRACTED: 'rose' } as const;

export const AdminProductionPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const mutations = usePublicationMutations();
  const queue = useProductionQueue();
  const [state, setState] = useState('');
  const [page, setPage] = useState(1);
  const publications = usePublications({ state: state || undefined, page, pageSize: 15 });
  const [tab, setTab] = useState('queue');

  const [productionFor, setProductionFor] = useState<ProductionQueueItemDTO | null>(null);
  const [editing, setEditing] = useState<PublicationDTO | null>(null);
  const [publishing, setPublishing] = useState<PublicationDTO | null>(null);
  const [retracting, setRetracting] = useState<PublicationDTO | null>(null);

  // Deep link from the paper page: /admin/production?paperId=…
  const deepLinkPaper = params.get('paperId');
  useEffect(() => {
    if (!deepLinkPaper || !queue.data) return;
    const item = queue.data.find(
      (i) => i.paperId === deepLinkPaper && !i.publicationId && !i.feeUnpaid,
    );
    if (item) setProductionFor(item);
    const next = new URLSearchParams(params);
    next.delete('paperId');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkPaper, queue.data]);

  const toast = useToast();

  // arriving from a direct publication: the new row is marked and brought into view
  const highlighted = params.get('highlight');
  const scrollToRow = useCallback((row: HTMLTableRowElement | null) => {
    row?.scrollIntoView?.({ block: 'center' });
  }, []);

  // The queue only carries the publication id; load the full record when an action needs it.
  const openPublicationAction = async (item: ProductionQueueItemDTO, kind: 'edit' | 'publish') => {
    if (!item.publicationId) return;
    try {
      const found = await adminApi.getPublication(item.publicationId);
      if (kind === 'edit') setEditing(found);
      else setPublishing(found);
    } catch (error) {
      toast.error(toErrorMessage(error));
    }
  };

  const queueTable = (
    <Card>
      {queue.isLoading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : queue.data && queue.data.length > 0 ? (
        <DataTable caption="Accepted manuscripts awaiting or in production">
          <thead>
            <tr>
              <Th>ID</Th>
              <Th>Title</Th>
              <Th>Authors</Th>
              <Th>Stage</Th>
              <Th>
                <span className="sr-only">Actions</span>
              </Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {queue.data.map((item) => (
              <tr
                key={item.paperId}
                data-highlighted={item.paperId === highlighted || undefined}
                ref={item.paperId === highlighted ? scrollToRow : undefined}
                aria-current={item.paperId === highlighted ? 'true' : undefined}
                className={
                  item.paperId === highlighted
                    ? 'bg-indigo-50 outline outline-2 -outline-offset-2 outline-indigo-500'
                    : undefined
                }
              >
                <Td className="font-mono text-xs font-semibold text-indigo-700">
                  <span className="block whitespace-nowrap">{item.paperCode}</span>
                  <DirectBadge reviewPath={item.reviewPath} />
                </Td>
                <Td className="max-w-md">
                  <Link
                    to={`/admin/papers/${item.paperId}`}
                    className="font-semibold hover:text-indigo-700 hover:underline"
                  >
                    {item.title}
                  </Link>
                </Td>
                <Td className="text-xs">{item.authorsLabel}</Td>
                <Td>
                  <PaperStatusBadge status={item.status} />
                </Td>
                <Td>
                  <div className="flex justify-end gap-2">
                    {item.feeUnpaid ? (
                      <Badge tone="amber">Waiting for payment</Badge>
                    ) : item.status === 'ACCEPTED' ? (
                      <Button
                        size="sm"
                        onClick={() => setProductionFor(item)}
                        icon={<BookOpen className="h-3.5 w-3.5" />}
                      >
                        Move to production
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openPublicationAction(item, 'edit')}
                        >
                          Edit metadata
                        </Button>
                        <Button
                          size="sm"
                          variant="success"
                          onClick={() => openPublicationAction(item, 'publish')}
                        >
                          Publish
                        </Button>
                      </>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : (
        <EmptyState
          icon={<BookOpen className="h-7 w-7" />}
          title="Production queue is empty"
          description="Accepted manuscripts appear here so you can choose an issue, pages and a DOI before publishing."
        />
      )}
    </Card>
  );

  const publicationsTable = (
    <Card>
      <div className="border-b border-slate-100 p-5">
        <SelectInput
          label="State"
          value={state}
          onChange={(e) => {
            setState(e.target.value);
            setPage(1);
          }}
          containerClassName="max-w-xs"
        >
          <option value="">All</option>
          <option value="IN_PRODUCTION">In production</option>
          <option value="PUBLISHED">Published</option>
          <option value="RETRACTED">Retracted</option>
        </SelectInput>
      </div>
      {publications.isLoading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : publications.data && publications.data.items.length > 0 ? (
        <>
          <DataTable caption="Publication records">
            <thead>
              <tr>
                <Th>Article</Th>
                <Th>Citation</Th>
                <Th>DOI</Th>
                <Th>State</Th>
                <Th>Published</Th>
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {publications.data.items.map((p) => (
                <tr key={p.id}>
                  <Td className="max-w-sm">
                    <p className="font-semibold">{p.title}</p>
                    <p className="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-500">
                      {p.paperCode}
                      <DirectBadge reviewPath={p.reviewPath} />
                    </p>
                  </Td>
                  <Td className="text-xs">
                    {p.issueId ? (
                      <Link
                        to={`/admin/archive/issues/${p.issueId}`}
                        className="font-semibold text-indigo-700 underline underline-offset-2"
                      >
                        Vol. {p.volume}({p.issue})
                      </Link>
                    ) : p.isOnlineFirst ? (
                      'Online First'
                    ) : (
                      'Not in an issue'
                    )}
                    {p.startPage
                      ? `, pp. ${p.startPage}${p.endPage ? `–${p.endPage}` : ''}`
                      : p.articleNumber
                        ? `, ${p.articleNumber}`
                        : ''}
                    {p.issueId && p.issueStatus !== 'RELEASED' && p.issueStatus !== 'CLOSED' ? (
                      <span className="block text-slate-600">Issue not released</span>
                    ) : null}
                  </Td>
                  <Td className="font-mono text-xs">{p.doi ?? '—'}</Td>
                  <Td>
                    <Badge tone={STATE_TONE[p.state]}>{p.state.replace('_', ' ')}</Badge>
                  </Td>
                  <Td className="whitespace-nowrap text-xs">{formatDate(p.publishedAt)}</Td>
                  <Td>
                    <div className="flex justify-end gap-2">
                      {p.isPublic ? (
                        <Link
                          to={`/archive/${p.id}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                        >
                          Public page <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      ) : null}
                      {p.state === 'PUBLISHED' ? (
                        <Button size="sm" variant="danger" onClick={() => setRetracting(p)}>
                          Retract
                        </Button>
                      ) : null}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <Pagination
            page={publications.data.meta.page}
            totalPages={publications.data.meta.totalPages}
            totalCount={publications.data.meta.totalCount}
            onPageChange={setPage}
          />
        </>
      ) : (
        <EmptyState title="No publication records" />
      )}
    </Card>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Production & publication"
        subtitle="Accepted papers move through production before being published to the open-access archive."
      />
      {queue.isError ? <Alert tone="error">The production queue could not be loaded.</Alert> : null}
      <Tabs
        label="Production sections"
        activeId={tab}
        onChange={setTab}
        tabs={[
          {
            id: 'queue',
            label: 'Production queue',
            badge: queue.data ? <Badge tone="slate">{queue.data.length}</Badge> : undefined,
            content: queueTable,
          },
          { id: 'publications', label: 'Publications', content: publicationsTable },
          { id: 'payments', label: 'Payments', content: <PaymentsTable /> },
        ]}
      />

      <ProductionModal
        open={productionFor !== null}
        onClose={() => setProductionFor(null)}
        mutations={mutations}
        paperId={productionFor?.paperId}
        title={productionFor?.title}
      />
      <ProductionModal
        open={editing !== null}
        onClose={() => setEditing(null)}
        mutations={mutations}
        editing={editing}
      />
      <PublishModal
        open={publishing !== null}
        onClose={() => setPublishing(null)}
        mutations={mutations}
        publication={publishing}
      />
      <RetractModal
        open={retracting !== null}
        onClose={() => setRetracting(null)}
        mutations={mutations}
        publication={retracting}
      />
    </div>
  );
};
