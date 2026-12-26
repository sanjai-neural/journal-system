import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Plus } from 'lucide-react';
import type { JournalDetailDTO, PublicationFrequency } from '@journal/shared-types';
import {
  useJournal,
  useJournalAction,
  useJournalSubjectCategories,
} from '../../../hooks/useJournalsAdmin.js';
import { journalsAdminApi } from '../../../services/journals-admin.api.js';
import { toFieldErrors } from '../../../utils/errors.js';
import { humanize } from '../../../utils/format.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  DataTable,
  Modal,
  PageHeader,
  SelectInput,
  Skeleton,
  Td,
  TextInput,
  Th,
} from '../../../components/ui/index.js';

const FREQUENCIES: PublicationFrequency[] = [
  'MONTHLY',
  'BIMONTHLY',
  'QUARTERLY',
  'SEMIANNUAL',
  'ANNUAL',
  'CONTINUOUS',
];

type DetailsForm = {
  name: string;
  shortName: string;
  printIssn: string;
  onlineIssn: string;
  publisher: string;
  doiPrefix: string;
  publicationFrequency: PublicationFrequency | '';
  issuesPerVolumeHint: string;
  licenseName: string;
  licenseUrl: string;
  contactEmail: string;
  publicationFeeInr: string;
};

const toForm = (j: JournalDetailDTO): DetailsForm => ({
  name: j.name,
  shortName: j.shortName,
  printIssn: j.printIssn ?? '',
  onlineIssn: j.onlineIssn ?? '',
  publisher: j.publisher ?? '',
  doiPrefix: j.doiPrefix ?? '',
  publicationFrequency: j.publicationFrequency ?? '',
  issuesPerVolumeHint: j.issuesPerVolumeHint?.toString() ?? '',
  licenseName: j.licenseName ?? '',
  licenseUrl: j.licenseUrl ?? '',
  contactEmail: j.contactEmail ?? '',
  publicationFeeInr: j.publicationFeeInr?.toString() ?? '',
});

/** Multi-journal support (AGENTS.md §3.6, chunk 3): one journal's details, subject categories, lifecycle. */
export const JournalBuilderPage: React.FC = () => {
  const { journalId = '' } = useParams<{ journalId: string }>();
  const navigate = useNavigate();
  const { data, isLoading, isError, refetch } = useJournal(journalId);
  const categories = useJournalSubjectCategories(journalId);
  const [form, setForm] = useState<DetailsForm | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const loadedVersion = useRef<number | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [addingCategory, setAddingCategory] = useState(false);
  const [categoryName, setCategoryName] = useState('');
  const [categoryError, setCategoryError] = useState<string | null>(null);

  useEffect(() => {
    if (data && data.version !== loadedVersion.current) {
      loadedVersion.current = data.version;
      setForm(toForm(data));
    }
  }, [data]);

  const save = useJournalAction(
    (fields: DetailsForm) =>
      journalsAdminApi.update(journalId, {
        expectedVersion: loadedVersion.current!,
        name: fields.name.trim(),
        shortName: fields.shortName.trim().toUpperCase(),
        printIssn: fields.printIssn.trim() || null,
        onlineIssn: fields.onlineIssn.trim() || null,
        publisher: fields.publisher.trim() || null,
        doiPrefix: fields.doiPrefix.trim() || null,
        publicationFrequency: fields.publicationFrequency || null,
        issuesPerVolumeHint: fields.issuesPerVolumeHint ? Number(fields.issuesPerVolumeHint) : null,
        licenseName: fields.licenseName.trim() || null,
        licenseUrl: fields.licenseUrl.trim() || null,
        contactEmail: fields.contactEmail.trim() || null,
        publicationFeeInr: fields.publicationFeeInr ? Number(fields.publicationFeeInr) : null,
      }),
    {
      success: 'Journal details saved.',
      showsValidationErrors: true,
      journalId,
      onDone: () => setErrors({}),
      onError: (error) => setErrors(toFieldErrors(error)),
    },
  );

  const archive = useJournalAction(() => journalsAdminApi.archive(journalId, data!.version), {
    success: 'Journal archived.',
    journalId,
  });
  const unarchive = useJournalAction(() => journalsAdminApi.unarchive(journalId, data!.version), {
    success: 'Journal reactivated.',
    journalId,
  });
  const remove = useJournalAction(() => journalsAdminApi.remove(journalId, data!.version), {
    success: 'Journal deleted.',
    onDone: () => navigate('/admin/journals'),
  });

  const createCategory = useJournalAction(
    () => journalsAdminApi.createSubjectCategory(journalId, { name: categoryName.trim() }),
    {
      success: 'Subject category created.',
      showsValidationErrors: true,
      journalId,
      onDone: () => {
        setAddingCategory(false);
        setCategoryName('');
        setCategoryError(null);
      },
      onError: (error) => setCategoryError(toFieldErrors(error).name ?? 'Could not be created.'),
    },
  );
  const toggleCategory = useJournalAction(
    (vars: { categoryId: string; isActive: boolean }) =>
      journalsAdminApi.updateSubjectCategory(journalId, vars.categoryId, {
        isActive: vars.isActive,
      }),
    { journalId },
  );

  const set =
    (key: keyof DetailsForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setForm((f) => (f ? { ...f, [key]: e.target.value } : f));
  const field = (
    key: keyof DetailsForm,
    extra: Partial<React.ComponentProps<typeof TextInput>> = {},
  ) => (
    <TextInput
      label={humanize(key)}
      value={form![key] as string}
      onChange={set(key)}
      error={errors[key] ?? null}
      {...extra}
    />
  );

  if (isError) {
    return (
      <div className="space-y-3">
        <Alert tone="error">This journal could not be loaded.</Alert>
        <Button variant="secondary" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (isLoading || !form || !data) return <Skeleton className="h-96 w-full rounded-xl" />;

  return (
    <div className="space-y-6">
      <Link
        to="/admin/journals"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-900"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Journals
      </Link>
      <PageHeader
        title={data.name}
        subtitle={`/${data.slug}${data.isDefault ? ' · the default journal' : ''}`}
        actions={
          <div className="flex gap-2">
            <Badge tone={data.status === 'ARCHIVED' ? 'rose' : 'emerald'}>{data.status}</Badge>
            {data.status === 'ACTIVE' ? (
              <Button
                variant="secondary"
                loading={archive.isPending}
                onClick={() => archive.mutate(undefined)}
              >
                Archive
              </Button>
            ) : (
              <Button
                variant="secondary"
                loading={unarchive.isPending}
                onClick={() => unarchive.mutate(undefined)}
              >
                Reactivate
              </Button>
            )}
            {!data.isDefault && data.canDelete ? (
              <Button variant="danger" onClick={() => setConfirmingDelete(true)}>
                Delete
              </Button>
            ) : null}
          </div>
        }
      />

      <Card>
        <CardHeader title="Details" />
        <form
          noValidate
          aria-label="Journal details"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(form);
          }}
          className="space-y-6 p-5"
        >
          {Object.keys(errors).length > 0 ? (
            <Alert tone="error" title="Please correct these fields">
              <ul>
                {Object.entries(errors).map(([key, message]) => (
                  <li key={key}>
                    {humanize(key)}: {message}
                  </li>
                ))}
              </ul>
            </Alert>
          ) : null}
          <fieldset className="grid gap-4 md:grid-cols-2">
            <legend className="mb-3 text-sm font-semibold text-slate-900">Identity</legend>
            {field('name', { required: true, maxLength: 255 })}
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
            <legend className="mb-3 text-sm font-semibold text-slate-900">Publishing rhythm</legend>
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
            {field('issuesPerVolumeHint', { type: 'number', min: 1, max: 366 })}
          </fieldset>
          <fieldset className="grid gap-4 md:grid-cols-2">
            <legend className="mb-3 text-sm font-semibold text-slate-900">Licence</legend>
            {field('licenseName', { placeholder: 'CC BY 4.0' })}
            {field('licenseUrl', { type: 'url', placeholder: 'https://' })}
          </fieldset>
          <fieldset className="grid gap-4 md:grid-cols-2">
            <legend className="mb-3 text-sm font-semibold text-slate-900">Publication fee</legend>
            {field('publicationFeeInr', {
              label: 'Publication fee (₹)',
              type: 'number',
              min: 1,
              max: 500000,
              step: 1,
              help: 'Whole rupees. Authors pay it after acceptance, before publishing. Leave empty for free publishing. Needs your Razorpay keys under Payments. Papers already accepted are not affected.',
            })}
          </fieldset>
          <Button
            type="submit"
            loading={save.isPending}
            disabled={!form.name.trim() || !form.shortName.trim()}
          >
            Save
          </Button>
        </form>
      </Card>

      <Card>
        <CardHeader
          title="Subject categories"
          actions={
            <Button
              size="sm"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => setAddingCategory(true)}
            >
              Add category
            </Button>
          }
        />
        <div className="p-5">
          {categories.isLoading ? (
            <Skeleton className="h-24 w-full rounded-lg" />
          ) : !categories.data || categories.data.length === 0 ? (
            <p className="text-sm text-slate-600">No subject categories yet.</p>
          ) : (
            <DataTable caption="Subject categories">
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Papers</Th>
                  <Th>Status</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {categories.data.map((c) => (
                  <tr key={c.id}>
                    <Td>{c.name}</Td>
                    <Td>{c.paperCount}</Td>
                    <Td>
                      <Badge tone={c.isActive ? 'emerald' : 'slate'}>
                        {c.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </Td>
                    <Td>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={toggleCategory.isPending}
                        onClick={() =>
                          toggleCategory.mutate({ categoryId: c.id, isActive: !c.isActive })
                        }
                      >
                        {c.isActive ? 'Deactivate' : 'Reactivate'}
                      </Button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </div>
      </Card>

      <Modal
        open={addingCategory}
        title="Add subject category"
        onClose={() => setAddingCategory(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddingCategory(false)}>
              Cancel
            </Button>
            <Button
              loading={createCategory.isPending}
              onClick={() => {
                setCategoryError(null);
                createCategory.mutate(undefined);
              }}
            >
              Create
            </Button>
          </>
        }
      >
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setCategoryError(null);
            createCategory.mutate(undefined);
          }}
        >
          <TextInput
            label="Name"
            value={categoryName}
            onChange={(e) => setCategoryName(e.target.value)}
            error={categoryError}
            required
          />
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmingDelete}
        title="Delete this journal?"
        message="This cannot be undone. Only an empty journal (no volumes or papers) can be deleted."
        confirmLabel="Delete"
        tone="danger"
        loading={remove.isPending}
        onConfirm={() => {
          setConfirmingDelete(false);
          remove.mutate(undefined);
        }}
        onCancel={() => setConfirmingDelete(false)}
      />
    </div>
  );
};
