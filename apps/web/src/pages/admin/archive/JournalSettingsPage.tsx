import React, { useEffect, useRef, useState } from 'react';
import type {
  JournalDetailsFields,
  JournalSettingsDTO,
  PublicationFrequency,
} from '@journal/shared-types';
import { useArchiveAction, useJournalSettings } from '../../../hooks/useArchiveAdmin.js';
import { useJournals } from '../../../hooks/useJournalsAdmin.js';
import { archiveAdminApi } from '../../../services/archive-admin.api.js';
import { toFieldErrors } from '../../../utils/errors.js';
import {
  Alert,
  Button,
  Card,
  PageHeader,
  SelectInput,
  Skeleton,
  TextInput,
} from '../../../components/ui/index.js';
import { formatDateTime, humanize } from '../../../utils/format.js';

const FREQUENCIES: PublicationFrequency[] = [
  'MONTHLY',
  'BIMONTHLY',
  'QUARTERLY',
  'SEMIANNUAL',
  'ANNUAL',
  'CONTINUOUS',
];

type Form = Record<keyof JournalDetailsFields, string>;

/** The words on the form, so that the error summary names fields as the editor sees them. */
const LABEL: Record<keyof Form, string> = {
  journalName: 'Journal name',
  shortName: 'Short name',
  printIssn: 'Print ISSN',
  onlineIssn: 'Online ISSN',
  publisher: 'Publisher',
  doiPrefix: 'DOI prefix',
  publicationFrequency: 'Publication frequency',
  issuesPerVolumeHint: 'Usual issues per volume',
  licenseName: 'Licence name',
  licenseUrl: 'Licence web address',
  contactEmail: 'Contact e-mail',
};

const toForm = (s: JournalSettingsDTO): Form => ({
  journalName: s.journalName,
  shortName: s.shortName ?? '',
  printIssn: s.printIssn ?? '',
  onlineIssn: s.onlineIssn ?? '',
  publisher: s.publisher ?? '',
  doiPrefix: s.doiPrefix ?? '',
  publicationFrequency: s.publicationFrequency ?? '',
  issuesPerVolumeHint: s.issuesPerVolumeHint?.toString() ?? '',
  licenseName: s.licenseName ?? '',
  licenseUrl: s.licenseUrl ?? '',
  contactEmail: s.contactEmail ?? '',
});

const fromForm = (f: Form): JournalDetailsFields => {
  const text = (value: string) => value.trim() || null;
  return {
    journalName: f.journalName.trim(),
    shortName: f.shortName.trim(),
    printIssn: text(f.printIssn),
    onlineIssn: text(f.onlineIssn),
    publisher: text(f.publisher),
    doiPrefix: text(f.doiPrefix),
    publicationFrequency: (f.publicationFrequency || null) as PublicationFrequency | null,
    issuesPerVolumeHint: f.issuesPerVolumeHint ? Number(f.issuesPerVolumeHint) : null,
    licenseName: text(f.licenseName),
    licenseUrl: text(f.licenseUrl),
    contactEmail: text(f.contactEmail),
  };
};

export const JournalSettingsPage: React.FC = () => {
  const journals = useJournals();
  const [journalId, setJournalId] = useState<string | undefined>(undefined);
  const { data, isLoading, isError, refetch } = useJournalSettings(journalId);
  const [form, setForm] = useState<Form | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stale, setStale] = useState('');
  const [saved, setSaved] = useState(false);
  const loadedVersion = useRef<number | null>(null);
  const loadedJournalId = useRef<string | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  // take the stored values on first load, when switching journals, and whenever someone else's save arrives
  useEffect(() => {
    if (
      data &&
      (data.version !== loadedVersion.current || data.journalId !== loadedJournalId.current)
    ) {
      loadedVersion.current = data.version;
      loadedJournalId.current = data.journalId;
      setForm(toForm(data));
    }
  }, [data]);

  const save = useArchiveAction(
    (fields: JournalDetailsFields) =>
      archiveAdminApi.saveSettings({
        expectedVersion: loadedVersion.current!,
        journalId: loadedJournalId.current ?? undefined,
        ...fields,
      }),
    {
      success: 'Journal details saved.',
      onDone: () => {
        setErrors({});
        setStale('');
        setSaved(true);
      },
      showsValidationErrors: true,
      onStale: (message) => setStale(message),
      onError: (error) => {
        setErrors(toFieldErrors(error));
        requestAnimationFrame(() => summaryRef.current?.focus());
      },
    },
  );

  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setSaved(false);
    setForm((f) => (f ? { ...f, [key]: e.target.value } : f));
  };
  const field = (key: keyof Form, extra: Partial<React.ComponentProps<typeof TextInput>> = {}) => (
    <TextInput
      label={LABEL[key]}
      value={form![key]}
      onChange={set(key)}
      error={errors[key] ?? null}
      announceError={false}
      {...extra}
    />
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Journal details"
        subtitle="Shown on public pages and used in citations, the feed and search-engine tags."
      />
      {journals.data && journals.data.length > 1 ? (
        <SelectInput
          label="Journal"
          value={journalId ?? journals.data.find((j) => j.isDefault)?.id ?? ''}
          onChange={(e) => {
            setSaved(false);
            setJournalId(e.target.value);
          }}
        >
          {journals.data.map((j) => (
            <option key={j.id} value={j.id}>
              {j.name} {j.isDefault ? '(default)' : ''}
            </option>
          ))}
        </SelectInput>
      ) : null}
      {isError ? (
        <div className="space-y-3">
          <Alert tone="error">The journal details could not be loaded.</Alert>
          <Button variant="secondary" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : isLoading || !form || !data ? (
        <Skeleton className="h-96 w-full rounded-xl" />
      ) : (
        <Card>
          <form
            noValidate
            aria-label="Journal details"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(fromForm(form));
            }}
            className="space-y-6 p-5"
          >
            {stale ? <Alert tone="warning">{stale}</Alert> : null}
            {Object.keys(errors).length > 0 ? (
              <div ref={summaryRef} tabIndex={-1}>
                <Alert tone="error" title="Please correct these fields">
                  <ul>
                    {Object.entries(errors).map(([key, message]) => (
                      <li key={key}>
                        {LABEL[key as keyof Form] ?? key}: {message}
                      </li>
                    ))}
                  </ul>
                </Alert>
              </div>
            ) : null}
            {!data.releaseSchedulerEnabled ? (
              <Alert tone="warning" title="Automatic release is switched off on this server">
                Scheduled issues will not be released by themselves until ENABLE_RELEASE_SCHEDULER
                is turned on.
              </Alert>
            ) : null}

            <fieldset className="grid gap-4 md:grid-cols-2">
              <legend className="mb-3 text-sm font-semibold text-slate-900">Identity</legend>
              {field('journalName', { required: true, maxLength: 255 })}
              {field('shortName', {
                required: true,
                maxLength: 20,
                help: 'Load-bearing for the paper-code prefix; locked once this journal has a volume or paper.',
              })}
              {field('publisher', { maxLength: 255 })}
              {field('contactEmail', { type: 'email' })}
            </fieldset>
            <fieldset className="grid gap-4 md:grid-cols-3">
              <legend className="mb-3 text-sm font-semibold text-slate-900">Identifiers</legend>
              {field('printIssn', { placeholder: '1234-567X', maxLength: 9 })}
              {field('onlineIssn', { placeholder: '1234-567X', maxLength: 9 })}
              {field('doiPrefix', { placeholder: '10.1234' })}
            </fieldset>
            <fieldset className="grid gap-4 md:grid-cols-2">
              <legend className="mb-3 text-sm font-semibold text-slate-900">
                Publishing rhythm
              </legend>
              <SelectInput
                label="Publication frequency"
                value={form.publicationFrequency}
                onChange={set('publicationFrequency')}
              >
                <option value="">Not stated</option>
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {humanize(f)}
                  </option>
                ))}
              </SelectInput>
              {field('issuesPerVolumeHint', {
                type: 'number',
                min: 1,
                max: 366,
                help: 'Information only: it suggests, and never limits.',
              })}
            </fieldset>
            <fieldset className="grid gap-4 md:grid-cols-2">
              <legend className="mb-3 text-sm font-semibold text-slate-900">Licence</legend>
              {field('licenseName', { placeholder: 'CC BY 4.0' })}
              {field('licenseUrl', { type: 'url', placeholder: 'https://' })}
            </fieldset>

            <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
              <Button
                type="submit"
                loading={save.isPending}
                disabled={!form.journalName.trim() || !form.shortName.trim()}
              >
                Save journal details
              </Button>
              <p role="status" aria-live="polite" className="text-xs text-slate-600">
                {saved
                  ? 'Saved.'
                  : data.updatedByName
                    ? `Last saved ${formatDateTime(data.updatedAt)} by ${data.updatedByName}.`
                    : 'Not saved yet.'}
              </p>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
};
