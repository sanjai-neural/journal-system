import React, { useEffect, useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';
import type { PublicationDTO } from '@journal/shared-types';
import type { usePublicationMutations } from '../../hooks/useAdmin.js';
import { useIssues } from '../../hooks/useArchiveAdmin.js';
import { Alert, Button, Modal, SelectInput, TextArea, TextInput } from '../ui/index.js';

type Mutations = ReturnType<typeof usePublicationMutations>;
const DOI_REGEX = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;

interface BaseProps {
  open: boolean;
  onClose: () => void;
  mutations: Mutations;
}

interface MetaForm {
  doi: string;
  /** "" = not in an issue. */
  issueId: string;
  articleNumber: string;
  startPage: string;
  endPage: string;
}

const emptyForm: MetaForm = {
  doi: '',
  issueId: '',
  articleNumber: '',
  startPage: '',
  endPage: '',
};

const toNumber = (value: string): number | null => (value.trim() === '' ? null : Number(value));

/** Metadata form shared by "move to production" (create) and "edit metadata" (update). */
export const ProductionModal: React.FC<
  BaseProps & { paperId?: string; title?: string; editing?: PublicationDTO | null }
> = ({ open, onClose, mutations, paperId, title, editing }) => {
  const [form, setForm] = useState<MetaForm>(emptyForm);
  useEffect(() => {
    if (!open) return;
    setForm(
      editing
        ? {
            doi: editing.doi ?? '',
            issueId: editing.issueId ?? '',
            articleNumber: editing.articleNumber ?? '',
            startPage: editing.startPage?.toString() ?? '',
            endPage: editing.endPage?.toString() ?? '',
          }
        : emptyForm,
    );
  }, [open, editing]);

  const set = (key: keyof MetaForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  // volumes and issues are records now: they are chosen, never typed
  const issues = useIssues({}, open);
  const choosable = (issues.data ?? []).filter((i) => i.status === 'DRAFT' || i.status === 'OPEN');
  const fixedPlace =
    editing?.issueId && issues.data && !choosable.some((i) => i.id === editing.issueId)
      ? `Volume ${editing.volume}, Issue ${editing.issue} (${editing.issueStatus?.toLowerCase()}): the article cannot be moved from here.`
      : null;
  const doiError =
    form.doi && !DOI_REGEX.test(form.doi) ? 'DOI must look like 10.1000/journal.2026.1001' : null;
  const pagesError =
    form.startPage && form.endPage && Number(form.endPage) < Number(form.startPage)
      ? 'End page must not precede start page'
      : null;
  const valid = !doiError && !pagesError;
  const pending = mutations.create.isPending || mutations.update.isPending;

  const submit = () => {
    const body = {
      doi: form.doi.trim() || null,
      articleNumber: form.articleNumber.trim() || null,
      startPage: toNumber(form.startPage),
      endPage: toNumber(form.endPage),
    };
    const issueId = form.issueId || null;
    if (editing) {
      mutations.update.mutate(
        {
          id: editing.id,
          body: {
            ...body,
            // sent only when changed; the timestamp refuses a save over someone else's change
            ...(!fixedPlace && issueId !== editing.issueId ? { issueId } : {}),
            expectedUpdatedAt: editing.updatedAt,
          },
        },
        { onSuccess: onClose },
      );
    } else if (paperId) {
      mutations.create.mutate({ paperId, issueId, ...body }, { onSuccess: onClose });
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={editing ? 'Edit publication metadata' : 'Move to production'}
      description={title ?? editing?.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!valid} loading={pending} onClick={submit}>
            {editing ? 'Save changes' : 'Move to production'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextInput
          containerClassName="sm:col-span-2"
          label="DOI (optional)"
          value={form.doi}
          onChange={set('doi')}
          placeholder="10.1000/journal.2026.1001"
          error={doiError}
          help="Must be unique. May be added later for pre-DOI workflows."
        />
        <div className="sm:col-span-2">
          {fixedPlace ? (
            <Alert tone="info" title="Issue">
              {fixedPlace}
            </Alert>
          ) : (
            <SelectInput
              label="Issue"
              value={form.issueId}
              onChange={(e) => setForm((f) => ({ ...f, issueId: e.target.value }))}
              help={
                form.issueId
                  ? 'The article is published when this issue is released.'
                  : 'Choose a draft or open issue, or leave it: you can assign it later or publish it Online First.'
              }
            >
              <option value="">Not in an issue yet</option>
              {choosable.map((i) => (
                <option key={i.id} value={i.id}>
                  Volume {i.volumeNumber}, Issue {i.number}
                  {i.title ? ` · ${i.title}` : ''}
                </option>
              ))}
            </SelectInput>
          )}
          {issues.isError ? (
            <p role="alert" className="mt-1 text-xs font-medium text-danger-700">
              Issues could not be loaded.
            </p>
          ) : null}
        </div>
        <TextInput
          label="Article number"
          value={form.articleNumber}
          onChange={set('articleNumber')}
          placeholder="A42"
        />
        <div className="grid grid-cols-2 gap-3">
          <TextInput
            label="Start page"
            type="number"
            min={1}
            value={form.startPage}
            onChange={set('startPage')}
          />
          <TextInput
            label="End page"
            type="number"
            min={1}
            value={form.endPage}
            onChange={set('endPage')}
            error={pagesError}
          />
        </div>
      </div>
      {!editing ? (
        <Alert tone="info">
          Only papers with an official ACCEPTED status can enter production. The article is not
          public until you publish the camera-ready PDF.
        </Alert>
      ) : null}
    </Modal>
  );
};

export const PublishModal: React.FC<BaseProps & { publication: PublicationDTO | null }> = ({
  open,
  onClose,
  mutations,
  publication,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) setFile(null);
  }, [open]);
  const wrongType = file !== null && !/\.pdf$/i.test(file.name);
  // an article waiting in an unreleased issue can only go out early, deliberately, as Online First
  const waiting = Boolean(publication?.issueId) && publication?.issueStatus !== 'RELEASED';
  const early = waiting && publication?.issueStatus !== 'CLOSED';
  const locked = publication?.issueStatus === 'SCHEDULED';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={early ? 'Publish as Online First' : 'Publish to the open-access archive'}
      description={publication?.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="success"
            disabled={!file || wrongType || !publication || locked}
            loading={mutations.publish.isPending || mutations.publishOnlineFirst.isPending}
            onClick={() => {
              if (!publication || !file) return;
              const target = early ? mutations.publishOnlineFirst : mutations.publish;
              target.mutate({ id: publication.id, file }, { onSuccess: onClose });
            }}
          >
            {early ? 'Publish Online First' : 'Publish article'}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-slate-600">
        Upload the final camera-ready PDF. Once published, the article becomes immediately visible
        and downloadable to everyone.
        {publication && !publication.issueId
          ? ' It is not in an issue, so it appears as Online First.'
          : ''}
      </p>
      {waiting ? (
        <div className="mb-3">
          <Alert tone="warning">
            This article is waiting in Volume {publication?.volume}, Issue {publication?.issue}, and
            is published when that issue is released.
            {locked
              ? ' The issue is scheduled and locked: unschedule it to publish the article earlier.'
              : ' Publishing now puts it online early, as Online First.'}
          </Alert>
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 p-8 text-center hover:border-indigo-400 hover:bg-indigo-50/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        <UploadCloud className="h-8 w-8 text-slate-500" aria-hidden="true" />
        <span className="text-sm font-semibold text-slate-700">
          {file ? file.name : 'Choose the camera-ready PDF'}
        </span>
        <span className="text-xs text-slate-500">PDF only · up to 25 MB</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        aria-label="Camera-ready PDF"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />
      {wrongType ? (
        <p role="alert" className="mt-2 text-xs font-medium text-danger-600">
          The camera-ready file must be a PDF.
        </p>
      ) : null}
    </Modal>
  );
};

export const RetractModal: React.FC<BaseProps & { publication: PublicationDTO | null }> = ({
  open,
  onClose,
  mutations,
  publication,
}) => {
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (open) setReason('');
  }, [open]);
  const short = reason.trim().length < 25;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Retract published article"
      description={publication?.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={short || !publication}
            loading={mutations.unpublish.isPending}
            onClick={() =>
              publication &&
              mutations.unpublish.mutate(
                { id: publication.id, reason: reason.trim() },
                { onSuccess: onClose },
              )
            }
          >
            Retract article
          </Button>
        </>
      }
    >
      <Alert tone="warning">
        The article stays in the archive with a public retraction notice and its citation record;
        the full text is withdrawn. This is recorded in the audit trail.
      </Alert>
      <TextArea
        containerClassName="mt-4"
        label="Justification (shown publicly)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={4}
        maxLength={5000}
        counter
        required
        error={reason.length > 0 && short ? 'At least 25 characters are required.' : null}
      />
    </Modal>
  );
};
