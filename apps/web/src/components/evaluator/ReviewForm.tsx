import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Lock, Save, Send } from 'lucide-react';
import {
  SCORE_CRITERIA,
  SCORE_CRITERION_LABELS,
  type EvaluatorAssignmentDetailDTO,
  type ReviewRecommendation,
  type ScoreCriterion,
} from '@journal/shared-types';
import { useEvaluatorMutations } from '../../hooks/useEvaluator.js';
import { Alert, Badge, Button, Card, CardHeader, ConfirmDialog, TextArea } from '../ui/index.js';
import { ScoreSelector } from './ScoreSelector.js';
import { DECISION_LABEL } from '../../utils/labels.js';

const CRITERION_HELP: Record<ScoreCriterion, string> = {
  RESEARCH_ORIGINALITY: 'Novelty and the theoretical or practical contribution.',
  TECHNICAL_QUALITY: 'Rigor, correctness and experimental validity.',
  METHODOLOGY: 'Appropriateness, reproducibility and research design.',
  RESULTS_ANALYSIS: 'Quality of evidence, analysis and conclusions.',
  WRITING_PRESENTATION: 'Clarity, organisation and scholarly tone.',
  REFERENCES_CITATIONS: 'Coverage of prior work and proper attribution.',
};

const RECOMMENDATIONS: ReviewRecommendation[] = [
  'ACCEPT',
  'MINOR_REVISION',
  'MAJOR_REVISION',
  'REJECT',
];
const MIN_COMMENT = 50;

interface FormState {
  scores: Partial<Record<ScoreCriterion, number>>;
  remarks: Partial<Record<ScoreCriterion, string>>;
  recommendation: ReviewRecommendation | '';
  commentsForAuthor: string;
  confidentialComments: string;
  readyToPublish: boolean;
}

const fromDraft = (assignment: EvaluatorAssignmentDetailDTO): FormState => {
  const draft = assignment.draft;
  const scores: FormState['scores'] = {};
  const remarks: FormState['remarks'] = {};
  for (const s of draft?.scores ?? []) {
    scores[s.criterion] = s.score;
    if (s.remarks) remarks[s.criterion] = s.remarks;
  }
  return {
    scores,
    remarks,
    recommendation: draft?.recommendation ?? '',
    commentsForAuthor: draft?.commentsForAuthor ?? '',
    confidentialComments: draft?.confidentialComments ?? '',
    readyToPublish: false,
  };
};

const toDraftPayload = (f: FormState) => ({
  recommendation: f.recommendation || null,
  scores: SCORE_CRITERIA.filter((c) => f.scores[c] !== undefined).map((c) => ({
    criterion: c,
    score: f.scores[c] as number,
    ...(f.remarks[c]?.trim() ? { remarks: f.remarks[c]!.trim() } : {}),
  })),
  commentsForAuthor: f.commentsForAuthor,
  confidentialComments: f.confidentialComments,
});

export const ReviewForm: React.FC<{ assignment: EvaluatorAssignmentDetailDTO }> = ({
  assignment,
}) => {
  const mutations = useEvaluatorMutations(assignment.assignmentId);
  const [form, setForm] = useState<FormState>(() => fromDraft(assignment));
  const [confirming, setConfirming] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(
    assignment.draft ? new Date(assignment.draft.updatedAt) : null,
  );
  const dirty = useRef(false);
  const lastSaved = useRef(JSON.stringify(toDraftPayload(form)));

  const update = (patch: Partial<FormState>) => {
    dirty.current = true;
    setForm((f) => ({ ...f, ...patch }));
  };

  const saveNow = async () => {
    const payload = toDraftPayload(form);
    const serialised = JSON.stringify(payload);
    if (serialised === lastSaved.current) return;
    await mutations.saveDraft.mutateAsync(payload);
    lastSaved.current = serialised;
    dirty.current = false;
    setSavedAt(new Date());
  };

  // Debounced autosave of the in-progress review
  useEffect(() => {
    if (!dirty.current) return undefined;
    const handle = setTimeout(() => {
      void saveNow().catch(() => undefined);
    }, 1500);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  const errors = useMemo(() => {
    const e: {
      scores: Partial<Record<ScoreCriterion, string>>;
      recommendation?: string;
      comments?: string;
    } = { scores: {} };
    for (const c of SCORE_CRITERIA)
      if (form.scores[c] === undefined) e.scores[c] = 'Select a score from 1 to 5.';
    if (!form.recommendation) e.recommendation = 'Choose a recommendation.';
    if (form.commentsForAuthor.trim().length < MIN_COMMENT)
      e.comments = `Provide at least ${MIN_COMMENT} characters of feedback for the author (${form.commentsForAuthor.trim().length}/${MIN_COMMENT}).`;
    return e;
  }, [form]);

  const valid =
    Object.keys(errors.scores).length === 0 && !errors.recommendation && !errors.comments;
  const disabled = !assignment.canSubmit;
  const scoredCount = SCORE_CRITERIA.filter((c) => form.scores[c] !== undefined).length;

  const submit = () => {
    mutations.submit.mutate(
      {
        recommendation: form.recommendation as ReviewRecommendation,
        scores: SCORE_CRITERIA.map((c) => ({
          criterion: c,
          score: form.scores[c] as number,
          ...(form.remarks[c]?.trim() ? { remarks: form.remarks[c]!.trim() } : {}),
        })),
        commentsForAuthor: form.commentsForAuthor.trim(),
        ...(form.confidentialComments.trim()
          ? { confidentialComments: form.confidentialComments.trim() }
          : {}),
        readyToPublish: form.readyToPublish,
      },
      { onSuccess: () => setConfirming(false) },
    );
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setAttempted(true);
        if (valid && !disabled) setConfirming(true);
      }}
      className="review-form space-y-6"
      aria-label="Evaluation report"
      noValidate
    >
      {disabled ? (
        <Alert tone="info" title="Review submission opens when both reviewers have accepted">
          You can read the manuscript and save a draft now. Submission is enabled as soon as the
          second reviewer accepts and the review round starts.
        </Alert>
      ) : null}

      <Card>
        <CardHeader
          title="1 · Scorecard"
          subtitle="Exactly six standardized criteria, scored from 1 (poor) to 5 (outstanding)"
          actions={
            <Badge tone={scoredCount === SCORE_CRITERIA.length ? 'emerald' : 'slate'}>
              {scoredCount} of {SCORE_CRITERIA.length} scored
            </Badge>
          }
        />
        <div className="divide-y divide-slate-100">
          {SCORE_CRITERIA.map((criterion) => (
            <div key={criterion} className="grid gap-3 p-5 lg:grid-cols-[1fr_1fr]">
              <ScoreSelector
                name={`score-${criterion}`}
                label={SCORE_CRITERION_LABELS[criterion]}
                description={CRITERION_HELP[criterion]}
                value={form.scores[criterion] ?? null}
                onChange={(n) => update({ scores: { ...form.scores, [criterion]: n } })}
                error={attempted ? errors.scores[criterion] : null}
              />
              <TextArea
                label="Remarks (optional)"
                value={form.remarks[criterion] ?? ''}
                onChange={(e) =>
                  update({ remarks: { ...form.remarks, [criterion]: e.target.value } })
                }
                rows={2}
                maxLength={500}
                counter
                aria-label={`Remarks for ${SCORE_CRITERION_LABELS[criterion]}`}
              />
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader title="2 · Written evaluation" />
        <div className="p-5">
          <TextArea
            label="Feedback for the author"
            required
            value={form.commentsForAuthor}
            onChange={(e) => update({ commentsForAuthor: e.target.value })}
            rows={9}
            maxLength={20000}
            counter
            help="Visible to the author after the editorial decision. Be constructive and specific. Plain text only."
            error={attempted ? errors.comments : null}
          />
        </div>
      </Card>

      <Card className="border-amber-200">
        <CardHeader
          title="3 · Confidential comments to the editors"
          subtitle="Never shown to the author, at any stage"
          icon={<Lock className="h-4 w-4 text-amber-700" />}
        />
        <div className="bg-amber-50/60 p-5">
          <TextArea
            label="Confidential editorial comments"
            value={form.confidentialComments}
            onChange={(e) => update({ confidentialComments: e.target.value })}
            rows={4}
            maxLength={10000}
            counter
          />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="4 · Recommendation"
          subtitle="Advisory only — the editors render the official decision"
        />
        <fieldset className="grid gap-3 p-5 sm:grid-cols-2">
          <legend className="sr-only">Recommendation</legend>
          {RECOMMENDATIONS.map((r) => (
            <label
              key={r}
              className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm font-semibold ${form.recommendation === r ? 'border-slate-900 bg-slate-50' : 'border-slate-200'}`}
            >
              <input
                type="radio"
                name="recommendation"
                value={r}
                checked={form.recommendation === r}
                onChange={() => update({ recommendation: r })}
              />
              {DECISION_LABEL[r]}
            </label>
          ))}
        </fieldset>
        {attempted && errors.recommendation ? (
          <p role="alert" className="px-5 pb-4 text-xs font-medium text-danger-600">
            {errors.recommendation}
          </p>
        ) : null}
        <label className="flex items-start gap-3 border-t border-slate-100 p-5 text-sm text-slate-700">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={form.readyToPublish}
            onChange={(e) => update({ readyToPublish: e.target.checked })}
          />
          <span>
            <span className="flex items-center gap-1.5 font-semibold text-slate-900">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> I believe this manuscript is
              ready to publish
            </span>
            <span className="text-xs text-slate-500">
              A recommendation only, visible to the editors alone — it never decides anything by
              itself. The editors still render the official decision, and may accept, revise or
              reject regardless of what you check here.
            </span>
          </span>
        </label>
      </Card>

      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white/95 p-4 shadow-lg backdrop-blur">
        <p className="text-xs text-slate-500" aria-live="polite">
          {mutations.saveDraft.isPending
            ? 'Saving draft…'
            : savedAt
              ? `Draft saved ${savedAt.toLocaleTimeString()}`
              : 'Changes are saved automatically as a draft.'}
        </p>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            icon={<Save className="h-4 w-4" />}
            loading={mutations.saveDraft.isPending}
            onClick={() => void saveNow().catch(() => undefined)}
          >
            Save draft
          </Button>
          <Button type="submit" disabled={disabled} icon={<Send className="h-4 w-4" />}>
            Submit review
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        title="Submit your review?"
        confirmLabel="Submit and lock"
        loading={mutations.submit.isPending}
        message="Once submitted, your review is locked permanently and cannot be edited. Please confirm your scores, recommendation and comments are final."
        onCancel={() => setConfirming(false)}
        onConfirm={submit}
      />
    </form>
  );
};
