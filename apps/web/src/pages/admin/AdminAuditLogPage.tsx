import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, ChevronUp, Download, ScrollText } from 'lucide-react';
import { useAuditFacets, useAuditLogs } from '../../hooks/useAdmin.js';
import { adminApi } from '../../services/admin.api.js';
import { saveBlob } from '../../services/api-client.js';
import { useToast } from '../../components/ui/Toast.js';
import { toErrorMessage } from '../../utils/errors.js';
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
  Td,
  TextInput,
  Th,
} from '../../components/ui/index.js';
import { formatDateTime, humanize } from '../../utils/format.js';

export const AdminAuditLogPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const toast = useToast();
  const get = (key: string) => params.get(key) ?? '';
  const page = Number(params.get('page') ?? '1');

  /** The free-text field above stays visible; everything else lives behind "More filters" unless one is set. */
  const advancedActive = Boolean(
    get('action') || get('entityType') || get('entityId') || get('startDate') || get('endDate'),
  );
  const [filtersOpen, setFiltersOpen] = useState(advancedActive);
  useEffect(() => {
    if (advancedActive) setFiltersOpen(true);
  }, [advancedActive]);

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  /** Downloads the CSV for exactly the filters on screen (paging excluded), and says so when the row cap cut it short. */
  const exportCsv = async () => {
    setExporting(true);
    setExportNote(null);
    try {
      const file = await adminApi.exportAuditLogs({
        action: get('action') || undefined,
        entityType: get('entityType') || undefined,
        entityId: get('entityId') || undefined,
        q: get('q') || undefined,
        startDate: get('startDate') || undefined,
        endDate: get('endDate') || undefined,
      });
      saveBlob(file);
      const rows = file.headers?.get('x-export-rows');
      if (file.headers?.get('x-export-truncated') === 'true') {
        setExportNote(
          `The export was limited to the newest ${rows ?? ''} entries. Narrow the filters (for example by date) to export the rest.`,
        );
      }
      toast.success(`Audit log exported${rows ? ` (${rows} entries)` : ''}.`);
    } catch (error) {
      toast.error(toErrorMessage(error, 'The audit log could not be exported.'));
    } finally {
      setExporting(false);
    }
  };

  const facets = useAuditFacets();
  const { data, isLoading, isError } = useAuditLogs({
    action: get('action') || undefined,
    entityType: get('entityType') || undefined,
    entityId: get('entityId') || undefined,
    q: get('q') || undefined,
    startDate: get('startDate') || undefined,
    endDate: get('endDate') || undefined,
    page,
    pageSize: 25,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        subtitle="Append-only record of every state change, assignment, upload, review and decision. Entries cannot be edited or deleted."
        actions={
          <Button
            variant="secondary"
            loading={exporting}
            onClick={() => void exportCsv()}
            icon={<Download className="h-4 w-4" aria-hidden="true" />}
          >
            Export CSV
          </Button>
        }
      />
      {exportNote ? <Alert tone="info">{exportNote}</Alert> : null}
      <Card>
        <div className="border-b border-slate-100 p-5">
          <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
            <TextInput
              label="Action contains"
              value={get('q')}
              onChange={(e) => update({ q: e.target.value, page: '' })}
            />
            <Button
              type="button"
              variant="secondary"
              aria-expanded={filtersOpen}
              aria-controls="auditlog-more-filters"
              onClick={() => setFiltersOpen((v) => !v)}
              icon={
                filtersOpen ? (
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                )
              }
            >
              {filtersOpen ? 'Fewer filters' : 'More filters'}
            </Button>
          </div>
          {filtersOpen ? (
            <div
              id="auditlog-more-filters"
              className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
            >
              <SelectInput
                label="Action"
                value={get('action')}
                onChange={(e) => update({ action: e.target.value, page: '' })}
              >
                <option value="">All actions</option>
                {facets.data?.actions.map((a) => (
                  <option key={a.value} value={a.value}>
                    {humanize(a.value)} ({a.count})
                  </option>
                ))}
              </SelectInput>
              <SelectInput
                label="Entity type"
                value={get('entityType')}
                onChange={(e) => update({ entityType: e.target.value, page: '' })}
              >
                <option value="">All entities</option>
                {facets.data?.entityTypes.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.value} ({t.count})
                  </option>
                ))}
              </SelectInput>
              <TextInput
                label="Entity ID"
                value={get('entityId')}
                onChange={(e) => update({ entityId: e.target.value, page: '' })}
                placeholder="UUID"
              />
              <TextInput
                label="From"
                type="date"
                value={get('startDate')}
                onChange={(e) => update({ startDate: e.target.value, page: '' })}
              />
              <TextInput
                label="To"
                type="date"
                value={get('endDate')}
                onChange={(e) => update({ endDate: e.target.value, page: '' })}
              />
            </div>
          ) : null}
        </div>

        {isError ? (
          <div className="p-5">
            <Alert tone="error">The audit log could not be loaded.</Alert>
          </div>
        ) : null}
        {isLoading ? (
          <TableSkeleton rows={8} cols={5} />
        ) : data && data.items.length > 0 ? (
          <>
            <DataTable caption="Audit trail entries, newest first">
              <thead>
                <tr>
                  <Th>
                    <span className="sr-only">Expand</span>
                  </Th>
                  <Th>Time</Th>
                  <Th>Actor</Th>
                  <Th>Action</Th>
                  <Th>Entity</Th>
                  <Th>IP</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((e) => {
                  const open = expanded === e.id;
                  return (
                    <React.Fragment key={e.id}>
                      <tr className="hover:bg-slate-50/70">
                        <Td className="w-8">
                          <button
                            type="button"
                            aria-expanded={open}
                            aria-label={`${open ? 'Hide' : 'Show'} details for ${e.action}`}
                            onClick={() => setExpanded(open ? null : e.id)}
                            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                          >
                            {open ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        </Td>
                        <Td className="whitespace-nowrap text-xs">{formatDateTime(e.timestamp)}</Td>
                        <Td className="text-xs">
                          {e.user?.email ?? <span className="text-slate-500">system</span>}
                          <span className="block text-[10px] text-slate-500">{e.userRole}</span>
                        </Td>
                        <Td>
                          <Badge tone="slate">{humanize(e.action)}</Badge>
                        </Td>
                        <Td className="text-xs">
                          {e.entityType}
                          <span className="block font-mono text-[10px] text-slate-500">
                            {e.entityId.slice(0, 8)}…
                          </span>
                        </Td>
                        <Td className="font-mono text-[11px] text-slate-500">
                          {e.ipAddress ?? '—'}
                        </Td>
                      </tr>
                      {open ? (
                        <tr>
                          <td colSpan={6} className="bg-slate-50 px-6 py-3">
                            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-900 p-4 text-[11px] leading-relaxed text-slate-100">
                              {JSON.stringify(e.details, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </DataTable>
            <Pagination
              page={data.meta.page}
              totalPages={data.meta.totalPages}
              totalCount={data.meta.totalCount}
              onPageChange={(n) => update({ page: String(n) })}
            />
          </>
        ) : (
          <EmptyState
            icon={<ScrollText className="h-7 w-7" />}
            title="No audit entries match"
            description="Adjust or clear the filters."
          />
        )}
      </Card>
    </div>
  );
};
