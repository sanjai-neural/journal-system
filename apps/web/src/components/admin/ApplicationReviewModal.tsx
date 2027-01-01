import React, { useEffect, useState } from 'react';
import type { ApplicationStatus } from '@journal/shared-types';
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  DownloadButton,
  Modal,
  Skeleton,
  TextArea,
} from '../ui/index.js';
import { ReviewerPhoto } from '../ReviewerPhoto.js';
import { useApplication, useApplicationDecisions } from '../../hooks/useApplications.js';
import { applicationsApi } from '../../services/applications.api.js';
import { fileSizeLabel, formatDate, formatDateTime } from '../../utils/format.js';

export const STATUS_TONE: Record<ApplicationStatus, 'amber' | 'emerald' | 'rose'> = {
  PENDING: 'amber',
  APPROVED: 'emerald',
  REJECTED: 'rose',
};

const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <dt className="text-xs font-semibold text-slate-500">{label}</dt>
    <dd className="mt-0.5 text-sm text-slate-900">{children}</dd>
  </div>
);

const INVITATION_LABEL = {
  PENDING: 'Invitation sent — waiting for the applicant to activate',
  ACCEPTED: 'Invitation accepted — reviewer account is active',
  EXPIRED: 'Invitation expired — re-invite from the Reviewers page',
} as const;

interface Props {
  applicationId: string | null;
  onClose: () => void;
}

export const ApplicationReviewModal: React.FC<Props> = ({ applicationId, onClose }) => {
  const { data: application, isLoading, isError } = useApplication(applicationId);
  const decisions = useApplicationDecisions();
  const [notes, setNotes] = useState('');
  const [confirming, setConfirming] = useState<'approve' | 'reject' | null>(null);
  const [notesError, setNotesError] = useState<string | null>(null);

  useEffect(() => {
    setNotes('');
    setConfirming(null);
    setNotesError(null);
  }, [applicationId]);

  const pending = application?.status === 'PENDING';
  const name = application ? `${application.firstName} ${application.lastName}` : '';

  const askToReject = () => {
    if (notes.trim().length < 10) {
      setNotesError('Record a short internal reason (at least 10 characters) before rejecting.');
      return;
    }
    setNotesError(null);
    setConfirming('reject');
  };

  const decide = (kind: 'approve' | 'reject') => {
    if (!application) return;
    const done = {
      onSuccess: () => {
        setConfirming(null);
        onClose();
      },
      onError: () => setConfirming(null),
    };
    if (kind === 'approve')
      decisions.approve.mutate({ id: application.id, notes: notes.trim() || undefined }, done);
    else decisions.reject.mutate({ id: application.id, notes: notes.trim() }, done);
  };

  return (
    <>
      <Modal
        open={applicationId !== null}
        onClose={onClose}
        size="lg"
        title={application ? `Application from ${name}` : 'Application'}
        description={application ? `Submitted ${formatDateTime(application.createdAt)}` : undefined}
        footer={
          pending ? (
            <>
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
              <Button
                variant="danger"
                onClick={askToReject}
                disabled={decisions.approve.isPending || decisions.reject.isPending}
              >
                Reject…
              </Button>
              <Button
                variant="success"
                onClick={() => setConfirming('approve')}
                disabled={decisions.approve.isPending || decisions.reject.isPending}
              >
                Approve and send invitation…
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          )
        }
      >
        {isLoading ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : isError || !application ? (
          <Alert tone="error">This application could not be loaded.</Alert>
        ) : (
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <ReviewerPhoto
                src={
                  application.hasPhoto
                    ? `/admin/evaluator-applications/${application.id}/photo`
                    : null
                }
                alt={`Photo of ${name}`}
                className="h-16 w-16"
              />
              <Badge tone={STATUS_TONE[application.status]}>{application.status}</Badge>
              {application.reviewedAt ? (
                <span className="text-xs text-slate-600">
                  Decided {formatDateTime(application.reviewedAt)}
                </span>
              ) : null}
            </div>

            <dl className="grid gap-4 sm:grid-cols-2">
              <Fact label="E-mail">
                <a
                  className="text-indigo-800 underline underline-offset-2"
                  href={`mailto:${application.email}`}
                >
                  {application.email}
                </a>
              </Fact>
              <Fact label="Affiliation">{application.affiliation}</Fact>
              <Fact label="Discipline">{application.discipline}</Fact>
              <Fact label="ORCID iD">{application.orcid ?? 'Not provided'}</Fact>
              <Fact label="Keywords">
                <ul className="mt-1 flex flex-wrap gap-1.5">
                  {application.keywords.map((k) => (
                    <li key={k}>
                      <Badge tone="indigo">{k}</Badge>
                    </li>
                  ))}
                </ul>
              </Fact>
              <Fact label="Declaration of no conflicts">
                {application.conflictDeclaration
                  ? `Confirmed on ${formatDate(application.declaredAt)}`
                  : 'Not given'}
              </Fact>
              <Fact label="Curriculum vitae">
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    {application.cvFileName} · {fileSizeLabel(application.cvFileSizeBytes)}
                  </span>
                  <DownloadButton
                    label="Download CV"
                    fetchFile={() => applicationsApi.downloadCv(application.id)}
                  />
                </div>
              </Fact>
            </dl>

            {pending ? (
              <div className="space-y-2">
                <TextArea
                  label="Internal notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    if (notesError) setNotesError(null);
                  }}
                  error={notesError}
                  help="For the editorial team only — never sent to the applicant. Required when rejecting; optional when approving."
                  maxLength={2000}
                />
                <Alert tone="info">
                  Approving sends the applicant a personal, single-use invitation. Rejecting sends a
                  polite message that does not include your notes.
                </Alert>
              </div>
            ) : (
              <div className="space-y-3">
                <Fact label="Decided by">
                  {application.reviewedBy
                    ? `${application.reviewedBy.firstName} ${application.reviewedBy.lastName}`
                    : 'An administrator'}
                </Fact>
                <Fact label="Internal notes">{application.reviewerNotes ?? '—'}</Fact>
                {application.invitation ? (
                  <Alert tone={application.invitation.status === 'EXPIRED' ? 'warning' : 'info'}>
                    {INVITATION_LABEL[application.invitation.status]}
                    {application.invitation.status === 'PENDING'
                      ? ` (expires ${formatDate(application.invitation.expiresAt)})`
                      : null}
                  </Alert>
                ) : null}
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirming === 'approve'}
        title="Approve this application?"
        confirmLabel="Approve and send invitation"
        loading={decisions.approve.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => decide('approve')}
        message={
          <>
            An invitation e-mail will be sent to <strong>{application?.email}</strong>. The decision
            cannot be undone.
          </>
        }
      />
      <ConfirmDialog
        open={confirming === 'reject'}
        title="Reject this application?"
        tone="danger"
        confirmLabel="Reject and notify"
        loading={decisions.reject.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => decide('reject')}
        message={
          <>
            A polite decline e-mail will be sent to <strong>{application?.email}</strong>. Your
            internal notes stay private. The decision cannot be undone.
          </>
        }
      />
    </>
  );
};
