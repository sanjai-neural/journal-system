import React from 'react';
import { AlertTriangle, CheckCircle2, Gavel, History, Lock } from 'lucide-react';
import type { AdminPaperDetailDTO } from '@journal/shared-types';
import { useReviewsForDecision } from '../../hooks/useAdmin.js';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Spinner } from '../ui/index.js';
import { ReviewScorecard } from './ReviewScorecard.js';
import { ReviewQualityControl } from './ReviewQualityControl.js';
import {
  DECISION_LABEL,
  DECISION_TONE,
  RECOMMENDATION_LABEL,
  RECOMMENDATION_TONE,
} from '../../utils/labels.js';
import { formatDateTime } from '../../utils/format.js';
import { DirectBadge } from './direct/DirectBadge.js';

interface Props {
  paper: AdminPaperDetailDTO;
  onRender: () => void;
  onOverride: () => void;
  onEditorOnly: () => void;
  editorOnlyPending: boolean;
}

/** Side-by-side synthesis of the independent evaluations plus the decision & override controls. */
export const DecisionStudio: React.FC<Props> = ({
  paper,
  onRender,
  onOverride,
  onEditorOnly,
  editorOnlyPending,
}) => {
  const hasRound = paper.rounds.length > 0;
  const { data, isLoading, isError } = useReviewsForDecision(paper.id, hasRound);
  const canRender = paper.availableActions.includes('RENDER_DECISION');
  const canOverride = paper.availableActions.includes('OVERRIDE_DECISION');
  const canEditorOnly = paper.availableActions.includes('START_EDITOR_ONLY_ROUND');
  const history = [...paper.decisions].sort((a, b) => b.renderedAt.localeCompare(a.renderedAt));

  const historyCard = (
    <Card>
      <CardHeader
        title="Decision history"
        icon={<History className="h-4 w-4 text-slate-500" />}
        subtitle="Every decision is permanent; overrides keep the full chain"
      />
      {history.length === 0 ? (
        <p className="px-5 py-6 text-sm text-slate-500">
          No editorial decision has been rendered yet.
        </p>
      ) : (
        <ol className="divide-y divide-slate-100">
          {history.map((d) => (
            <li key={d.id} className="space-y-2 px-5 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={DECISION_TONE[d.decisionType]}>{DECISION_LABEL[d.decisionType]}</Badge>
                {d.isCurrent ? (
                  <Badge tone="indigo">Current</Badge>
                ) : (
                  <Badge tone="slate">Superseded</Badge>
                )}
                {d.isOverride ? <Badge tone="rose">Override</Badge> : null}
                {d.basis === 'EDITORIAL_DIRECT' ? (
                  <DirectBadge reviewPath="EDITORIAL_DIRECT" />
                ) : null}
                <span className="text-[11px] text-slate-500">
                  {d.roundNumber === null ? 'No review round' : `Round ${d.roundNumber}`} ·{' '}
                  {d.editorName} · {formatDateTime(d.renderedAt)}
                </span>
              </div>
              {d.directReason ? (
                <p className="rounded-md border-l-4 border-indigo-300 bg-indigo-50 p-2 text-xs text-indigo-950">
                  <strong>Reason for publishing without review (editors only):</strong>{' '}
                  <span className="whitespace-pre-wrap">{d.directReason}</span>
                </p>
              ) : null}
              {d.overrideReason ? (
                <p className="rounded-md border-l-4 border-rose-300 bg-rose-50 p-2 text-xs text-rose-900">
                  <strong>Justification:</strong> {d.overrideReason}
                </p>
              ) : null}
              <p className="whitespace-pre-wrap text-sm text-slate-700">{d.decisionLetter}</p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );

  if (!hasRound) {
    // a paper published directly never had a round, but its decision and the editors' reason still belong here
    if (history.length > 0) return historyCard;
    return (
      <Card>
        <EmptyState
          icon={<Gavel className="h-7 w-7" />}
          title="No evaluations yet"
          description="Independent reviews will appear here side by side once both evaluators have submitted."
        />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <Lock className="h-4 w-4" aria-hidden="true" />
          Evaluator identities and confidential comments are visible to editors only.
        </div>
        <div className="flex flex-wrap gap-2">
          {canEditorOnly ? (
            <Button variant="secondary" onClick={onEditorOnly} loading={editorOnlyPending}>
              Decide without re-review
            </Button>
          ) : null}
          {canRender ? (
            <Button onClick={onRender} icon={<Gavel className="h-4 w-4" />}>
              Render decision
            </Button>
          ) : null}
          {canOverride ? (
            <Button
              variant="danger"
              onClick={onOverride}
              icon={<AlertTriangle className="h-4 w-4" />}
            >
              Override decision
            </Button>
          ) : null}
        </div>
      </div>

      {isLoading ? (
        <Spinner label="Loading evaluations…" />
      ) : isError || !data ? (
        <Alert tone="info">No submitted reviews are available for the latest round.</Alert>
      ) : (
        <>
          <p className="text-xs text-slate-500">
            Round {data.roundNumber} · manuscript v{data.paperVersionNumber}
            {data.isEditorOnly ? ' · editor-only round' : ''}
          </p>
          {data.reviews.length === 2 && data.reviews.every((r) => r.readyToPublish === true) ? (
            <Alert tone="success">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Both evaluators marked this
                ready to publish.
              </span>
            </Alert>
          ) : null}
          {data.reviews.length === 0 ? (
            <Card>
              <EmptyState
                title={data.isEditorOnly ? 'Editor-only round' : 'No submitted reviews'}
                description={
                  data.isEditorOnly
                    ? 'This round has no external evaluators; the decision rests with the editor.'
                    : 'Waiting for the evaluators to submit.'
                }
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
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={RECOMMENDATION_TONE[r.recommendation]}>
                          Recommends: {RECOMMENDATION_LABEL[r.recommendation]}
                        </Badge>
                        <Badge
                          tone={
                            r.readyToPublish === true
                              ? 'emerald'
                              : r.readyToPublish === false
                                ? 'amber'
                                : 'slate'
                          }
                        >
                          Ready to publish:{' '}
                          {r.readyToPublish === true
                            ? 'Yes'
                            : r.readyToPublish === false
                              ? 'No'
                              : 'Not asked'}
                        </Badge>
                      </div>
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
        </>
      )}

      {historyCard}
    </div>
  );
};
