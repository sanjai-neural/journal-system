import React, { useEffect, useState } from 'react';
import type { EditorialDecisionType } from '@journal/shared-types';
import type { useAdminPaperMutations } from '../../hooks/useAdmin.js';
import { Alert, Button, Modal, TextArea, TextInput } from '../ui/index.js';
import { DECISION_LABEL } from '../../utils/labels.js';
import { toErrorCode, toErrorMessage } from '../../utils/errors.js';

export interface ReviewRoundCap {
  reached: boolean;
  realRoundCount: number;
  max: number;
}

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
    /** Design §10.4: at the 3-real-round cap, only an ACCEPT/REJECT decision is possible. */
    reviewRoundCap?: ReviewRoundCap;
  }
> = ({ open, onClose, mutations, mode, currentType, reviewRoundCap }) => {
  const capped = Boolean(reviewRoundCap?.reached);
  const choices = capped
    ? DECISIONS.filter((d) => d.value === 'ACCEPT' || d.value === 'REJECT')
    : DECISIONS;
  const [type, setType] = useState<EditorialDecisionType>('ACCEPT');
  const [letter, setLetter] = useState('');
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('');
  useResetOnOpen(open, () => {
    setType(choices.find((d) => d.value !== currentType)?.value ?? 'ACCEPT');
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
      {capped ? (
        <Alert tone="warning" title="Review round cap reached">
          This paper has already had {reviewRoundCap?.realRoundCount} real review rounds (the
          maximum is {reviewRoundCap?.max}). Only Accept or Reject is possible now — no further
          revision round, including via continuity.
        </Alert>
      ) : null}
      <fieldset className="mt-4 grid gap-2 sm:grid-cols-2">
        <legend className="mb-2 text-xs font-semibold text-slate-700">Decision</legend>
        {choices.map((d) => {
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

// -------------------------------------------------------------------------------------------
/** Admin end/decline at any stage (docs/EVALUATOR_CONTINUITY_DESIGN.md §5): rejects the paper outright,
 * cancelling any open assignments and the current round. Step-up is handled transparently by the API
 * client, same as every other sensitive action. */
export const EndReviewModal: React.FC<
  BaseProps & { mutations: Mutations; expectedUpdatedAt: string }
> = ({ open, onClose, mutations, expectedUpdatedAt }) => {
  const [reason, setReason] = useState('');
  const [confirmCancelOpenReviews, setConfirmCancelOpenReviews] = useState(false);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  useResetOnOpen(open, () => {
    setReason('');
    setConfirmCancelOpenReviews(false);
    setNeedsConfirm(false);
    setErrorMessage(null);
  });

  const length = reason.trim().length;
  const tooShort = length < 25;
  const canSubmit = !tooShort && (!needsConfirm || confirmCancelOpenReviews);

  const submit = () => {
    setErrorMessage(null);
    mutations.endReview.mutate(
      {
        reason: reason.trim(),
        expectedUpdatedAt,
        ...(needsConfirm ? { confirmCancelOpenReviews } : {}),
      },
      {
        onSuccess: onClose,
        onError: (error) => {
          const code = toErrorCode(error);
          if (code === 'OPEN_REVIEWS_NOT_CONFIRMED') {
            setNeedsConfirm(true);
            setErrorMessage(
              'Peer review of this paper is under way. Confirm that open assignments are cancelled, then try again.',
            );
            return;
          }
          if (code === 'STALE_VERSION') {
            setErrorMessage('This paper changed since you opened it. Close this and reload.');
            return;
          }
          if (code === 'REVIEW_ROUND_CAP_REACHED') {
            setErrorMessage(toErrorMessage(error, 'The review-round cap has been reached.'));
            return;
          }
          setErrorMessage(toErrorMessage(error, 'The review could not be ended.'));
        },
      },
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title="End review"
      description="Rejects the paper outright and closes any open review round. This cannot be undone."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={!canSubmit}
            loading={mutations.endReview.isPending}
            onClick={submit}
          >
            End review
          </Button>
        </>
      }
    >
      {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}
      <TextArea
        containerClassName={errorMessage ? 'mt-4' : undefined}
        label="Reason (recorded in the audit trail)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={4}
        minLength={25}
        maxLength={2000}
        counter
        required
        error={reason.length > 0 && tooShort ? 'At least 25 characters are required.' : null}
      />
      {needsConfirm ? (
        <label className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <input
            type="checkbox"
            checked={confirmCancelOpenReviews}
            onChange={(e) => setConfirmCancelOpenReviews(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            I understand this cancels every open evaluator assignment for this paper, and that
            cancellation cannot be undone.
          </span>
        </label>
      ) : null}
    </Modal>
  );
};
