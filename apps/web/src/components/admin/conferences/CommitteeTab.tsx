import React, { useState } from 'react';
import type { ConferenceDetailDTO } from '@journal/shared-types';
import { useConferenceAction, useConferenceCommittee } from '../../../hooks/useConferencesAdmin.js';
import { conferencesAdminApi } from '../../../services/conferences-admin.api.js';
import { toErrorMessage } from '../../../utils/errors.js';
import { formatDateTime } from '../../../utils/format.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Modal,
  Skeleton,
  Td,
  TextInput,
  Th,
} from '../../ui/index.js';

const STATUS_TONE: Record<string, 'slate' | 'emerald' | 'amber' | 'rose'> = {
  INVITED: 'amber',
  ACCEPTED: 'emerald',
  DECLINED: 'rose',
};

/** A conference's Program Committee (AGENTS.md §3.5, C3a): invite, list, cancel; and the chair-driven
 * start-review action, which needs an accepted committee and a future review deadline. */
export const CommitteeTab: React.FC<{ conference: ConferenceDetailDTO }> = ({ conference }) => {
  const committee = useConferenceCommittee(conference.id);
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState('');
  const [cancelling, setCancelling] = useState<string | null>(null);

  const invite = useConferenceAction(
    (e: string) => conferencesAdminApi.inviteCommitteeMember(conference.id, { email: e }),
    {
      conferenceId: conference.id,
      success: 'Invitation sent.',
      onDone: () => {
        setInviting(false);
        setEmail('');
      },
      showsValidationErrors: true,
    },
  );
  const cancel = useConferenceAction(
    (memberId: string) => conferencesAdminApi.cancelCommitteeMember(conference.id, memberId),
    {
      conferenceId: conference.id,
      success: 'Membership cancelled.',
      onDone: () => setCancelling(null),
    },
  );
  const startReview = useConferenceAction(
    () => conferencesAdminApi.startReview(conference.id, conference.version),
    { conferenceId: conference.id, success: 'Review started.' },
  );

  const members = committee.data ?? [];
  const acceptedCount = members.filter((m) => m.status === 'ACCEPTED').length;
  const canStartReview = conference.status === 'SUBMISSIONS_CLOSED';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Badge tone="emerald">{acceptedCount} accepted</Badge>{' '}
          <span className="text-xs text-slate-500">
            Review deadline{' '}
            {conference.reviewDeadline ? formatDateTime(conference.reviewDeadline) : 'not set'}
          </span>
        </div>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => setInviting(true)}>
            Invite evaluator
          </Button>
          {canStartReview ? (
            <Button
              size="sm"
              variant="success"
              loading={startReview.isPending}
              onClick={() => startReview.mutate(undefined)}
            >
              Start review
            </Button>
          ) : conference.status === 'IN_REVIEW' ? (
            <Badge tone="emerald">Review in progress</Badge>
          ) : null}
        </div>
      </div>

      {committee.isLoading ? (
        <Skeleton className="h-48 w-full rounded-xl" />
      ) : members.length === 0 ? (
        <EmptyState
          title="No Program Committee members yet"
          description="Invite evaluators so they can be assigned to review this conference's papers."
        />
      ) : (
        <Card>
          <DataTable caption={`Program Committee for ${conference.name}`}>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>E-mail</Th>
                <Th>Status</Th>
                <Th>Invited</Th>
                <Th>Action</Th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50">
                  <Td>{m.name}</Td>
                  <Td>{m.email}</Td>
                  <Td>
                    <Badge tone={STATUS_TONE[m.status] ?? 'slate'}>{m.status}</Badge>
                  </Td>
                  <Td>{formatDateTime(m.invitedAt)}</Td>
                  <Td>
                    {!m.cancelledAt ? (
                      <Button size="sm" variant="secondary" onClick={() => setCancelling(m.id)}>
                        Cancel
                      </Button>
                    ) : (
                      <span className="text-xs text-slate-400">Cancelled</span>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Card>
      )}

      <Modal
        open={inviting}
        title="Invite an evaluator to the Program Committee"
        onClose={() => setInviting(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setInviting(false)}>
              Cancel
            </Button>
            <Button
              loading={invite.isPending}
              disabled={!email.includes('@')}
              onClick={() => invite.mutate(email.trim())}
            >
              Send invitation
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {invite.isError ? <Alert tone="error">{toErrorMessage(invite.error)}</Alert> : null}
          <TextInput
            label="Evaluator e-mail"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
      </Modal>

      <ConfirmDialog
        open={cancelling !== null}
        title="Cancel this Program Committee membership?"
        message="This evaluator will no longer be eligible for assignment to this conference's papers."
        confirmLabel="Cancel membership"
        tone="danger"
        loading={cancel.isPending}
        onConfirm={() => cancelling && cancel.mutate(cancelling)}
        onCancel={() => setCancelling(null)}
      />
    </div>
  );
};
