import React, { useMemo, useState } from 'react';
import type { EvaluatorCandidateDTO } from '@journal/shared-types';
import { useCandidates, type useAdminPaperMutations } from '../../hooks/useAdmin.js';
import { Alert, Badge, Button, Modal, Spinner, TextInput } from '../ui/index.js';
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
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [days, setDays] = useState(String(defaultDeadlineDays));
  const [overrideCapacity, setOverrideCapacity] = useState(false);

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
  const pending = mutations.assign.isPending || mutations.replaceSlot.isPending;
  const deadlineValid = Number(days) >= 3 && Number(days) <= 120;
  const canSubmit =
    selected.length === required && deadlineValid && (!needsOverride || overrideCapacity);

  const toggle = (candidate: EvaluatorCandidateDTO) => {
    setSelected((current) => {
      if (current.includes(candidate.userId))
        return current.filter((id) => id !== candidate.userId);
      if (required === 1) return [candidate.userId];
      return current.length >= required
        ? [...current.slice(1), candidate.userId]
        : [...current, candidate.userId];
    });
  };

  const submit = () => {
    const reviewDeadlineDays = Number(days);
    if (mode.type === 'assign') {
      mutations.assign.mutate(
        { evaluatorIds: selected, reviewDeadlineDays, overrideCapacity },
        { onSuccess: onClose },
      );
    } else {
      mutations.replaceSlot.mutate(
        {
          slot: mode.slot,
          body: { evaluatorId: selected[0], reviewDeadlineDays, overrideCapacity },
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
            const blocked = !c.isEligible || c.warnings.includes('UNAVAILABLE');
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
