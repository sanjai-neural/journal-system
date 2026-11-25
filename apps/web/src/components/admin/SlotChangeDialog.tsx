import React, { useState } from 'react';
import { Button, Modal, TextArea } from '../ui/index.js';

export const MIN_REASON = 20;

export interface SlotChangeDecision {
  reason?: string;
  affiliationReason?: string;
}

interface Props {
  open: boolean;
  title: string;
  /** What is about to happen, in words. */
  summary: React.ReactNode;
  /** A written reason is required (the evaluator already accepted or started). */
  requireReason: boolean;
  reasonLabel?: string;
  /** The incoming evaluator shares an author's affiliation: a separate written reason is required. */
  requireAffiliationReason: boolean;
  /** The incoming evaluator is at their review capacity: assigning needs this explicit confirmation. */
  capacityNotice: boolean;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  loading?: boolean;
  onConfirm: (decision: SlotChangeDecision) => void;
  onCancel: () => void;
}

/**
 * One confirmation for every risky slot action: changing or removing an evaluator who already accepted or started
 * (reason of 20+ characters), overriding the same-affiliation block (reason of 20+ characters), assigning above
 * capacity, or withdrawing a pending invitation. Confirm stays disabled until every required reason is long enough.
 */
export const SlotChangeDialog: React.FC<Props> = ({
  open,
  title,
  summary,
  requireReason,
  reasonLabel = 'Reason for the change',
  requireAffiliationReason,
  capacityNotice,
  confirmLabel,
  tone = 'primary',
  loading = false,
  onConfirm,
  onCancel,
}) => {
  const [reason, setReason] = useState('');
  const [affiliationReason, setAffiliationReason] = useState('');
  const reasonLength = reason.trim().length;
  const affiliationLength = affiliationReason.trim().length;
  const reasonOk = !requireReason || reasonLength >= MIN_REASON;
  const affiliationOk = !requireAffiliationReason || affiliationLength >= MIN_REASON;

  return (
    <Modal
      open={open}
      onClose={onCancel}
      size="md"
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={loading}
            disabled={!reasonOk || !affiliationOk}
            onClick={() =>
              onConfirm({
                reason: reason.trim() || undefined,
                affiliationReason: requireAffiliationReason ? affiliationReason.trim() : undefined,
              })
            }
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm text-slate-700">
        <div>{summary}</div>
        {capacityNotice ? (
          <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900">
            This evaluator is at their configured review capacity. Continuing assigns them anyway,
            and this is recorded in the audit trail.
          </p>
        ) : null}
        {requireAffiliationReason ? (
          <TextArea
            label="Reason for overriding the same-affiliation block (required)"
            value={affiliationReason}
            onChange={(e) => setAffiliationReason(e.target.value)}
            rows={3}
            required
            help={`This evaluator has the same affiliation as an author. At least ${MIN_REASON} characters; recorded in the audit trail (${affiliationLength}/${MIN_REASON}).`}
          />
        ) : null}
        {requireReason ? (
          <TextArea
            label={`${reasonLabel} (required)`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            required
            help={`This evaluator has already accepted or started. At least ${MIN_REASON} characters; the earlier record is kept (${reasonLength}/${MIN_REASON}).`}
          />
        ) : null}
      </div>
    </Modal>
  );
};
