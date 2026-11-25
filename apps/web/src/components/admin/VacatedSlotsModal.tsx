import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminPaperMutations, useVacatedSlots } from '../../hooks/useAdmin.js';
import { Alert, Button, Modal, Spinner } from '../ui/index.js';
import { AssignEvaluatorsModal } from './AssignEvaluatorsModal.js';
import { PaperStatusBadge } from '../papers/PaperStatusBadge.js';
import { humanize } from '../../utils/format.js';

/** Opens the existing replace-slot dialog for one paper (the dialog needs that paper's mutations). */
const ReplaceSlotDialog: React.FC<{ paperId: string; slot: number; onClose: () => void }> = ({
  paperId,
  slot,
  onClose,
}) => {
  const mutations = useAdminPaperMutations(paperId);
  const queryClient = useQueryClient();
  return (
    <AssignEvaluatorsModal
      open
      paperId={paperId}
      mutations={mutations}
      mode={{ type: 'replace', slot }}
      onClose={() => {
        // the slot may now be filled: refresh this list and the user list's "replacements needed" counts
        void queryClient.invalidateQueries({ queryKey: ['admin', 'vacated-slots'] });
        void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
        onClose();
      }}
    />
  );
};

/**
 * The review slots a deactivated evaluator left empty. Each one is filled through the same replace-slot dialog the paper page
 * uses, so conflicts of interest, capacity and the audit trail work exactly as they do there.
 */
export const VacatedSlotsModal: React.FC<{
  userId: string;
  name: string;
  open: boolean;
  onClose: () => void;
}> = ({ userId, name, open, onClose }) => {
  const slots = useVacatedSlots(userId, open);
  const [replacing, setReplacing] = useState<{ paperId: string; slot: number } | null>(null);

  return (
    <>
      <Modal
        open={open && replacing === null}
        onClose={onClose}
        size="lg"
        title={`Review slots left empty by ${name}`}
        description="Their open assignments were cancelled when the account was deactivated; the records are kept. Fill each slot so the papers can move on."
        footer={<Button onClick={onClose}>Close</Button>}
      >
        {slots.isLoading ? <Spinner label="Loading slots…" /> : null}
        {slots.isError ? <Alert tone="error">The slots could not be loaded.</Alert> : null}
        {slots.data && slots.data.length === 0 ? (
          <Alert tone="success">Every slot has a replacement. Nothing is waiting.</Alert>
        ) : null}
        {slots.data && slots.data.length > 0 ? (
          <ul
            aria-label="Empty review slots"
            className="divide-y divide-slate-100 rounded-lg border border-slate-200"
          >
            {slots.data.map((s) => (
              <li
                key={s.assignmentId}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div className="min-w-0">
                  <Link
                    to={`/admin/papers/${s.paperId}`}
                    className="font-semibold text-slate-900 hover:text-indigo-700 hover:underline"
                  >
                    {s.paperTitle}
                  </Link>
                  <p className="text-[11px] text-slate-600">
                    {s.paperCode} · round {s.roundNumber} · slot {s.slotNumber} ·{' '}
                    <PaperStatusBadge status={s.paperStatus} />
                  </p>
                  {!s.canReplace ? (
                    <p className="mt-1 text-[11px] text-slate-600">
                      A replacement cannot be assigned while the paper is{' '}
                      {humanize(s.paperStatus).toLowerCase()}.
                    </p>
                  ) : null}
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!s.canReplace}
                  aria-label={`Replace reviewer: slot ${s.slotNumber} of ${s.paperCode}`}
                  onClick={() => setReplacing({ paperId: s.paperId, slot: s.slotNumber })}
                >
                  Replace reviewer
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </Modal>
      {replacing ? (
        <ReplaceSlotDialog
          paperId={replacing.paperId}
          slot={replacing.slot}
          onClose={() => setReplacing(null)}
        />
      ) : null}
    </>
  );
};
