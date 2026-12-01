import React, { useState } from 'react';
import { Mail, ShieldAlert } from 'lucide-react';
import type { ConferenceDetailDTO } from '@journal/shared-types';
import {
  useConferenceAction,
  useConferenceFailedReleaseEmails,
  useConferenceReleasePreview,
} from '../../../hooks/useConferencesAdmin.js';
import { conferencesAdminApi } from '../../../services/conferences-admin.api.js';
import { toErrorMessage } from '../../../utils/errors.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Skeleton,
  Td,
  Th,
} from '../../ui/index.js';

/** The batch decision release screen (C3c, AGENTS.md §3.5): a blocking checklist, per-outcome/per-track
 * counts, the irreversible release action (step-up handled transparently by the API client, same as every
 * other sensitive action), and the failed-release-e-mail panel with its own retry. */
export const ReleaseTab: React.FC<{ conference: ConferenceDetailDTO }> = ({ conference }) => {
  const preview = useConferenceReleasePreview(conference.id);
  const failedEmails = useConferenceFailedReleaseEmails(conference.id);
  const [confirming, setConfirming] = useState(false);

  const release = useConferenceAction(
    () => conferencesAdminApi.releaseDecisions(conference.id, preview.data!.version),
    {
      conferenceId: conference.id,
      success: (result) => `Released: ${result.accepted} accepted, ${result.rejected} rejected.`,
      onDone: () => setConfirming(false),
    },
  );
  const retry = useConferenceAction(
    () => conferencesAdminApi.retryFailedReleaseEmails(conference.id),
    {
      conferenceId: conference.id,
      success: (result) =>
        result.retried === 0
          ? 'No failed e-mails to retry.'
          : `Retried ${result.retried}: ${result.sent} sent, ${result.failed} still failed.`,
    },
  );

  if (preview.isLoading) return <Skeleton className="h-64 w-full rounded-xl" />;
  if (preview.isError || !preview.data) {
    return <Alert tone="error">The release checklist could not be loaded.</Alert>;
  }
  const p = preview.data;
  const alreadyReleased = p.conferenceStatus === 'DECISIONS_RELEASED';
  const failed = failedEmails.data ?? [];

  return (
    <div className="space-y-6">
      {alreadyReleased ? (
        <Alert tone="success" title="Decisions released">
          Every recorded decision for this conference has been released. Authors can now see their
          outcome.
        </Alert>
      ) : (
        <Alert tone="info" title="Recorded decisions stay secret until release">
          Authors, evaluators and the public see nothing beyond &ldquo;awaiting editorial
          decision&rdquo; until every recorded decision for this conference is released together, in
          one batch.
        </Alert>
      )}

      <Card>
        <CardHeader title="Counts" icon={<ShieldAlert className="h-4 w-4 text-slate-500" />} />
        <div className="flex flex-wrap gap-3 p-5">
          <Badge tone="emerald">{p.counts.accept} to accept</Badge>
          <Badge tone="rose">{p.counts.reject} to reject</Badge>
        </div>
        {p.byTrack.length > 0 ? (
          <div className="border-t border-slate-100 p-5 pt-4">
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              By track
            </h3>
            <ul className="space-y-1 text-sm text-slate-700">
              {p.byTrack.map((t) => (
                <li key={t.trackId ?? 'none'}>
                  {t.trackName}: {t.accept} accept, {t.reject} reject
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Card>

      <Card>
        <CardHeader title="Blocking checklist" />
        <div className="space-y-3 p-5">
          {p.blockers.length === 0 ? (
            <Alert tone="success">Every paper is ready. Nothing is blocking release.</Alert>
          ) : (
            <Alert tone="warning" title={`${p.blockers.length} paper(s) blocking release`}>
              <ul className="list-disc pl-4">
                {p.blockers.map((b) => (
                  <li key={b.paperId}>
                    {b.paperCode}: {b.reason}
                  </li>
                ))}
              </ul>
            </Alert>
          )}
          {release.isError ? <Alert tone="error">{toErrorMessage(release.error)}</Alert> : null}
          <Button
            variant="danger"
            disabled={!p.canRelease || alreadyReleased}
            loading={release.isPending}
            onClick={() => setConfirming(true)}
          >
            Release decisions
          </Button>
          {!alreadyReleased && p.conferenceStatus !== 'IN_REVIEW' ? (
            <p className="text-xs text-slate-500">
              Release is only possible once the conference is In review (currently{' '}
              {p.conferenceStatus.replace(/_/g, ' ').toLowerCase()}).
            </p>
          ) : null}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Failed release e-mails"
          icon={<Mail className="h-4 w-4 text-slate-500" />}
        />
        <div className="space-y-3 p-5">
          {failedEmails.isLoading ? (
            <Skeleton className="h-16 w-full rounded-lg" />
          ) : failed.length === 0 ? (
            <EmptyState
              title="No failed or stuck e-mails"
              description="Every release e-mail for this conference sent successfully, or none has been attempted yet."
            />
          ) : (
            <>
              <DataTable caption="Failed or stuck release e-mails">
                <thead>
                  <tr>
                    <Th>Paper</Th>
                    <Th>Recipient</Th>
                    <Th>Status</Th>
                    <Th>Attempts</Th>
                    <Th>Last error</Th>
                  </tr>
                </thead>
                <tbody>
                  {failed.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <Td>{row.paperCode}</Td>
                      <Td>
                        {row.recipientName} &lt;{row.recipient}&gt;
                      </Td>
                      <Td>
                        <Badge tone={row.stuck ? 'amber' : 'rose'}>
                          {row.stuck ? 'Stuck' : 'Failed'}
                        </Badge>
                      </Td>
                      <Td>{row.attempts}</Td>
                      <Td className="max-w-xs truncate">
                        <span title={row.lastError ?? ''}>
                          {row.lastError ??
                            (row.stuck ? 'Never completed — no error recorded.' : '')}
                        </span>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              <Button
                variant="secondary"
                size="sm"
                loading={retry.isPending}
                onClick={() => retry.mutate(undefined)}
              >
                Retry failed/stuck e-mails
              </Button>
            </>
          )}
        </div>
      </Card>

      <ConfirmDialog
        open={confirming}
        title="Release every recorded decision for this conference?"
        message="Authors will immediately see their outcome and comments. This cannot be undone."
        confirmLabel="Release decisions"
        tone="danger"
        loading={release.isPending}
        onConfirm={() => release.mutate(undefined)}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
};
