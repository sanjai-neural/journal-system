import React, { useEffect, useState } from 'react';
import type { IssueDetailDTO } from '@journal/shared-types';
import { useArchiveAction } from '../../../hooks/useArchiveAdmin.js';
import { archiveAdminApi } from '../../../services/archive-admin.api.js';
import { Alert, Button, Modal, TextArea, TextInput } from '../../ui/index.js';
import { fromLocalInput, toLocalInput, type IssueSuggestion } from './logic.js';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Edit this issue, or create the suggested one. */
  issue: IssueDetailDTO | null;
  suggestion: IssueSuggestion | null;
  onSaved?: (issue: IssueDetailDTO) => void;
  onStale?: (message: string) => void;
}

export const IssueModal: React.FC<Props> = ({
  open,
  onClose,
  issue,
  suggestion,
  onSaved,
  onStale,
}) => {
  const [form, setForm] = useState({
    number: '',
    title: '',
    description: '',
    planned: '',
    special: false,
    guestEditors: '',
    editorialNote: '',
  });
  useEffect(() => {
    if (!open) return;
    setForm({
      number: String(issue?.number ?? suggestion?.number ?? 1),
      title: issue?.title ?? '',
      description: issue?.description ?? '',
      planned: toLocalInput(issue?.plannedReleaseAt),
      special: issue?.isSpecialIssue ?? false,
      guestEditors: issue?.guestEditors ?? '',
      editorialNote: issue?.editorialNote ?? '',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, issue?.id, suggestion?.volumeId]);

  const numberLocked = Boolean(issue && issue.status !== 'DRAFT' && issue.status !== 'OPEN');
  const save = useArchiveAction(
    () => {
      const fields = {
        title: form.title.trim() || null,
        description: form.description.trim() || null,
        plannedReleaseAt: fromLocalInput(form.planned),
        isSpecialIssue: form.special,
        guestEditors: form.guestEditors.trim() || null,
        editorialNote: form.editorialNote.trim() || null,
      };
      return issue
        ? archiveAdminApi.updateIssue(issue.id, {
            expectedVersion: issue.version,
            ...fields,
            ...(numberLocked ? {} : { number: Number(form.number) }),
          })
        : archiveAdminApi.createIssue({
            volumeId: suggestion!.volumeId,
            number: Number(form.number),
            ...fields,
          });
    },
    {
      success: issue ? 'Issue saved.' : 'Issue created.',
      onDone: (saved) => {
        onClose();
        onSaved?.(saved);
      },
      onStale: (message) => {
        onClose();
        onStale?.(message);
      },
    },
  );

  const set =
    (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));
  const volumeNumber = issue?.volumeNumber ?? suggestion?.volumeNumber;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={issue ? 'Edit issue details' : `New issue in volume ${volumeNumber ?? ''}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!(Number(form.number) >= 1)}
            loading={save.isPending}
            onClick={() => save.mutate(undefined)}
          >
            {issue ? 'Save issue' : 'Create issue'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {suggestion?.hint && !issue ? (
          <div className="sm:col-span-2">
            <Alert tone="info">{suggestion.hint}</Alert>
          </div>
        ) : null}
        <TextInput
          label="Issue number"
          type="number"
          min={1}
          value={form.number}
          disabled={numberLocked}
          onChange={set('number')}
          required
        />
        <TextInput
          label="Planned release (optional)"
          type="datetime-local"
          value={form.planned}
          onChange={set('planned')}
          help="A note for the editors. It releases nothing by itself."
        />
        <TextInput
          containerClassName="sm:col-span-2"
          label="Issue title (optional)"
          value={form.title}
          maxLength={255}
          onChange={set('title')}
        />
        <TextArea
          containerClassName="sm:col-span-2"
          label="Description (optional)"
          value={form.description}
          rows={2}
          maxLength={2000}
          onChange={set('description')}
        />
        <label className="flex items-center gap-2 text-sm text-slate-800 sm:col-span-2">
          <input
            type="checkbox"
            checked={form.special}
            onChange={(e) => setForm((f) => ({ ...f, special: e.target.checked }))}
            className="h-4 w-4 rounded border-slate-400 text-indigo-700 focus:ring-2 focus:ring-indigo-600"
          />
          This is a special issue
        </label>
        {form.special ? (
          <TextInput
            containerClassName="sm:col-span-2"
            label="Guest editors (optional)"
            value={form.guestEditors}
            maxLength={1000}
            onChange={set('guestEditors')}
          />
        ) : null}
        <TextArea
          containerClassName="sm:col-span-2"
          label="Editorial note (optional, public after release)"
          value={form.editorialNote}
          rows={4}
          maxLength={10000}
          onChange={set('editorialNote')}
        />
      </div>
    </Modal>
  );
};
