import React, { useEffect, useState } from 'react';
import type { EditorialDecisionType } from '@journal/shared-types';
import type { useAdminPaperMutations } from '../../hooks/useAdmin.js';
import { Alert, Button, Modal, TextArea, TextInput } from '../ui/index.js';
import { DECISION_LABEL } from '../../utils/labels.js';

type Mutations = ReturnType<typeof useAdminPaperMutations>;

const DECISIONS: Array<{ value: EditorialDecisionType; hint: string }> = [
  { value: 'ACCEPT', hint: 'Accept without further revisions.' },
  { value: 'MINOR_REVISION', hint: 'Minor textual or reference changes (default 14 days).' },
  { value: 'MAJOR_REVISION', hint: 'Substantial changes required (default 45 days).' },
  { value: 'REJECT', hint: 'Reject the submission.' },
];

/** Resets local form state each time a dialog is (re)opened. */
function useResetOnOpen(open: boolean, reset: () => void) {
  useEffect(() => {
    if (open) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

interface BaseProps {
  open: boolean;
  onClose: () => void;
}

// -------------------------------------------------------------------------------------------
export const ScreeningModal: React.FC<BaseProps & { mutations: Mutations }> = ({
  open,
  onClose,
  mutations,
}) => {
  const [action, setAction] = useState<'PROCEED_TO_REVIEW' | 'DESK_REJECT'>('PROCEED_TO_REVIEW');
  const [notes, setNotes] = useState('');
  useResetOnOpen(open, () => {
    setAction('PROCEED_TO_REVIEW');
    setNotes('');
  });
  const reject = action === 'DESK_REJECT';
  const tooShort = reject && notes.trim().length < 10;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Desk screening"
      description="Decide whether this manuscript proceeds to peer review."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={reject ? 'danger' : 'primary'}
            disabled={tooShort}
            loading={mutations.deskScreen.isPending}
            onClick={() =>
              mutations.deskScreen.mutate(
                { action, decisionNotes: notes.trim() || undefined },
                { onSuccess: onClose },
              )
            }
          >
            {reject ? 'Desk reject' : 'Send to review'}
          </Button>
        </>
      }
    >
      <fieldset className="space-y-3">
        <legend className="sr-only">Screening outcome</legend>
        {(['PROCEED_TO_REVIEW', 'DESK_REJECT'] as const).map((value) => (
          <label
            key={value}
            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${action === value ? 'border-slate-900 bg-slate-50' : 'border-slate-200'}`}
          >
            <input
              type="radio"
              name="screening-action"
              value={value}
              checked={action === value}
              onChange={() => setAction(value)}
              className="mt-1"
            />
            <span>
              <span className="block text-sm font-semibold">
                {value === 'PROCEED_TO_REVIEW' ? 'Proceed to peer review' : 'Desk reject'}
              </span>
              <span className="block text-xs text-slate-500">
                {value === 'PROCEED_TO_REVIEW'
                  ? 'The paper moves to “awaiting reviewer assignment”.'
                  : 'The paper is rejected without external review; the note below is shared with the author.'}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <TextArea
        containerClassName="mt-4"
        label={reject ? 'Note to the author' : 'Internal screening notes (optional)'}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={4}
        maxLength={2000}
        counter
        required={reject}
        error={tooShort && notes.length > 0 ? 'At least 10 characters are required.' : null}
        help={
          reject
            ? 'Explain why the manuscript is not suitable for peer review.'
            : 'Stored in the audit trail only; not shown to the author.'
        }
      />
    </Modal>
  );
};

// -------------------------------------------------------------------------------------------
export const CancelAssignmentModal: React.FC<
  BaseProps & { mutations: Mutations; assignmentId: string | null; evaluatorName?: string }
> = ({ open, onClose, mutations, assignmentId, evaluatorName }) => {
  const [reason, setReason] = useState('');
  useResetOnOpen(open, () => setReason(''));
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title="Cancel assignment"
      description={
        evaluatorName ? `${evaluatorName} will be notified and the slot becomes vacant.` : undefined
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep assignment
          </Button>
          <Button
            variant="danger"
            disabled={reason.trim().length < 5 || !assignmentId}
            loading={mutations.cancelAssignment.isPending}
            onClick={() =>
              assignmentId &&
              mutations.cancelAssignment.mutate(
                { assignmentId, reason: reason.trim() },
                { onSuccess: onClose },
              )
            }
          >
            Cancel assignment
          </Button>
        </>
      }
    >
      <TextArea
        label="Reason (recorded in the audit trail)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={3}
        maxLength={1000}
        required
      />
    </Modal>
  );
};

// -------------------------------------------------------------------------------------------
export const WithdrawalModal: React.FC<
  BaseProps & { mutations: Mutations; reason?: string | null }
> = ({ open, onClose, mutations, reason }) => {
  const [note, setNote] = useState('');
  useResetOnOpen(open, () => setNote(''));
  const resolve = (action: 'APPROVE' | 'REJECT') =>
    mutations.resolveWithdrawal.mutate(
      { action, note: note.trim() || undefined },
      { onSuccess: onClose },
    );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Withdrawal request"
      description="The author has asked to withdraw this manuscript."
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => resolve('REJECT')}
            loading={mutations.resolveWithdrawal.isPending}
          >
            Decline request
          </Button>
          <Button
            variant="danger"
            onClick={() => resolve('APPROVE')}
            loading={mutations.resolveWithdrawal.isPending}
          >
            Approve withdrawal
          </Button>
        </>
      }
    >
      {reason ? (
        <blockquote className="mb-4 rounded-lg border-l-4 border-slate-300 bg-slate-50 p-3 text-sm text-slate-700">
          {reason}
        </blockquote>
      ) : null}
      <Alert tone="warning">
        Approving cancels every open evaluator assignment. Declining returns the paper to its
        previous status.
      </Alert>
      <TextArea
        containerClassName="mt-4"
        label="Note to the author (optional)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={3}
        maxLength={2000}
      />
    </Modal>
  );
};

// -------------------------------------------------------------------------------------------
export const DecisionModal: React.FC<
  BaseProps & {
    mutations: Mutations;
    mode: 'render' | 'override';
    currentType?: EditorialDecisionType;
  }
> = ({ open, onClose, mutations, mode, currentType }) => {
  const [type, setType] = useState<EditorialDecisionType>('ACCEPT');
  const [letter, setLetter] = useState('');
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('');
  useResetOnOpen(open, () => {
    setType(DECISIONS.find((d) => d.value !== currentType)?.value ?? 'ACCEPT');
    setLetter('');
    setReason('');
    setDays('');
  });

  const override = mode === 'override';
  const isRevision = type === 'MINOR_REVISION' || type === 'MAJOR_REVISION';
  const letterError =
    letter.length > 0 && letter.trim().length < 20
      ? 'The decision letter must be at least 20 characters.'
      : null;
  const reasonError =
    override && reason.length > 0 && reason.trim().length < 25
      ? 'The justification must be at least 25 characters.'
      : null;
  const valid =
    letter.trim().length >= 20 &&
    (!override || reason.trim().length >= 25) &&
    (!override || type !== currentType);
  const pending = mutations.renderDecision.isPending || mutations.overrideDecision.isPending;

  const submit = () => {
    const revisionDeadlineDays = isRevision && days ? Number(days) : undefined;
    if (override) {
      mutations.overrideDecision.mutate(
        {
          newDecisionType: type,
          overrideReason: reason.trim(),
          decisionLetter: letter.trim(),
          revisionDeadlineDays,
        },
        { onSuccess: onClose },
      );
    } else {
      mutations.renderDecision.mutate(
        { decisionType: type, decisionLetter: letter.trim(), revisionDeadlineDays },
        { onSuccess: onClose },
      );
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={override ? 'Override editorial decision' : 'Render editorial decision'}
      description={
        override
          ? 'The current decision is preserved in an immutable history; a written justification is mandatory.'
          : 'This is the official decision sent to the author. It is stored separately from the evaluators’ recommendations.'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={override ? 'danger' : 'primary'}
            disabled={!valid}
            loading={pending}
            onClick={submit}
          >
            {override ? 'Override decision' : 'Send decision'}
          </Button>
        </>
      }
    >
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-2 text-xs font-semibold text-slate-700">Decision</legend>
        {DECISIONS.map((d) => {
          const disabled = override && d.value === currentType;
          return (
            <label
              key={d.value}
              className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'} ${type === d.value ? 'border-slate-900 bg-slate-50' : 'border-slate-200'}`}
            >
              <input
                type="radio"
                name="decision-type"
                value={d.value}
                checked={type === d.value}
                disabled={disabled}
                onChange={() => setType(d.value)}
                className="mt-1"
              />
              <span>
                <span className="block font-semibold">{DECISION_LABEL[d.value]}</span>
                <span className="block text-[11px] text-slate-500">{d.hint}</span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {isRevision ? (
        <TextInput
          containerClassName="mt-4 max-w-xs"
          label="Revision deadline (days)"
          type="number"
          min={1}
          max={180}
          value={days}
          onChange={(e) => setDays(e.target.value)}
          help="Leave blank for the default window."
        />
      ) : null}

      {override ? (
        <TextArea
          containerClassName="mt-4"
          label="Justification for the override"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          maxLength={5000}
          counter
          required
          error={reasonError}
          help="Minimum 25 characters. Recorded in the audit trail; never shown to the author."
        />
      ) : null}

      <TextArea
        containerClassName="mt-4"
        label="Decision letter to the author"
        value={letter}
        onChange={(e) => setLetter(e.target.value)}
        rows={7}
        maxLength={20000}
        counter
        required
        error={letterError}
        help="Do not paste evaluator names or confidential comments into the letter."
      />
    </Modal>
  );
};
