import React, { useState } from 'react';
import { Gavel, Lock, Trash2 } from 'lucide-react';
import type { AdminPaperDetailDTO, ConferenceDecisionOutcome } from '@journal/shared-types';
import {
  useConferenceDecision,
  useReviewsForDecision,
  type useAdminPaperMutations,
} from '../../hooks/useAdmin.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Modal,
  SelectInput,
  Spinner,
  TextArea,
} from '../ui/index.js';
import { RECOMMENDATION_LABEL, RECOMMENDATION_TONE } from '../../utils/labels.js';
import { formatDateTime } from '../../utils/format.js';
import { toErrorMessage } from '../../utils/errors.js';
import { ReviewScorecard } from './ReviewScorecard.js';
import { ReviewQualityControl } from './ReviewQualityControl.js';

type Mutations = ReturnType<typeof useAdminPaperMutations>;

/** The conference equivalent of DecisionStudio (AGENTS.md §3.5, C3b): ACCEPT/REJECT only, no revision
 * outcome, and no release button here — recording is secret until the chair's batch release (C3c). */
export const ConferenceDecisionPanel: React.FC<{
  paper: AdminPaperDetailDTO;
  mutations: Mutations;
}> = ({ paper, mutations }) => {
  const hasRound = paper.rounds.length > 0;
  const { data, isLoading, isError } = useReviewsForDecision(paper.id, hasRound);
  const status = useConferenceDecision(paper.id, true);
  const [recording, setRecording] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [outcome, setOutcome] = useState<ConferenceDecisionOutcome>('ACCEPT');
  const [letter, setLetter] = useState('');
  const [overrideReason, setOverrideReason] = useState('');

  const openRecord = () => {
    setOutcome((status.data?.decision?.outcome as ConferenceDecisionOutcome) ?? 'ACCEPT');
    setLetter(status.data?.decision?.decisionLetter ?? '');
    setOverrideReason('');
    setRecording(true);
  };
  const isReplacing = Boolean(status.data?.decision);
  const canSubmit =
    letter.trim().length >= 20 && (!isReplacing || overrideReason.trim().length >= 25);

  const reviewsBlock = !hasRound ? (
    <Card>
      <EmptyState
        icon={<Gavel className="h-7 w-7" />}
        title="No evaluations yet"
        description="Independent reviews will appear here side by side once both evaluators have submitted."
      />
    </Card>
  ) : isLoading ? (
    <Spinner label="Loading evaluations…" />
  ) : isError || !data ? (
    <Alert tone="info">No submitted reviews are available for the latest round.</Alert>
  ) : (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">
        Round {data.roundNumber} · manuscript v{data.paperVersionNumber}
      </p>
      {data.reviews.length === 0 ? (
        <Card>
          <EmptyState
            title="No submitted reviews"
            description="Waiting for the evaluators to submit."
          />
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {data.reviews.map((r) => (
            <Card key={r.assignmentId} as="section">
              <CardHeader
                title={`Slot ${r.slotNumber} — ${r.evaluatorName}`}
                subtitle={`${r.evaluatorEmail} · submitted ${formatDateTime(r.submittedAt)}`}
                actions={
                  <Badge tone={RECOMMENDATION_TONE[r.recommendation]}>
                    Recommends: {RECOMMENDATION_LABEL[r.recommendation]}
                  </Badge>
                }
              />
              <div className="space-y-5 p-5">
                <ReviewScorecard scores={r.scores} />
                <div>
                  <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Comments for the author
                  </h3>
                  <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm leading-relaxed text-slate-700">
                    {r.commentsForAuthor}
                  </p>
                </div>
                <div>
                  <h3 className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-700">
                    <Lock className="h-3 w-3" aria-hidden="true" /> Confidential — editors only
                  </h3>
                  <p className="whitespace-pre-wrap rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-950">
                    {r.confidentialComments || (
                      <span className="italic text-amber-700">No confidential comments.</span>
                    )}
                  </p>
                </div>
                <ReviewQualityControl
                  key={`${r.assignmentId}-${r.qualityRating?.ratedAt ?? 'new'}`}
                  paperId={paper.id}
                  assignmentId={r.assignmentId}
                  current={r.qualityRating}
                />
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Lock className="h-4 w-4" aria-hidden="true" />
        Evaluator identities and confidential comments are visible to editors only.
      </div>

      {reviewsBlock}

      <Card>
        <CardHeader title="Decision" icon={<Gavel className="h-4 w-4 text-slate-500" />} />
        <div className="space-y-4 p-5">
          {status.data?.decision ? (
            <>
              <Alert tone="info" title="Recorded — not released">
                Authors see nothing until the chair releases every decision for this conference
                together.
              </Alert>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={status.data.decision.outcome === 'ACCEPT' ? 'emerald' : 'rose'}>
                    {status.data.decision.outcome}
                  </Badge>
                  {status.data.decision.isOverride ? (
                    <Badge tone="amber">Replaced once</Badge>
                  ) : null}
                  <span className="text-[11px] text-slate-500">
                    {status.data.decision.decidedByName} ·{' '}
                    {formatDateTime(status.data.decision.decidedAt)}
                  </span>
                </div>
                <p className="whitespace-pre-wrap text-sm text-slate-700">
                  {status.data.decision.decisionLetter}
                </p>
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-500">No decision has been recorded yet.</p>
          )}

          {status.data && !status.data.canRecord ? (
            <Alert tone="warning">{status.data.blockedReason}</Alert>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button
              onClick={openRecord}
              disabled={!status.data?.canRecord}
              icon={<Gavel className="h-4 w-4" />}
            >
              {status.data?.decision ? 'Replace decision' : 'Record decision'}
            </Button>
            {status.data?.decision ? (
              <Button
                variant="secondary"
                disabled={!status.data.canRecord}
                onClick={() => setClearing(true)}
                icon={<Trash2 className="h-4 w-4" />}
              >
                Clear decision
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <Modal
        open={recording}
        title={isReplacing ? 'Replace the recorded decision' : 'Record a decision'}
        onClose={() => setRecording(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRecording(false)}>
              Cancel
            </Button>
            <Button
              loading={mutations.recordConferenceDecision.isPending}
              disabled={!canSubmit}
              onClick={() =>
                mutations.recordConferenceDecision.mutate(
                  {
                    outcome,
                    decisionLetter: letter,
                    ...(isReplacing ? { overrideReason } : {}),
                  },
                  { onSuccess: () => setRecording(false) },
                )
              }
            >
              {isReplacing ? 'Replace' : 'Record'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {mutations.recordConferenceDecision.isError ? (
            <Alert tone="error">{toErrorMessage(mutations.recordConferenceDecision.error)}</Alert>
          ) : null}
          <SelectInput
            label="Outcome"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value as ConferenceDecisionOutcome)}
          >
            <option value="ACCEPT">Accept</option>
            <option value="REJECT">Reject</option>
          </SelectInput>
          <TextArea
            label="Decision letter (at least 20 characters)"
            value={letter}
            onChange={(e) => setLetter(e.target.value)}
            rows={5}
            required
          />
          {isReplacing ? (
            <TextArea
              label="Reason for changing a recorded decision (at least 25 characters)"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              rows={3}
              required
            />
          ) : null}
        </div>
      </Modal>

      <ConfirmDialog
        open={clearing}
        title="Clear this decision?"
        message="No decision will be recorded for this paper until one is recorded again."
        confirmLabel="Clear decision"
        tone="danger"
        loading={mutations.clearConferenceDecision.isPending}
        onConfirm={() =>
          mutations.clearConferenceDecision.mutate(undefined, {
            onSuccess: () => setClearing(false),
          })
        }
        onCancel={() => setClearing(false)}
      />
    </div>
  );
};
