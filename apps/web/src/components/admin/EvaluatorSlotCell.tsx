import React, { useMemo, useState } from 'react';
import type {
  AdminPaperListItemDTO,
  EvaluatorCandidateDTO,
  EvaluatorSlotDTO,
  SlotAssignmentDTO,
} from '@journal/shared-types';
import { useAssignSlot, useCandidates } from '../../hooks/useAdmin.js';
import { toErrorMessage } from '../../utils/errors.js';
import { Alert, Button, Combobox, useToast } from '../ui/index.js';
import { buildEvaluatorOptions } from './evaluatorOptions.js';
import { EvaluatorProfileCard } from './EvaluatorProfileCard.js';
import { SlotChangeDialog, type SlotChangeDecision } from './SlotChangeDialog.js';

interface Props {
  paper: AdminPaperListItemDTO;
  slot: EvaluatorSlotDTO;
  other: EvaluatorSlotDTO;
  /** id of the row-level explanation read out with a disabled dropdown. */
  explainId?: string;
}

type Dialog = { kind: 'change'; candidate: EvaluatorCandidateDTO } | { kind: 'remove' } | null;

const STARTED_WORDS: Record<string, string> = {
  ACCEPTED: 'accepted',
  IN_PROGRESS: 'started reviewing',
};

/**
 * One evaluator slot of one manuscript in the submissions table: a searchable dropdown, the evaluator's profile card
 * and the saved state. Every change goes through PUT …/assignments/slots/:n, so the backend's conflict checks, audit
 * and invitation flow are never bypassed. The screen updates at once and is rolled back, with a message, if the
 * server refuses.
 */
export const EvaluatorSlotCell: React.FC<Props> = ({ paper, slot, other, explainId }) => {
  const n = slot.slotNumber;
  const assignment = slot.assignment;
  const toast = useToast();
  const mutation = useAssignSlot();
  const [wantList, setWantList] = useState(false);
  const candidates = useCandidates(paper.id, wantList);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState<string | null>(null);

  const access = paper.assignmentAccess;
  const locked = assignment?.status === 'SUBMITTED';
  const editable = (access === 'OPEN' || access === 'CHANGE_ONLY') && !locked;
  const committed = assignment !== null && assignment.status !== 'INVITED' && !locked;
  const saving = mutation.isPending;

  const options = useMemo(
    () =>
      buildEvaluatorOptions(candidates.data ?? [], {
        currentId: assignment?.evaluator.id ?? null,
        otherId: other.assignment?.evaluator.id ?? null,
        otherSlot: other.slotNumber,
      }),
    [candidates.data, assignment, other],
  );

  const run = (
    candidate: EvaluatorCandidateDTO | null,
    decision: SlotChangeDecision = {},
    extra: { overrideCapacity?: boolean } = {},
  ) => {
    setError(null);
    const optimistic: SlotAssignmentDTO | null = candidate
      ? {
          assignmentId: 'pending',
          status: 'INVITED',
          evaluator: {
            id: candidate.userId,
            name: candidate.name,
            salutation: null,
            email: candidate.email,
            affiliation: candidate.affiliation,
            department: null,
            discipline: candidate.discipline,
          },
          invitedAt: new Date().toISOString(),
          respondedAt: null,
        }
      : null;
    mutation.mutate(
      {
        paperId: paper.id,
        slot: n,
        optimistic,
        body: {
          evaluatorId: candidate?.userId ?? null,
          expectedAssignmentId: assignment?.assignmentId ?? null,
          ...(decision.reason ? { reason: decision.reason } : {}),
          ...(extra.overrideCapacity ? { overrideCapacity: true } : {}),
          ...(decision.affiliationReason
            ? { overrideAffiliation: true, affiliationOverrideReason: decision.affiliationReason }
            : {}),
        },
      },
      {
        onSuccess: (result) => {
          setDialog(null);
          toast.success(result.message);
        },
        onError: (err) => {
          setDialog(null);
          setError(toErrorMessage(err, 'The change could not be saved. The list was restored.'));
        },
      },
    );
  };

  const onSelect = (evaluatorId: string) => {
    const candidate = (candidates.data ?? []).find((c) => c.userId === evaluatorId);
    if (!candidate) return;
    const needsAffiliation = candidate.canOverride;
    const needsCapacity = candidate.warnings.includes('AT_CAPACITY');
    if (committed || needsAffiliation || needsCapacity) {
      setDialog({ kind: 'change', candidate });
      return;
    }
    run(candidate);
  };

  const currentName = assignment?.evaluator.name ?? '';
  const dialogCandidate = dialog?.kind === 'change' ? dialog.candidate : null;
  const startedWord = assignment ? (STARTED_WORDS[assignment.status] ?? '') : '';

  // ---------- read-only presentations ----------
  const showCombobox =
    access === 'OPEN' || access === 'CHANGE_ONLY' || access === 'NEEDS_SCREENING';

  return (
    <div className="space-y-2">
      {showCombobox && !locked ? (
        <Combobox
          label={`Evaluator ${n}`}
          ariaLabel={`Evaluator ${n} for ${paper.paperCode}`}
          placeholder="Select evaluator"
          options={options}
          value={assignment?.evaluator.id ?? null}
          valueLabel={currentName}
          onChange={onSelect}
          onOpen={() => setWantList(true)}
          disabled={!editable || saving}
          loading={wantList && candidates.isLoading}
          error={candidates.isError ? 'Evaluators could not be loaded.' : null}
          onRetry={() => void candidates.refetch()}
          emptyText="No evaluator matches."
          describedBy={!editable ? explainId : undefined}
        />
      ) : (
        <p className="text-xs font-semibold text-slate-700">Evaluator {n}</p>
      )}

      {assignment ? (
        <div className="space-y-1.5">
          <EvaluatorProfileCard
            person={assignment.evaluator}
            status={assignment.assignmentId === 'pending' ? undefined : assignment.status}
            pendingText={assignment.assignmentId === 'pending' ? 'Sending invitation…' : undefined}
          />
          {locked ? (
            <p className="text-xs text-slate-600">
              Review submitted. This evaluator can no longer be changed.
            </p>
          ) : null}
          {editable && assignment.assignmentId !== 'pending' ? (
            <Button
              size="sm"
              variant="secondary"
              aria-label={`Remove Evaluator ${n}, ${currentName}, from ${paper.paperCode}`}
              disabled={saving}
              onClick={() => setDialog({ kind: 'remove' })}
            >
              Remove
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          {saving ? (
            <p role="status" className="text-xs text-slate-700">
              Saving…
            </p>
          ) : null}
          {slot.vacated ? (
            <p className="text-xs text-amber-900">
              {slot.vacated.evaluatorName}{' '}
              {slot.vacated.status === 'DECLINED' ? 'declined' : 'was removed'}. Choose a
              replacement.
            </p>
          ) : !showCombobox ? (
            <p className="text-xs text-slate-600">Not assigned</p>
          ) : null}
        </>
      )}

      {error ? (
        <Alert tone="error">
          <span className="text-xs">{error}</span>
        </Alert>
      ) : null}

      <SlotChangeDialog
        key={`${dialog?.kind ?? 'none'}-${dialogCandidate?.userId ?? ''}`}
        open={dialog !== null}
        title={
          dialog?.kind === 'remove'
            ? `Remove Evaluator ${n}`
            : assignment
              ? `Change Evaluator ${n}`
              : `Assign Evaluator ${n}`
        }
        summary={
          dialog?.kind === 'remove' ? (
            <p>
              <strong>{currentName}</strong>
              {startedWord
                ? ` has already ${startedWord} this review.`
                : ' has a pending invitation.'}{' '}
              Removing them cancels the assignment and leaves Slot {n} empty. Their record is kept.
            </p>
          ) : (
            <p>
              {assignment ? (
                <>
                  <strong>{currentName}</strong>
                  {startedWord
                    ? ` has already ${startedWord} this review.`
                    : ' has a pending invitation.'}{' '}
                  Changing the evaluator cancels that assignment (the record is kept) and
                </>
              ) : (
                <>This</>
              )}{' '}
              invites <strong>{dialogCandidate?.name}</strong> as Evaluator {n} of {paper.paperCode}
              .
            </p>
          )
        }
        requireReason={committed}
        reasonLabel={
          dialog?.kind === 'remove' ? 'Reason for removing the evaluator' : 'Reason for the change'
        }
        requireAffiliationReason={Boolean(dialogCandidate?.canOverride)}
        capacityNotice={Boolean(dialogCandidate?.warnings.includes('AT_CAPACITY'))}
        confirmLabel={
          dialog?.kind === 'remove'
            ? 'Remove evaluator'
            : assignment
              ? 'Change evaluator'
              : 'Send invitation'
        }
        tone={dialog?.kind === 'remove' ? 'danger' : 'primary'}
        loading={saving}
        onCancel={() => setDialog(null)}
        onConfirm={(decision) =>
          run(dialog?.kind === 'change' ? dialog.candidate : null, decision, {
            overrideCapacity: Boolean(dialogCandidate?.warnings.includes('AT_CAPACITY')),
          })
        }
      />
    </div>
  );
};
