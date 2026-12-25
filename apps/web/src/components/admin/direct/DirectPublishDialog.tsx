import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ArticleType, DirectPublishStateDTO } from '@journal/shared-types';
import { DIRECT_REASON_MAX } from '@journal/shared-types';
import { useDirectPublish } from '../../../hooks/useAdmin.js';
import { toErrorMessage } from '../../../utils/errors.js';
import { humanize } from '../../../utils/format.js';
import { Alert, Button, Modal, SelectInput, TextArea } from '../../ui/index.js';
import {
  ARTICLE_TYPES,
  cancelLabel,
  EMPTY_FORM,
  PUBLIC_NOTICE_PREVIEW,
  reasonCounter,
  toDirectPayload,
  validateDirectPublish,
  type DirectPublishForm,
} from './directPublish.js';

export interface DirectPublishTarget {
  id: string;
  paperCode: string;
  title: string;
  updatedAt: string;
  directPublish: DirectPublishStateDTO;
}

interface Props {
  paper: DirectPublishTarget;
  onClose: () => void;
}

/**
 * "Publish directly (editorial)": a form, then a second confirmation. Mounted only while open, so every opening starts
 * empty. The server checks everything again.
 */
export const DirectPublishDialog: React.FC<Props> = ({ paper, onClose }) => {
  const navigate = useNavigate();
  const [form, setForm] = useState<DirectPublishForm>(EMPTY_FORM);
  const [step, setStep] = useState<'form' | 'confirm'>('form');
  const [tried, setTried] = useState(false);
  const publish = useDirectPublish();
  const confirmRef = useRef<HTMLDivElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const moved = useRef(false);
  const state = paper.directPublish;
  const errors = validateDirectPublish(form, state);

  // the buttons that had focus are gone after a step change: move it to the new step
  useEffect(() => {
    if (step === 'confirm') confirmRef.current?.focus();
    else if (moved.current) reasonRef.current?.focus();
    moved.current = true;
  }, [step]);

  const next = () => {
    setTried(true);
    if (Object.keys(errors).length === 0) {
      publish.reset();
      setStep('confirm');
    }
  };
  const send = () =>
    publish.mutate(
      { paperId: paper.id, body: toDirectPayload(form, state, paper.updatedAt) },
      {
        onSuccess: ({ paperStatus }) =>
          navigate(
            paperStatus === 'ACCEPTED' // its publication fee comes first
              ? `/admin/papers/${paper.id}`
              : `/admin/production?highlight=${paper.id}`,
          ),
      },
    );

  return (
    <Modal
      open
      title="Publish directly (editorial)"
      description={`${paper.paperCode} · ${paper.title}`}
      onClose={onClose}
      size="lg"
      footer={
        step === 'form' ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={next}>Continue</Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              onClick={() => setStep('form')}
              disabled={publish.isPending}
            >
              Back
            </Button>
            <Button variant="danger" onClick={send} loading={publish.isPending}>
              Skip peer review and accept
            </Button>
          </>
        )
      }
    >
      {step === 'form' ? (
        <div className="space-y-4">
          <Alert tone="warning" title="Peer review will be skipped">
            No reviewer will review this paper. When it is published, every reader will see the
            label “{PUBLIC_NOTICE_PREVIEW}”. The label cannot be removed.
          </Alert>
          <TextArea
            ref={reasonRef}
            data-autofocus
            label="Reason (only editors see it)"
            required
            rows={4}
            value={form.reason}
            maxLength={DIRECT_REASON_MAX}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
            help={reasonCounter(form.reason)}
            error={tried ? errors.reason : null}
          />
          <SelectInput
            label="Article type (optional)"
            value={form.articleType}
            onChange={(e) => setForm({ ...form, articleType: e.target.value as ArticleType | '' })}
          >
            <option value="">Not set</option>
            {ARTICLE_TYPES.map((type) => (
              <option key={type} value={type}>
                {humanize(type)}
              </option>
            ))}
          </SelectInput>
          {state.needsCancelConfirmation ? (
            <div className="space-y-1">
              <label className="flex items-start gap-2 text-sm text-slate-800">
                <input
                  type="checkbox"
                  checked={form.confirmCancel}
                  onChange={(e) => setForm({ ...form, confirmCancel: e.target.checked })}
                  aria-invalid={tried && errors.confirmCancel ? true : undefined}
                  aria-describedby={
                    tried && errors.confirmCancel ? 'direct-cancel-error' : undefined
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-400 text-indigo-700 focus:ring-2 focus:ring-indigo-600"
                />
                <span>{cancelLabel(state.openAssignments)}</span>
              </label>
              {tried && errors.confirmCancel ? (
                <p
                  id="direct-cancel-error"
                  role="alert"
                  className="text-xs font-medium text-danger-700"
                >
                  {errors.confirmCancel}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div ref={confirmRef} tabIndex={-1} className="space-y-3 focus:outline-none">
          <p className="text-sm font-semibold text-slate-900">
            Please confirm. This cannot be undone.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-800">
            <li>
              The paper is accepted without peer review and moves to production. If this journal
              charges a publication fee, that must be paid or waived first.
            </li>
            <li>The published article will say “{PUBLIC_NOTICE_PREVIEW}”.</li>
            {state.openAssignments > 0 ? (
              <li>
                {state.openAssignments} open reviewer{' '}
                {state.openAssignments === 1 ? 'assignment is' : 'assignments are'} cancelled.
              </li>
            ) : null}
            <li>The author is told it was accepted by editorial decision, without your reason.</li>
          </ul>
          <p className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
            <span className="block text-xs font-semibold text-slate-600">Your reason</span>
            <span className="whitespace-pre-wrap break-words">{form.reason.trim()}</span>
          </p>
          {publish.isError ? <Alert tone="error">{toErrorMessage(publish.error)}</Alert> : null}
        </div>
      )}
    </Modal>
  );
};
