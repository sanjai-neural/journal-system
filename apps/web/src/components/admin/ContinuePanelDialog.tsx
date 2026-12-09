import React, { useState } from 'react';
import { UserPlus } from 'lucide-react';
import type { ContinuityRoundResultDTO } from '@journal/shared-types';
import { useReviewPanel, type useAdminPaperMutations } from '../../hooks/useAdmin.js';
import { Alert, Button, Modal, Spinner, TextInput } from '../ui/index.js';
import { toErrorMessage } from '../../utils/errors.js';

type Mutations = ReturnType<typeof useAdminPaperMutations>;

interface Props {
  open: boolean;
  onClose: () => void;
  paperId: string;
  mutations: Mutations;
  /** Closes this dialog and opens the ordinary replace-evaluator flow for one vacant slot. */
  onReplaceSlot: (slot: number) => void;
  defaultDeadlineDays?: number;
}

/**
 * Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §9.2): re-invites the paper's existing
 * review panel for the next round instead of letting the admin pick evaluators freely. Shown only
 * when the backend reports `CONTINUE_WITH_PANEL` — a paper with a panel never shows the free picker.
 */
export const ContinuePanelDialog: React.FC<Props> = ({
  open,
  onClose,
  paperId,
  mutations,
  onReplaceSlot,
  defaultDeadlineDays = 21,
}) => {
  const panel = useReviewPanel(paperId, open);
  const [days, setDays] = useState(String(defaultDeadlineDays));
  const [result, setResult] = useState<ContinuityRoundResultDTO | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const close = () => {
    setResult(null);
    setErrorMessage(null);
    onClose();
  };

  const deadlineValid = days.trim() === '' || (Number(days) >= 3 && Number(days) <= 120);

  const confirm = () => {
    setErrorMessage(null);
    mutations.continueWithPanel.mutate(
      { reviewDeadlineDays: days.trim() ? Number(days) : undefined },
      {
        onSuccess: (data) => {
          if (data.vacantSlots.length > 0) {
            setResult(data);
          } else {
            close();
          }
        },
        onError: (error) =>
          setErrorMessage(toErrorMessage(error, 'The panel could not be re-invited.')),
      },
    );
  };

  const members = [...(panel.data?.members ?? [])].sort((a, b) => a.slotNumber - b.slotNumber);

  return (
    <Modal
      open={open}
      onClose={close}
      size="md"
      title="Continue with the same panel"
      description="Re-invites the two evaluators who reviewed the previous version, instead of choosing evaluators freely."
      footer={
        result ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              icon={<UserPlus className="h-4 w-4" />}
              disabled={!deadlineValid || panel.isLoading || members.length === 0}
              loading={mutations.continueWithPanel.isPending}
              onClick={confirm}
            >
              Re-invite the panel
            </Button>
          </>
        )
      }
    >
      {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}

      {result ? (
        <div className="space-y-3">
          <Alert tone="warning" title="Some slots could not be re-invited">
            {result.message}
          </Alert>
          <ul className="space-y-2">
            {result.vacantSlots.map((v) => (
              <li
                key={v.slotNumber}
                className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
              >
                <span>
                  Slot {v.slotNumber} is vacant — {v.reason}
                </span>
                <Button
                  size="sm"
                  icon={<UserPlus className="h-3.5 w-3.5" />}
                  onClick={() => {
                    const slot = v.slotNumber;
                    setResult(null);
                    onReplaceSlot(slot);
                  }}
                >
                  Replace Slot {v.slotNumber}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : panel.isLoading ? (
        <Spinner label="Loading the current panel…" />
      ) : members.length === 0 ? (
        <Alert tone="error">This paper has no review panel to continue with.</Alert>
      ) : (
        <div className="space-y-4">
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {members.map((m) => (
              <li key={m.slotNumber} className="flex items-center justify-between px-3 py-2">
                <span className="text-sm">
                  <span className="mr-2 font-mono text-xs font-bold text-slate-500">
                    Slot {m.slotNumber}
                  </span>
                  {m.evaluatorName}
                </span>
              </li>
            ))}
          </ul>
          <TextInput
            containerClassName="max-w-xs"
            label="Review deadline (days)"
            type="number"
            min={3}
            max={120}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            help="Leave blank for the default window."
            error={!deadlineValid ? 'Must be between 3 and 120 days.' : null}
          />
        </div>
      )}
    </Modal>
  );
};
