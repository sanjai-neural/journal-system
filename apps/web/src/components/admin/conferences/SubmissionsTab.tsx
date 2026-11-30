import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { ConferenceDetailDTO } from '@journal/shared-types';
import { useConferencePapers, useRefreshConferences } from '../../../hooks/useConferencesAdmin.js';
import { adminApi } from '../../../services/admin.api.js';
import { useToast } from '../../ui/Toast.js';
import { toErrorMessage } from '../../../utils/errors.js';
import { formatDateTime } from '../../../utils/format.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Modal,
  Skeleton,
  Td,
  TextArea,
  Th,
} from '../../ui/index.js';

const STATUS_TONE: Record<string, 'slate' | 'emerald' | 'amber' | 'rose' | 'sky'> = {
  SUBMITTED: 'sky',
  ADMIN_SCREENING: 'amber',
  AWAITING_REVIEWER_ASSIGNMENT: 'emerald',
  DESK_REJECTED: 'rose',
  WITHDRAWAL_REQUESTED: 'amber',
  WITHDRAWN: 'rose',
};

export const SubmissionsTab: React.FC<{ conference: ConferenceDetailDTO }> = ({ conference }) => {
  const papers = useConferencePapers(conference.id, {});
  const refresh = useRefreshConferences();
  const toast = useToast();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [notes, setNotes] = useState('');

  const startScreening = useMutation({
    mutationFn: (paperId: string) => adminApi.startScreening(paperId),
    onSuccess: () => {
      refresh(conference.id);
      toast.success('Screening started.');
    },
    onError: (error) => toast.error(toErrorMessage(error)),
  });
  const deskScreen = useMutation({
    mutationFn: (vars: {
      paperId: string;
      action: 'PROCEED_TO_REVIEW' | 'DESK_REJECT';
      decisionNotes?: string;
    }) =>
      adminApi.deskScreen(vars.paperId, { action: vars.action, decisionNotes: vars.decisionNotes }),
    onSuccess: (_d, vars) => {
      refresh(conference.id);
      toast.success(vars.action === 'DESK_REJECT' ? 'Desk-rejected.' : 'Approved for review.');
      setRejecting(null);
      setNotes('');
    },
    onError: (error) => toast.error(toErrorMessage(error)),
  });

  const items = papers.data?.items ?? [];

  return (
    <div className="space-y-4">
      {Object.keys(papers.data?.countsByStatus ?? {}).length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {Object.entries(papers.data!.countsByStatus).map(([status, count]) => (
            <Badge key={status} tone={STATUS_TONE[status] ?? 'slate'}>
              {status.replace(/_/g, ' ')}: {count}
            </Badge>
          ))}
        </div>
      ) : null}

      {papers.isLoading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No submissions yet"
          description="Submitted papers for this conference appear here."
        />
      ) : (
        <Card>
          <DataTable caption={`Submissions to ${conference.name}`}>
            <thead>
              <tr>
                <Th>Paper</Th>
                <Th>Track</Th>
                <Th>Status</Th>
                <Th>Submitted</Th>
                <Th>Action</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <Td>
                    <Link
                      to={`/admin/papers/${p.id}`}
                      className="font-medium text-slate-800 hover:text-indigo-700 hover:underline"
                    >
                      {p.title}
                    </Link>
                    <div className="text-xs text-slate-500">{p.paperCode}</div>
                  </Td>
                  <Td>{p.track?.name ?? '—'}</Td>
                  <Td>
                    <Badge tone={STATUS_TONE[p.status] ?? 'slate'}>
                      {p.status.replace(/_/g, ' ')}
                    </Badge>
                  </Td>
                  <Td>{p.submittedAt ? formatDateTime(p.submittedAt) : '—'}</Td>
                  <Td>
                    {p.status === 'SUBMITTED' ? (
                      <Button
                        size="sm"
                        onClick={() => startScreening.mutate(p.id)}
                        loading={startScreening.isPending}
                      >
                        Start screening
                      </Button>
                    ) : p.status === 'ADMIN_SCREENING' ? (
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={() =>
                            deskScreen.mutate({ paperId: p.id, action: 'PROCEED_TO_REVIEW' })
                          }
                          loading={deskScreen.isPending}
                        >
                          Approve for review
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => setRejecting(p.id)}>
                          Desk reject
                        </Button>
                      </div>
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Card>
      )}

      <Modal
        open={rejecting !== null}
        title="Desk reject this submission"
        description="The note is shared with the author."
        onClose={() => setRejecting(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejecting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deskScreen.isPending}
              disabled={notes.trim().length < 10}
              onClick={() =>
                rejecting &&
                deskScreen.mutate({
                  paperId: rejecting,
                  action: 'DESK_REJECT',
                  decisionNotes: notes,
                })
              }
            >
              Desk reject
            </Button>
          </>
        }
      >
        <TextArea
          label="Rejection note (at least 10 characters)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          required
        />
      </Modal>
      {deskScreen.isError ? <Alert tone="error">That action could not be completed.</Alert> : null}
    </div>
  );
};
