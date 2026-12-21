import React, { useMemo, useState } from 'react';
import { AlertTriangle, Loader2, MoreHorizontal, Plus } from 'lucide-react';
import type {
  AdminPaperListItemDTO,
  EvaluatorCandidateDTO,
  EvaluatorSlotDTO,
  SlotAssignmentDTO,
} from '@journal/shared-types';
import { useAssignSlot, useCandidates } from '../../hooks/useAdmin.js';
import { toErrorMessage } from '../../utils/errors.js';
import { formatTableDate } from '../../utils/format.js';
import { Button, Popover, SearchList, useToast } from '../ui/index.js';
import { buildEvaluatorOptions } from './evaluatorOptions.js';
import { EvaluatorAvatar, EvaluatorProfileCard, SLOT_STATUS } from './EvaluatorProfileCard.js';
import { EvaluatorStatusDot, describeStatus, type DotStatus } from './EvaluatorStatusDot.js';
import { SlotChangeDialog, type SlotChangeDecision } from './SlotChangeDialog.js';

interface Props {
  paper: AdminPaperListItemDTO;
  slot: EvaluatorSlotDTO;
  other: EvaluatorSlotDTO;
}

type PopoverState = { kind: 'profile' | 'menu' | 'picker'; anchor: HTMLElement } | null;
/**
 * A pending confirmation. `from` is a snapshot of the slot as the editor saw it when asked: it words the dialog and is
 * what the request declares as expected, so a change made meanwhile by someone else is refused as stale.
 */
type Dialog =
  | { kind: 'change'; candidate: EvaluatorCandidateDTO; from: SlotAssignmentDTO | null }
  | { kind: 'remove'; from: SlotAssignmentDTO }
  | null;

const STARTED_WORDS: Record<string, string> = {
  ACCEPTED: 'accepted',
  IN_PROGRESS: 'started reviewing',
};

/** number | initials | name (truncates) | status dot (+ word if not accepted) | "⋯" menu */
const SLOT_GRID =
  'grid h-7 min-w-0 grid-cols-[8px_20px_minmax(0,1fr)_68px_24px] items-center gap-x-1';

const FOCUS =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-1';

/**
 * "Someone was removed here": a small warning icon in the menu column, with the sentence in a tooltip
 * shown on hover and on keyboard focus (and read out as the icon's name).
 */
const VacatedWarning: React.FC<{ text: string }> = ({ text }) => (
  <span
    tabIndex={0}
    role="img"
    aria-label={text}
    className={`group relative flex h-6 w-6 items-center justify-center rounded text-amber-700 ${FOCUS}`}
  >
    <AlertTriangle aria-hidden="true" className="h-4 w-4" />
    <span
      role="tooltip"
      aria-hidden="true"
      className="pointer-events-none invisible absolute bottom-full right-0 z-20 mb-1 w-max max-w-[16rem] rounded-md bg-slate-900 px-2 py-1 text-left text-xs font-normal normal-case leading-4 text-white shadow-lg group-hover:visible group-focus-visible:visible"
    >
      {text}
    </span>
  </span>
);

/** The history of an empty slot in one sentence. Someone an editor removed can be invited again; a decliner cannot. */
const describeVacated = (
  vacated: NonNullable<EvaluatorSlotDTO['vacated']>,
  open: boolean,
): string => {
  const removed = vacated.status === 'CANCELLED';
  const fact = removed
    ? `${vacated.evaluatorName} was removed from this slot.`
    : `${vacated.evaluatorName} declined on ${formatTableDate(vacated.at)}.`;
  if (!open) return fact;
  return `${fact} ${removed ? 'You can assign them again.' : 'Choose someone else.'}`;
};

/**
 * One evaluator slot as a single line in the submissions table: number, initials, name, status and a "⋯" menu; or
 * "+ Assign evaluator" when empty. Details live in popovers. Every change goes through
 * PUT …/assignments/slots/:n (conflict checks, audit and invitation are the backend's), is shown at once and is rolled
 * back with an error message if the server refuses.
 */
export const SlotRow: React.FC<Props> = ({ paper, slot, other }) => {
  const n = slot.slotNumber;
  const assignment = slot.assignment;
  const toast = useToast();
  const mutation = useAssignSlot();
  const [popover, setPopover] = useState<PopoverState>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [wantList, setWantList] = useState(false);
  const candidates = useCandidates(paper.id, wantList);

  const access = paper.assignmentAccess;
  const locked = assignment?.status === 'SUBMITTED';
  const open = access === 'OPEN' || access === 'CHANGE_ONLY';
  const editable = open && !locked;
  const pending = assignment?.assignmentId === 'pending';
  const saving = mutation.isPending;
  const currentName = assignment?.evaluator.name ?? '';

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
    expected: SlotAssignmentDTO | null,
    decision: SlotChangeDecision = {},
    extra: { overrideCapacity?: boolean } = {},
  ) => {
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
          submittedAt: null,
          // the server sets the real due date; none is shown while the change is being saved
          deadlineAt: '',
          isOverdue: false,
        }
      : null;
    mutation.mutate(
      {
        paperId: paper.id,
        slot: n,
        optimistic,
        body: {
          evaluatorId: candidate?.userId ?? null,
          expectedAssignmentId: expected?.assignmentId ?? null,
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
        onError: (error) => {
          setDialog(null);
          toast.error(
            toErrorMessage(error, 'The change could not be saved. The list was restored.'),
          );
        },
      },
    );
  };

  const openPicker = (anchor: HTMLElement) => {
    setWantList(true);
    setPopover({ kind: 'picker', anchor });
  };

  /** Closes any popover and returns focus to its trigger, so a following dialog can hand focus back there. */
  const leavePopover = () => {
    popover?.anchor.focus();
    setPopover(null);
  };

  const onPick = (evaluatorId: string) => {
    const candidate = (candidates.data ?? []).find((c) => c.userId === evaluatorId);
    leavePopover();
    if (!candidate) return;
    // Assigning into an empty slot is immediate; replacing anyone, or needing an override, is confirmed first.
    if (assignment || candidate.canOverride || candidate.warnings.includes('AT_CAPACITY')) {
      setDialog({ kind: 'change', candidate, from: assignment });
      return;
    }
    run(candidate, assignment);
  };

  const requestRemove = () => {
    leavePopover();
    if (assignment) setDialog({ kind: 'remove', from: assignment });
  };
  const requestChange = () => {
    const anchor = popover?.anchor;
    if (anchor) openPicker(anchor);
  };

  const dialogCandidate = dialog?.kind === 'change' ? dialog.candidate : null;
  const from = dialog?.from ?? null;
  const fromName = from?.evaluator.name ?? '';
  const fromCommitted = from !== null && from.status !== 'INVITED';
  const startedWord = from ? (STARTED_WORDS[from.status] ?? '') : '';
  const status = assignment ? SLOT_STATUS[assignment.status] : null;
  const vacatedText = slot.vacated ? describeVacated(slot.vacated, open) : '';
  const declined = slot.vacated?.status === 'DECLINED' ? slot.vacated : null;
  // What is shown after an empty slot: a red "Declined" dot in the status column, or the warning for a removal.
  const history = declined ? (
    <>
      <EvaluatorStatusDot status="DECLINED" person={declined.evaluatorName} tooltip={vacatedText} />
      <span aria-hidden="true" />
    </>
  ) : slot.vacated ? (
    <VacatedWarning text={vacatedText} />
  ) : (
    <span aria-hidden="true" />
  );

  return (
    <div className={SLOT_GRID} data-slot={n}>
      <span aria-hidden="true" data-slot-number className="text-left text-xs text-slate-600">
        {n}
      </span>

      {assignment ? (
        <>
          {/* outside the button: its visible text must be part of its accessible name (WCAG 2.5.3) */}
          <EvaluatorAvatar name={currentName} size="sm" />
          <button
            type="button"
            title={currentName}
            aria-label={`Evaluator ${n}, ${currentName}, ${pending ? 'Sending invitation' : status?.label}`}
            aria-haspopup="dialog"
            aria-expanded={popover?.kind === 'profile'}
            disabled={pending}
            onClick={(e) => setPopover({ kind: 'profile', anchor: e.currentTarget })}
            className={`flex h-7 min-w-0 items-center rounded text-left hover:bg-slate-100 ${FOCUS}`}
          >
            <span className="truncate text-sm font-normal text-slate-900">{currentName}</span>
          </button>
          {pending ? (
            <span role="status" className="flex justify-center text-slate-700">
              <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
              <span className="sr-only">Sending invitation…</span>
            </span>
          ) : (
            <EvaluatorStatusDot
              status={assignment.status as DotStatus}
              person={currentName}
              tooltip={describeStatus(assignment.status as DotStatus, assignment)}
            />
          )}
          {editable ? (
            <button
              type="button"
              aria-label={`Evaluator ${n} actions`}
              aria-haspopup="menu"
              aria-expanded={popover?.kind === 'menu'}
              disabled={saving || pending}
              onClick={(e) =>
                setPopover(
                  popover?.kind === 'menu' ? null : { kind: 'menu', anchor: e.currentTarget },
                )
              }
              className={`flex h-7 w-6 items-center justify-center rounded text-slate-700 hover:bg-slate-100 disabled:opacity-50 ${FOCUS}`}
            >
              <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
            </button>
          ) : (
            <span aria-hidden="true" />
          )}
        </>
      ) : editable ? (
        <>
          {saving ? (
            <span
              role="status"
              className="col-span-4 flex items-center gap-1.5 text-sm text-slate-700"
            >
              <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
              Saving…
            </span>
          ) : (
            <>
              <button
                type="button"
                aria-label={`Assign evaluator ${n}`}
                aria-haspopup="dialog"
                aria-expanded={popover?.kind === 'picker'}
                onClick={(e) => openPicker(e.currentTarget)}
                className={`${declined ? 'col-span-2' : 'col-span-3'} flex h-7 min-w-0 max-w-full items-center gap-1 justify-self-start rounded pr-1 text-sm font-normal text-indigo-700 hover:bg-indigo-50 hover:text-indigo-900 ${FOCUS}`}
              >
                <Plus aria-hidden="true" className="h-4 w-4 flex-shrink-0" />
                <span className="truncate">Assign evaluator</span>
              </button>
              {history}
            </>
          )}
        </>
      ) : (
        <>
          <span
            className={`${declined ? 'col-span-2' : 'col-span-3'} truncate text-sm text-slate-600`}
          >
            Not assigned
          </span>
          {history}
        </>
      )}

      {/* ------------------------------------------------------------------ popovers */}
      <Popover
        anchor={popover?.anchor ?? null}
        open={popover?.kind === 'menu'}
        onClose={() => setPopover(null)}
        role="menu"
        label={`Evaluator ${n} actions`}
        width={208}
      >
        <div className="py-1">
          <button
            type="button"
            role="menuitem"
            onClick={requestChange}
            className="block w-full px-3 py-2 text-left text-sm text-slate-900 hover:bg-slate-100 focus:bg-indigo-50 focus:outline-none"
          >
            Change evaluator
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={requestRemove}
            className="block w-full px-3 py-2 text-left text-sm font-medium text-danger-800 hover:bg-danger-50 focus:bg-danger-50 focus:outline-none"
          >
            Remove evaluator
          </button>
        </div>
      </Popover>

      <Popover
        anchor={popover?.anchor ?? null}
        open={popover?.kind === 'profile' && assignment !== null}
        onClose={() => setPopover(null)}
        label={`Evaluator ${n} profile`}
        width={352}
      >
        {assignment ? (
          <div className="space-y-2 p-3">
            <EvaluatorProfileCard person={assignment.evaluator} status={assignment.status} />
            {locked ? (
              <p className="text-xs text-slate-700">
                Review submitted. This evaluator can no longer be changed.
              </p>
            ) : null}
            {editable ? (
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={requestChange} data-autofocus>
                  Change
                </Button>
                <Button size="sm" variant="danger" onClick={requestRemove}>
                  Remove
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </Popover>

      <Popover
        anchor={popover?.anchor ?? null}
        open={popover?.kind === 'picker'}
        onClose={() => setPopover(null)}
        label={assignment ? `Change evaluator ${n}` : `Assign evaluator ${n}`}
        width={340}
      >
        <p className="px-3 pt-2 text-xs font-semibold text-slate-700">
          {assignment ? 'Change' : 'Assign'} evaluator {n} · {paper.paperCode}
        </p>
        <SearchList
          label={`Search evaluators for evaluator ${n} of ${paper.paperCode}`}
          placeholder="Search by name, e-mail or discipline"
          options={options}
          onSelect={onPick}
          loading={candidates.isLoading}
          error={candidates.isError ? 'Evaluators could not be loaded.' : null}
          onRetry={() => void candidates.refetch()}
          emptyText="No evaluator matches."
        />
      </Popover>

      {/* ------------------------------------------------------------------ confirmation */}
      <SlotChangeDialog
        key={`${dialog?.kind ?? 'none'}-${dialogCandidate?.userId ?? ''}`}
        open={dialog !== null}
        title={
          dialog?.kind === 'remove'
            ? `Remove Evaluator ${n}`
            : from
              ? `Change Evaluator ${n}`
              : `Assign Evaluator ${n}`
        }
        summary={
          dialog?.kind === 'remove' ? (
            <p>
              <strong>{fromName}</strong>
              {startedWord
                ? ` has already ${startedWord} this review.`
                : ' has a pending invitation.'}{' '}
              Removing them cancels the assignment and leaves Slot {n} empty. Their record is kept.
            </p>
          ) : (
            <p>
              {from ? (
                <>
                  <strong>{fromName}</strong>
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
        requireReason={fromCommitted}
        reasonLabel={
          dialog?.kind === 'remove' ? 'Reason for removing the evaluator' : 'Reason for the change'
        }
        requireAffiliationReason={Boolean(dialogCandidate?.canOverride)}
        capacityNotice={Boolean(dialogCandidate?.warnings.includes('AT_CAPACITY'))}
        confirmLabel={
          dialog?.kind === 'remove'
            ? 'Remove evaluator'
            : from
              ? 'Change evaluator'
              : 'Send invitation'
        }
        tone={dialog?.kind === 'remove' ? 'danger' : 'primary'}
        loading={saving}
        onCancel={() => setDialog(null)}
        onConfirm={(decision) =>
          run(dialogCandidate, from, decision, {
            overrideCapacity: Boolean(dialogCandidate?.warnings.includes('AT_CAPACITY')),
          })
        }
      />
    </div>
  );
};
