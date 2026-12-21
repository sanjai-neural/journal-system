import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Library, Plus } from 'lucide-react';
import type { IssueSummaryDTO, VolumeDTO } from '@journal/shared-types';
import {
  useArchiveAction,
  useIssues,
  useJournalSettings,
  useVolumes,
} from '../../../hooks/useArchiveAdmin.js';
import { archiveAdminApi } from '../../../services/archive-admin.api.js';
import { VolumeModal } from '../../../components/admin/archive/VolumeModal.js';
import { IssueModal } from '../../../components/admin/archive/IssueModal.js';
import {
  IssueStatusBadge,
  VolumeStatusBadge,
} from '../../../components/admin/archive/StatusBadges.js';
import {
  suggestNextIssue,
  suggestNextVolume,
  type IssueSuggestion,
} from '../../../components/admin/archive/logic.js';
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  PageHeader,
  Skeleton,
  Td,
  Th,
} from '../../../components/ui/index.js';
import { formatDateTime } from '../../../utils/format.js';

/** The date that matters for an issue in its current state. */
const dateOf = (issue: IssueSummaryDTO): string =>
  issue.releasedAt
    ? `Released ${formatDateTime(issue.releasedAt)}`
    : issue.scheduledReleaseAt
      ? `Releases ${formatDateTime(issue.scheduledReleaseAt)}`
      : issue.plannedReleaseAt
        ? `Planned ${formatDateTime(issue.plannedReleaseAt)}`
        : '—';

type VolumeConfirm = { action: 'close' | 'delete'; volume: VolumeDTO } | null;

export const VolumesPage: React.FC = () => {
  const volumes = useVolumes();
  const issues = useIssues();
  const settings = useJournalSettings();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<VolumeDTO | 'new' | null>(null);
  const [suggestion, setSuggestion] = useState<IssueSuggestion | null>(null);
  const [confirm, setConfirm] = useState<VolumeConfirm>(null);
  const [stale, setStale] = useState('');

  const act = useArchiveAction(
    ({ action, volume }: NonNullable<VolumeConfirm>) =>
      action === 'close'
        ? archiveAdminApi.closeVolume(volume.id, volume.version)
        : archiveAdminApi.deleteVolume(volume.id, volume.version),
    {
      success: 'Done.',
      onDone: () => setConfirm(null),
      onStale: (message) => {
        setStale(message);
        setConfirm(null);
      },
      onError: () => setConfirm(null),
    },
  );

  const list = volumes.data ?? [];
  const loading = volumes.isLoading || issues.isLoading;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Volumes & issues"
        subtitle="Build an issue, then schedule or release it. Nothing is public before its issue is released."
        actions={
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setEditing('new')}>
            New volume
          </Button>
        }
      />
      {stale ? <Alert tone="warning">{stale}</Alert> : null}
      {volumes.isError || issues.isError ? (
        <div className="space-y-3">
          <Alert tone="error">Volumes and issues could not be loaded.</Alert>
          <Button
            variant="secondary"
            onClick={() => {
              void volumes.refetch();
              void issues.refetch();
            }}
          >
            Try again
          </Button>
        </div>
      ) : loading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Library className="h-7 w-7" aria-hidden="true" />}
            title="No volumes yet"
            description="Create the first volume, then add an issue to it."
            action={<Button onClick={() => setEditing('new')}>New volume</Button>}
          />
        </Card>
      ) : (
        list.map((volume) => {
          const own = (issues.data ?? []).filter((i) => i.volumeId === volume.id);
          const name = `Volume ${volume.number}`;
          return (
            <Card key={volume.id} as="section">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-serif text-lg font-bold text-slate-900">
                      {name} ({volume.year})
                    </h2>
                    <VolumeStatusBadge status={volume.status} />
                  </div>
                  <p className="text-xs text-slate-600">
                    {volume.title ? `${volume.title} · ` : ''}
                    {volume.issueCount} issue{volume.issueCount === 1 ? '' : 's'} ·{' '}
                    {volume.articleCount} article{volume.articleCount === 1 ? '' : 's'}
                  </p>
                </div>
                <div role="group" aria-label={`${name} actions`} className="flex flex-wrap gap-2">
                  {volume.status !== 'CLOSED' ? (
                    <Button
                      size="sm"
                      icon={<Plus className="h-3.5 w-3.5" />}
                      onClick={() =>
                        setSuggestion(
                          suggestNextIssue(
                            volume,
                            issues.data ?? [],
                            settings.data?.issuesPerVolumeHint ?? null,
                          ),
                        )
                      }
                    >
                      Create next issue<span className="sr-only"> in {name}</span>
                    </Button>
                  ) : null}
                  <Button size="sm" variant="secondary" onClick={() => setEditing(volume)}>
                    Edit<span className="sr-only"> {name}</span>
                  </Button>
                  {volume.status !== 'CLOSED' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setConfirm({ action: 'close', volume })}
                    >
                      Close<span className="sr-only"> {name}</span>
                    </Button>
                  ) : null}
                  {volume.issueCount === 0 ? (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => setConfirm({ action: 'delete', volume })}
                    >
                      Delete<span className="sr-only"> {name}</span>
                    </Button>
                  ) : null}
                </div>
              </div>
              {own.length === 0 ? (
                <p className="px-4 py-4 text-sm text-slate-600">No issues in this volume yet.</p>
              ) : (
                <DataTable caption={`Issues of ${name}`}>
                  <thead>
                    <tr>
                      <Th className="w-24">Issue</Th>
                      <Th>Title</Th>
                      <Th className="w-32">Status</Th>
                      <Th className="w-24">Articles</Th>
                      <Th className="w-64">Date</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {own.map((issue) => (
                      <tr key={issue.id}>
                        <Td className="whitespace-nowrap">
                          <Link
                            to={`/admin/archive/issues/${issue.id}`}
                            className="font-semibold text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
                          >
                            Issue {issue.number}
                            <span className="sr-only"> of {name}</span>
                          </Link>
                        </Td>
                        <Td>
                          {issue.title ?? <span className="text-slate-600">Untitled</span>}
                          {issue.isSpecialIssue ? (
                            <span className="ml-2 text-xs font-semibold text-indigo-800">
                              Special issue
                            </span>
                          ) : null}
                          {issue.releaseFailureReason ? (
                            <p className="mt-1 text-xs font-medium text-danger-800">
                              Scheduled release failed: {issue.releaseFailureReason}
                            </p>
                          ) : null}
                        </Td>
                        <Td>
                          <IssueStatusBadge status={issue.status} />
                        </Td>
                        <Td className="tabular-nums">{issue.articleCount}</Td>
                        <Td className="text-xs">{dateOf(issue)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              )}
            </Card>
          );
        })
      )}

      <VolumeModal
        open={editing !== null}
        onClose={() => setEditing(null)}
        volume={editing === 'new' ? null : editing}
        suggested={suggestNextVolume(list, new Date().getFullYear())}
      />
      <IssueModal
        open={suggestion !== null}
        onClose={() => setSuggestion(null)}
        issue={null}
        suggestion={suggestion}
        onSaved={(issue) => navigate(`/admin/archive/issues/${issue.id}`)}
      />
      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm?.action === 'close'
            ? `Close volume ${confirm.volume.number}`
            : `Delete volume ${confirm?.volume.number ?? ''}`
        }
        message={
          confirm?.action === 'close'
            ? 'No new issue can be added to a closed volume, and nothing in it can be released. Released issues stay public. A volume cannot be reopened.'
            : 'This empty volume will be removed.'
        }
        confirmLabel={confirm?.action === 'close' ? 'Close volume' : 'Delete volume'}
        tone="danger"
        loading={act.isPending}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && act.mutate(confirm)}
      />
    </div>
  );
};
