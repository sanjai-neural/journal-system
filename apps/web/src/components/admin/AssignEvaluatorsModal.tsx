import React, { useMemo, useState } from 'react';
import type { EvaluatorCandidateDTO } from '@journal/shared-types';
import {
  useCandidates,
  useEvaluatorSuggestions,
  type useAdminPaperMutations,
} from '../../hooks/useAdmin.js';
import { Alert, Badge, Button, Modal, Spinner, TextArea, TextInput } from '../ui/index.js';
import { CONFLICT_LABEL } from '../../utils/labels.js';

type Mutations = ReturnType<typeof useAdminPaperMutations>;

interface Props {
  open: boolean;
  onClose: () => void;
  paperId: string;
  mutations: Mutations;
  /** `assign` selects two evaluators for Slot 1/2; `replace` selects one for a vacated slot. */
  mode: { type: 'assign' } | { type: 'replace'; slot: number };
  defaultDeadlineDays?: number;
}

export const AssignEvaluatorsModal: React.FC<Props> = ({
  open,
  onClose,
  paperId,
  mutations,
  mode,
  defaultDeadlineDays = 21,
}) => {
  const { data, isLoading, isError } = useCandidates(paperId, open);
  const suggestions = useEvaluatorSuggestions(paperId, open);
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [days, setDays] = useState(String(defaultDeadlineDays));
  const [overrideCapacity, setOverrideCapacity] = useState(false);
  const [affiliationReason, setAffiliationReason] = useState('');

  const required = mode.type === 'assign' ? 2 : 1;
  const visible = useMemo(() => {
    const term = filter.trim().toLowerCase();
    return (data ?? []).filter(
      (c) =>
        !term ||
        [c.name, c.email, c.discipline, ...c.specializations]
          .join(' ')
          .toLowerCase()
          .includes(term),
    );
  }, [data, filter]);

  const byId = new Map((data ?? []).map((c) => [c.userId, c]));
  const needsOverride = selected.some((id) => byId.get(id)?.warnings.includes('AT_CAPACITY'));
  // Same affiliation as an author blocks, unless the editor gives a written reason (audited).
  const needsAffiliationReason = selected.some((id) => byId.get(id)?.canOverride);
  const affiliationReasonOk = !needsAffiliationReason || affiliationReason.trim().length >= 20;
  const pending = mutations.assign.isPending || mutations.replaceSlot.isPending;
  const deadlineValid = Number(days) >= 3 && Number(days) <= 120;
  const canSubmit =
    selected.length === required &&
    deadlineValid &&
    (!needsOverride || overrideCapacity) &&
    affiliationReasonOk;

  const toggleId = (userId: string) => {
    setSelected((current) => {
      if (current.includes(userId)) return current.filter((id) => id !== userId);
      if (required === 1) return [userId];
      return current.length >= required ? [...current.slice(1), userId] : [...current, userId];
    });
  };
  const toggle = (candidate: EvaluatorCandidateDTO) => toggleId(candidate.userId);

  const submit = () => {
    const reviewDeadlineDays = Number(days);
    const affiliation = needsAffiliationReason
      ? { overrideAffiliation: true, affiliationOverrideReason: affiliationReason.trim() }
      : {};
    if (mode.type === 'assign') {
      mutations.assign.mutate(
        { evaluatorIds: selected, reviewDeadlineDays, overrideCapacity, ...affiliation },
        { onSuccess: onClose },
      );
    } else {
      mutations.replaceSlot.mutate(
        {
          slot: mode.slot,
          body: { evaluatorId: selected[0], reviewDeadlineDays, overrideCapacity, ...affiliation },
        },
        { onSuccess: onClose },
      );
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={
        mode.type === 'assign'
          ? 'Assign evaluators (Slot 1 & Slot 2)'
          : `Assign replacement for Slot ${mode.slot}`
      }
      description={
        mode.type === 'assign'
          ? 'Select exactly two distinct, non-conflicted evaluators. The first selection becomes Slot 1.'
          : 'The previous record is preserved in the review history.'
      }
      footer={
        <>
          <span className="mr-auto text-xs text-slate-500" aria-live="polite">
            {selected.length}/{required} selected
          </span>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!canSubmit} loading={pending} onClick={submit}>
            {mode.type === 'assign' ? 'Send invitations' : 'Assign replacement'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
        <TextInput
          label="Filter evaluators"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Name, e-mail, discipline or specialisation"
        />
        <TextInput
          label="Review deadline (days)"
          type="number"
          min={3}
          max={120}
          value={days}
          onChange={(e) => setDays(e.target.value)}
          error={deadlineValid ? null : 'Between 3 and 120'}
        />
      </div>

      {mode.type === 'assign' ? (
        <div className="mt-4 grid grid-cols-2 gap-3" aria-label="Evaluator slots">
          {[1, 2].map((slotNumber) => {
            const candidate = byId.get(selected[slotNumber - 1] ?? '');
            return (
              <div
                key={slotNumber}
                className={`rounded-lg border p-3 ${
                  candidate
                    ? 'border-indigo-300 bg-indigo-50/60'
                    : 'border-dashed border-slate-300 bg-slate-50'
                }`}
              >
                <p
                  className={`text-xs font-semibold uppercase tracking-wider ${
                    candidate ? 'text-indigo-700' : 'text-slate-500'
                  }`}
                >
                  Slot {slotNumber}
                </p>
                {candidate ? (
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-semibold text-slate-900">
                      {candidate.name}
                    </span>
                    <button
                      type="button"
                      className="shrink-0 text-xs font-semibold text-indigo-700 hover:text-indigo-900"
                      onClick={() => toggleId(candidate.userId)}
                      aria-label={`Remove ${candidate.name} from slot ${slotNumber}`}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <p className="mt-1 text-sm text-slate-400">Not yet selected</p>
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      <section
        aria-labelledby="suggested-heading"
        className="mt-4 rounded-lg border border-indigo-200 bg-indigo-50/50 p-4"
      >
        <h3 id="suggested-heading" className="text-sm font-semibold text-slate-900">
          Suggested evaluators
        </h3>
        <p className="text-[11px] text-slate-600">
          Ranked by overlap between the manuscript’s keywords and each evaluator’s expertise. Anyone
          with a conflict of interest, the same affiliation as an author, no availability or no
          spare capacity is left out of the suggestions (the full list below still allows a
          same-affiliation evaluator with a written reason).
        </p>
        {suggestions.isLoading ? (
          <Spinner label="Matching keywords…" />
        ) : suggestions.isError || !suggestions.data ? (
          <p className="mt-2 text-xs text-slate-600">Suggestions are unavailable right now.</p>
        ) : suggestions.data.suggestions.length === 0 ? (
          <p className="mt-2 text-xs text-slate-700">
            No available evaluator matches this manuscript’s keywords. Use the full list below.
          </p>
        ) : (
          <ul className="mt-3 space-y-2" aria-label="Suggested evaluators">
            {suggestions.data.suggestions.map((s) => {
              const chosen = selected.includes(s.userId);
              return (
                <li
                  key={s.userId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">
                      {s.name} <span className="font-normal text-slate-500">· match {s.score}</span>
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Matches: {s.matchedTerms.join(', ')} · {s.activeReviewCount}/
                      {s.maxActiveReviews} active
                      {s.qualityAverage !== null
                        ? ` · review quality ${s.qualityAverage.toFixed(1)}/5 (${s.qualityRatingCount})`
                        : ''}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant={chosen ? 'primary' : 'secondary'}
                    aria-label={`${chosen ? 'Selected' : 'Select'} suggested evaluator ${s.name}`}
                    onClick={() => toggleId(s.userId)}
                  >
                    {chosen ? 'Selected' : 'Select'}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {suggestions.data ? (
          <p className="mt-2 text-[11px] text-slate-500">
            Left out: {suggestions.data.excluded.conflict} conflict
            {suggestions.data.excluded.conflict === 1 ? '' : 's'},{' '}
            {suggestions.data.excluded.sameAffiliation} same affiliation,{' '}
            {suggestions.data.excluded.unavailable} unavailable,{' '}
            {suggestions.data.excluded.atCapacity} at capacity,{' '}
            {suggestions.data.excluded.noKeywordOverlap} without keyword overlap.
          </p>
        ) : null}
      </section>

      {isLoading ? (
        <Spinner label="Checking conflicts of interest…" />
      ) : isError ? (
        <Alert tone="error">Evaluator candidates could not be loaded.</Alert>
      ) : visible.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">
          No evaluators match. Invite evaluators from the Evaluators page first.
        </p>
      ) : (
        <ul
          className="mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200"
          aria-label="Evaluator candidates"
        >
          {visible.map((c) => {
            const blocked = (!c.isEligible && !c.canOverride) || c.warnings.includes('UNAVAILABLE');
            const checked = selected.includes(c.userId);
            return (
              <li key={c.userId}>
                <label
                  className={`flex items-start gap-3 px-4 py-3 text-sm ${blocked ? 'cursor-not-allowed bg-slate-50 opacity-60' : 'cursor-pointer hover:bg-slate-50'}`}
                >
                  <input
                    type={required === 1 ? 'radio' : 'checkbox'}
                    name="candidate"
                    checked={checked}
                    disabled={blocked}
                    onChange={() => toggle(c)}
                    className="mt-1"
                    aria-label={`Select ${c.name}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{c.name}</span>
                      {checked && mode.type === 'assign' ? (
                        <Badge tone="indigo">Slot {selected.indexOf(c.userId) + 1}</Badge>
                      ) : null}
                    </span>
                    <span className="block text-xs text-slate-500">
                      {c.email} · {c.discipline}
                      {c.specializations.length ? ` · ${c.specializations.join(', ')}` : ''}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Badge tone="slate">
                        {c.activeReviewCount}/{c.maxActiveReviews} active · {c.completedReviewCount}{' '}
                        completed
                      </Badge>
                      {c.conflicts.map((x) => (
                        <Badge key={x} tone="rose">
                          {CONFLICT_LABEL[x] ?? x}
                        </Badge>
                      ))}
                      {c.warnings.map((x) => (
                        <Badge key={x} tone="amber">
                          {CONFLICT_LABEL[x] ?? x}
                        </Badge>
                      ))}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      {needsAffiliationReason ? (
        <div className="mt-4">
          <TextArea
            label="Reason for overriding the same-affiliation block (required)"
            value={affiliationReason}
            onChange={(e) => setAffiliationReason(e.target.value)}
            rows={3}
            required
            help="A selected evaluator has the same affiliation as an author. At least 20 characters; recorded in the audit trail."
          />
        </div>
      ) : null}

      {needsOverride ? (
        <label className="mt-4 flex items-start gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={overrideCapacity}
            onChange={(e) => setOverrideCapacity(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            A selected evaluator is at their configured review capacity. I confirm assigning them
            anyway (recorded in the audit trail).
          </span>
        </label>
      ) : null}
    </Modal>
  );
};
