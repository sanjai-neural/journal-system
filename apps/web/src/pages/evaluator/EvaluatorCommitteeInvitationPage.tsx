import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BookOpen, CheckCircle2, ThumbsDown, ThumbsUp, XCircle } from 'lucide-react';
import {
  useCommitteeInvitation,
  useCommitteeInvitationResponse,
} from '../../hooks/useEvaluator.js';
import { Alert, Badge, Button, Card, Spinner, TextArea } from '../../components/ui/index.js';
import { toErrorMessage } from '../../utils/errors.js';
import { formatDate } from '../../utils/format.js';

/** Public, token-authenticated page: respond to a Program Committee invitation (AGENTS.md §3.5, C3a),
 * straight from the e-mail link, mirroring EvaluatorInvitationPage's review-invitation flow. */
export const EvaluatorCommitteeInvitationPage: React.FC = () => {
  const { token = '' } = useParams<{ token: string }>();
  const { data, isLoading, isError } = useCommitteeInvitation(token);
  const respond = useCommitteeInvitationResponse(token);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<'ACCEPTED' | 'DECLINED' | null>(null);

  if (isLoading) return <Spinner label="Opening invitation…" />;
  if (isError || !data) {
    return (
      <div className="mx-auto max-w-lg">
        <Alert tone="error" title="This invitation link is not valid">
          It may have expired, been withdrawn by the editorial office, or already been used. Please
          contact the editors if you believe this is a mistake.
        </Alert>
      </div>
    );
  }

  const done = outcome ?? (data.status !== 'INVITED' ? data.status : null);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <Badge tone="emerald">Program Committee invitation</Badge>
        <h1 className="mt-2 font-serif text-2xl font-bold text-slate-900">
          {data.conferenceName} ({data.conferenceAcronym})
        </h1>
        <p className="mt-1 text-xs text-slate-500">
          Respond by {formatDate(data.invitationExpiresAt)}
        </p>
      </div>

      <Card>
        <div className="space-y-2 p-6 text-sm text-slate-700">
          <p>
            You have been invited to join this conference&apos;s Program Committee. Members review
            submitted papers under the same double-blind policy as journal review: author identities
            are never shown to you, and your identity is never revealed to the authors.
          </p>
        </div>
      </Card>

      {done ? (
        <Card>
          <div className="flex flex-col items-center gap-3 p-8 text-center">
            {done === 'DECLINED' ? (
              <XCircle className="h-10 w-10 text-slate-500" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-10 w-10 text-emerald-700" aria-hidden="true" />
            )}
            <h2 className="font-serif text-lg font-bold" data-testid="pc-invitation-outcome">
              {done === 'ACCEPTED' ? 'Thank you — invitation accepted' : 'Invitation declined'}
            </h2>
            {done === 'ACCEPTED' ? (
              <>
                <p className="max-w-md text-sm text-slate-600">
                  Sign in to your evaluator account. The editors will assign you papers from this
                  conference once review begins.
                </p>
                <Link
                  to="/evaluator/login"
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  <BookOpen className="h-4 w-4" aria-hidden="true" /> Sign in
                </Link>
              </>
            ) : (
              <p className="max-w-md text-sm text-slate-600">
                Thank you for letting the editors know promptly.
              </p>
            )}
          </div>
        </Card>
      ) : data.canRespond ? (
        <Card>
          <div className="space-y-4 p-6">
            {respond.isError ? <Alert tone="error">{toErrorMessage(respond.error)}</Alert> : null}
            {declining ? (
              <>
                <TextArea
                  label="Reason for declining (shared with the editors)"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  required
                />
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => setDeclining(false)}>
                    Back
                  </Button>
                  <Button
                    variant="danger"
                    disabled={reason.trim().length < 5}
                    loading={respond.isPending}
                    onClick={() =>
                      respond.mutate(
                        { action: 'DECLINE', declineReason: reason.trim() },
                        { onSuccess: () => setOutcome('DECLINED') },
                      )
                    }
                  >
                    Confirm decline
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex flex-wrap gap-3">
                <Button
                  variant="success"
                  icon={<ThumbsUp className="h-4 w-4" />}
                  loading={respond.isPending}
                  onClick={() =>
                    respond.mutate(
                      { action: 'ACCEPT' },
                      { onSuccess: () => setOutcome('ACCEPTED') },
                    )
                  }
                >
                  Accept invitation
                </Button>
                <Button
                  variant="secondary"
                  icon={<ThumbsDown className="h-4 w-4" />}
                  onClick={() => setDeclining(true)}
                >
                  Decline
                </Button>
              </div>
            )}
          </div>
        </Card>
      ) : (
        <Alert tone="warning">
          This invitation can no longer be answered. Please contact the editorial office if you
          still wish to join.
        </Alert>
      )}
    </div>
  );
};
