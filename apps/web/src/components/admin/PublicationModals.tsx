import React, { useEffect, useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';
import type { PublicationDTO } from '@journal/shared-types';
import type { usePublicationMutations } from '../../hooks/useAdmin.js';
import { Alert, Button, Modal, TextArea, TextInput } from '../ui/index.js';

type Mutations = ReturnType<typeof usePublicationMutations>;
const DOI_REGEX = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;

interface BaseProps {
  open: boolean;
  onClose: () => void;
  mutations: Mutations;
}

interface MetaForm {
  doi: string;
  volume: string;
  issue: string;
  articleNumber: string;
  startPage: string;
  endPage: string;
}

const emptyForm: MetaForm = {
  doi: '',
  volume: '',
  issue: '',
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
            volume: String(editing.volume),
            issue: String(editing.issue),
            articleNumber: editing.articleNumber ?? '',
            startPage: editing.startPage?.toString() ?? '',
            endPage: editing.endPage?.toString() ?? '',
          }
        : emptyForm,
    );
  }, [open, editing]);

  const set = (key: keyof MetaForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  const doiError =
    form.doi && !DOI_REGEX.test(form.doi) ? 'DOI must look like 10.1000/journal.2026.1001' : null;
  const pagesError =
    form.startPage && form.endPage && Number(form.endPage) < Number(form.startPage)
      ? 'End page must not precede start page'
      : null;
  const valid = Number(form.volume) >= 1 && Number(form.issue) >= 1 && !doiError && !pagesError;
  const pending = mutations.create.isPending || mutations.update.isPending;

  const submit = () => {
    const body = {
      doi: form.doi.trim() || null,
      volume: Number(form.volume),
      issue: Number(form.issue),
      articleNumber: form.articleNumber.trim() || null,
      startPage: toNumber(form.startPage),
      endPage: toNumber(form.endPage),
    };
    if (editing) mutations.update.mutate({ id: editing.id, body }, { onSuccess: onClose });
    else if (paperId) mutations.create.mutate({ paperId, ...body }, { onSuccess: onClose });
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
        <TextInput
          label="Volume"
          type="number"
          min={1}
          value={form.volume}
          onChange={set('volume')}
          required
        />
        <TextInput
          label="Issue"
          type="number"
          min={1}
          value={form.issue}
          onChange={set('issue')}
          required
        />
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Publish to the open-access archive"
      description={publication?.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="success"
            disabled={!file || wrongType || !publication}
            loading={mutations.publish.isPending}
            onClick={() =>
              publication &&
              file &&
              mutations.publish.mutate({ id: publication.id, file }, { onSuccess: onClose })
            }
          >
            Publish article
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-slate-600">
        Upload the final camera-ready PDF. Once published, the article becomes immediately visible
        and downloadable to everyone.
      </p>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 p-8 text-center hover:border-indigo-400 hover:bg-indigo-50/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        <UploadCloud className="h-8 w-8 text-slate-400" aria-hidden="true" />
        <span className="text-sm font-semibold text-slate-700">
          {file ? file.name : 'Choose the camera-ready PDF'}
        </span>
        <span className="text-[11px] text-slate-500">PDF only · up to 25 MB</span>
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
        <p role="alert" className="mt-2 text-xs font-medium text-rose-600">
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
