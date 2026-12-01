import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import type { ConferenceDetailDTO, ConferenceFileKind } from '@journal/shared-types';
import {
  useConference,
  useConferenceAction,
  useConferenceFiles,
  useConferenceTracks,
} from '../../../hooks/useConferencesAdmin.js';
import { conferencesAdminApi } from '../../../services/conferences-admin.api.js';
import { toFieldErrors } from '../../../utils/errors.js';
import { formatDateTime } from '../../../utils/format.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  FileField,
  PageHeader,
  Skeleton,
  Tabs,
  TextArea,
  TextInput,
  type TabDefinition,
} from '../../../components/ui/index.js';
import { TracksTab } from '../../../components/admin/conferences/TracksTab.js';
import { ExtensionsTab } from '../../../components/admin/conferences/ExtensionsTab.js';
import { SubmissionsTab } from '../../../components/admin/conferences/SubmissionsTab.js';
import { CommitteeTab } from '../../../components/admin/conferences/CommitteeTab.js';
import { ReleaseTab } from '../../../components/admin/conferences/ReleaseTab.js';

const FILE_KINDS: Array<{ value: ConferenceFileKind; label: string }> = [
  { value: 'CALL_FOR_PAPERS', label: 'Call for papers' },
  { value: 'GUIDELINES', label: 'Guidelines' },
  { value: 'TEMPLATE', label: 'Template' },
  { value: 'OTHER', label: 'Other' },
];

type DetailsForm = Pick<
  ConferenceDetailDTO,
  | 'name'
  | 'description'
  | 'venue'
  | 'attendanceMode'
  | 'city'
  | 'country'
  | 'website'
  | 'contactEmail'
  | 'timezone'
> & {
  startDate: string;
  endDate: string;
  submissionDeadline: string;
  reviewDeadline: string;
  notificationDate: string;
  cameraReadyDeadline: string;
  registrationDeadline: string;
};

const toLocalInput = (iso: string | null): string => (iso ? iso.slice(0, 16) : '');

const toForm = (c: ConferenceDetailDTO): DetailsForm => ({
  name: c.name,
  description: c.description,
  venue: c.venue,
  attendanceMode: c.attendanceMode,
  city: c.city,
  country: c.country,
  website: c.website,
  contactEmail: c.contactEmail,
  timezone: c.timezone,
  startDate: toLocalInput(c.startDate),
  endDate: toLocalInput(c.endDate),
  submissionDeadline: toLocalInput(c.submissionDeadline),
  reviewDeadline: toLocalInput(c.reviewDeadline),
  notificationDate: toLocalInput(c.notificationDate),
  cameraReadyDeadline: toLocalInput(c.cameraReadyDeadline),
  registrationDeadline: toLocalInput(c.registrationDeadline),
});

const DetailsTab: React.FC<{ conference: ConferenceDetailDTO }> = ({ conference }) => {
  const [form, setForm] = useState<DetailsForm>(() => toForm(conference));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const loadedVersion = useRef(conference.version);

  useEffect(() => {
    if (conference.version !== loadedVersion.current) {
      loadedVersion.current = conference.version;
      setForm(toForm(conference));
    }
  }, [conference]);

  const save = useConferenceAction(
    () =>
      conferencesAdminApi.update(conference.id, {
        expectedVersion: conference.version,
        name: form.name,
        description: form.description,
        venue: form.venue || undefined,
        attendanceMode: form.attendanceMode,
        city: form.city || undefined,
        country: form.country || undefined,
        website: form.website || undefined,
        contactEmail: form.contactEmail,
        timezone: form.timezone,
        startDate: form.startDate ? new Date(form.startDate).toISOString() : null,
        endDate: form.endDate ? new Date(form.endDate).toISOString() : null,
        submissionDeadline: new Date(form.submissionDeadline).toISOString(),
        reviewDeadline: form.reviewDeadline ? new Date(form.reviewDeadline).toISOString() : null,
        notificationDate: form.notificationDate
          ? new Date(form.notificationDate).toISOString()
          : null,
        cameraReadyDeadline: form.cameraReadyDeadline
          ? new Date(form.cameraReadyDeadline).toISOString()
          : null,
        registrationDeadline: form.registrationDeadline
          ? new Date(form.registrationDeadline).toISOString()
          : null,
      }),
    {
      success: 'Saved.',
      conferenceId: conference.id,
      showsValidationErrors: true,
      onDone: () => setErrors({}),
      onError: (error) => setErrors(toFieldErrors(error)),
    },
  );

  const set =
    (key: keyof DetailsForm) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));

  const identityLocked = conference.status !== 'DRAFT';

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        setErrors({});
        save.mutate();
      }}
    >
      {identityLocked ? (
        <Alert tone="info">
          The acronym, edition year and slug are locked (the conference has left Draft, or a paper
          has been submitted).
        </Alert>
      ) : null}
      <fieldset className="grid gap-4 md:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-slate-900">Identity</legend>
        <TextInput
          label="Name"
          value={form.name}
          onChange={set('name')}
          error={errors.name ?? null}
          required
        />
        <TextInput
          label="Contact e-mail"
          type="email"
          value={form.contactEmail}
          onChange={set('contactEmail')}
          error={errors.contactEmail ?? null}
          required
        />
      </fieldset>
      <TextArea
        label="Description"
        value={form.description}
        onChange={set('description')}
        error={errors.description ?? null}
        required
      />
      <fieldset className="grid gap-4 md:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold text-slate-900">Venue</legend>
        <div className="space-y-1">
          <label className="block text-xs font-semibold text-slate-700" htmlFor="attendanceMode">
            Attendance
          </label>
          <select
            id="attendanceMode"
            value={form.attendanceMode}
            onChange={set('attendanceMode')}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="IN_PERSON">In person</option>
            <option value="VIRTUAL">Virtual</option>
            <option value="HYBRID">Hybrid</option>
          </select>
        </div>
        <TextInput
          label="Venue"
          value={form.venue ?? ''}
          onChange={set('venue')}
          error={errors.venue ?? null}
        />
        <TextInput
          label="City"
          value={form.city ?? ''}
          onChange={set('city')}
          error={errors.city ?? null}
        />
        <TextInput
          label="Country"
          value={form.country ?? ''}
          onChange={set('country')}
          error={errors.country ?? null}
        />
        <TextInput
          label="Website"
          type="url"
          value={form.website ?? ''}
          onChange={set('website')}
          error={errors.website ?? null}
        />
        <TextInput
          label="Timezone"
          value={form.timezone}
          onChange={set('timezone')}
          error={errors.timezone ?? null}
          help="An IANA zone, e.g. UTC or Asia/Kolkata"
          required
        />
      </fieldset>
      <fieldset className="grid gap-4 md:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold text-slate-900">
          Dates and deadlines (shown in {form.timezone})
        </legend>
        <TextInput
          label="Submission deadline"
          type="datetime-local"
          value={form.submissionDeadline}
          onChange={set('submissionDeadline')}
          error={errors.submissionDeadline ?? null}
          required
        />
        <TextInput
          label="Review deadline"
          type="datetime-local"
          value={form.reviewDeadline}
          onChange={set('reviewDeadline')}
          error={errors.reviewDeadline ?? null}
        />
        <TextInput
          label="Notification date"
          type="datetime-local"
          value={form.notificationDate}
          onChange={set('notificationDate')}
          error={errors.notificationDate ?? null}
        />
        <TextInput
          label="Camera-ready deadline"
          type="datetime-local"
          value={form.cameraReadyDeadline}
          onChange={set('cameraReadyDeadline')}
          error={errors.cameraReadyDeadline ?? null}
        />
        <TextInput
          label="Registration deadline"
          type="datetime-local"
          value={form.registrationDeadline}
          onChange={set('registrationDeadline')}
          error={errors.registrationDeadline ?? null}
        />
        <TextInput
          label="Start date"
          type="datetime-local"
          value={form.startDate}
          onChange={set('startDate')}
          error={errors.startDate ?? null}
        />
        <TextInput
          label="End date"
          type="datetime-local"
          value={form.endDate}
          onChange={set('endDate')}
          error={errors.endDate ?? null}
        />
      </fieldset>
      {Object.keys(errors).length > 0 ? (
        <Alert tone="error" title="Please correct these fields">
          <ul>
            {Object.entries(errors).map(([key, message]) => (
              <li key={key}>
                {key}: {message}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <Button type="submit" loading={save.isPending}>
        Save details
      </Button>
    </form>
  );
};

const FilesTab: React.FC<{ conferenceId: string }> = ({ conferenceId }) => {
  const files = useConferenceFiles(conferenceId);
  const [kind, setKind] = useState<ConferenceFileKind>('CALL_FOR_PAPERS');
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const upload = useConferenceAction(
    () => conferencesAdminApi.uploadFile(conferenceId, kind, title.trim(), file!),
    {
      success: 'File uploaded.',
      conferenceId,
      onDone: () => {
        setTitle('');
        setFile(null);
      },
    },
  );
  const remove = useConferenceAction(
    (fileId: string) => conferencesAdminApi.deleteFile(conferenceId, fileId),
    { success: 'File removed.', conferenceId },
  );

  return (
    <div className="space-y-6">
      <Card className="p-5">
        <form
          noValidate
          className="grid gap-4 md:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            upload.mutate();
          }}
        >
          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-700" htmlFor="file-kind">
              Kind
            </label>
            <select
              id="file-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as ConferenceFileKind)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            >
              {FILE_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>
          <TextInput
            label="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="md:col-span-2"
            required
          />
          <FileField
            label="File"
            accept={kind === 'TEMPLATE' ? '.pdf,.docx' : '.pdf'}
            file={file}
            onChange={setFile}
            required
          />
          <div className="md:col-span-4">
            <Button type="submit" loading={upload.isPending} disabled={!file || !title.trim()}>
              Upload
            </Button>
          </div>
        </form>
      </Card>
      {files.isLoading ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : files.data && files.data.length > 0 ? (
        <ul className="space-y-2">
          {files.data.map((f) => (
            <li
              key={f.id}
              className="flex items-center justify-between rounded-lg border border-slate-200 p-3"
            >
              <div>
                <Badge tone="slate">{f.kind.replace(/_/g, ' ')}</Badge>
                <span className="ml-2 text-sm font-medium text-slate-800">{f.title}</span>
                <span className="ml-2 text-xs text-slate-500">{f.fileName}</span>
              </div>
              <Button variant="danger" size="sm" onClick={() => remove.mutate(f.id)}>
                Delete
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title="No files yet"
          description="Upload the call for papers so authors can read it."
        />
      )}
    </div>
  );
};

const PublishChecklist: React.FC<{ conference: ConferenceDetailDTO }> = ({ conference }) => {
  const { blockers, warnings } = conference.publishChecklist;
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const publish = useConferenceAction(
    () => conferencesAdminApi.publish(conference.id, conference.version),
    { success: 'Conference published.', conferenceId: conference.id },
  );
  const closeSubmissions = useConferenceAction(
    () => conferencesAdminApi.closeSubmissions(conference.id, conference.version),
    { success: 'Submissions closed.', conferenceId: conference.id },
  );
  const reopen = useConferenceAction(
    () => conferencesAdminApi.reopenSubmissions(conference.id, conference.version),
    { success: 'Submissions reopened.', conferenceId: conference.id },
  );
  const archive = useConferenceAction(
    () => conferencesAdminApi.archive(conference.id, conference.version),
    {
      success: 'Conference archived.',
      conferenceId: conference.id,
      onDone: () => setConfirmArchive(false),
    },
  );

  return (
    <Card className="p-5 space-y-4">
      <h2 className="text-sm font-semibold text-slate-900">Publish checklist</h2>
      {blockers.length > 0 ? (
        <Alert tone="error" title="Not ready to publish">
          <ul className="list-disc pl-4">
            {blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {warnings.length > 0 ? (
        <Alert tone="warning" title="Warnings (publishing is still allowed)">
          <ul className="list-disc pl-4">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {conference.status === 'DRAFT' ? (
          <Button
            onClick={() => publish.mutate()}
            loading={publish.isPending}
            disabled={blockers.length > 0}
          >
            Publish
          </Button>
        ) : null}
        {conference.status === 'PUBLISHED' ? (
          <Button
            variant="secondary"
            onClick={() => closeSubmissions.mutate()}
            loading={closeSubmissions.isPending}
          >
            Close submissions
          </Button>
        ) : null}
        {conference.status === 'SUBMISSIONS_CLOSED' ? (
          <Button variant="secondary" onClick={() => reopen.mutate()} loading={reopen.isPending}>
            Reopen submissions
          </Button>
        ) : null}
        {conference.status !== 'ARCHIVED' ? (
          <Button variant="danger" onClick={() => setConfirmArchive(true)}>
            Archive
          </Button>
        ) : null}
        {conference.canDelete ? (
          <Button variant="danger" onClick={() => setConfirmDelete(true)}>
            Delete draft
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirmArchive}
        title="Archive this conference?"
        message="This is final for this phase; there is no transition back out of Archived."
        confirmLabel="Archive"
        tone="danger"
        onConfirm={() => archive.mutate()}
        onCancel={() => setConfirmArchive(false)}
        loading={archive.isPending}
      />
      <DeleteConfirm
        conference={conference}
        open={confirmDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </Card>
  );
};

const DeleteConfirm: React.FC<{
  conference: ConferenceDetailDTO;
  open: boolean;
  onCancel: () => void;
}> = ({ conference, open, onCancel }) => {
  const remove = useConferenceAction(
    () => conferencesAdminApi.remove(conference.id, conference.version),
    {
      success: 'Conference deleted.',
    },
  );
  return (
    <ConfirmDialog
      open={open}
      title="Delete this draft conference?"
      message="This removes its tracks and files too. This cannot be undone."
      confirmLabel="Delete"
      tone="danger"
      onConfirm={() => remove.mutate()}
      onCancel={onCancel}
      loading={remove.isPending}
    />
  );
};

export const ConferenceBuilderPage: React.FC = () => {
  const { conferenceId = '' } = useParams();
  const conference = useConference(conferenceId);
  const tracks = useConferenceTracks(conferenceId);
  const [activeTab, setActiveTab] = useState('details');

  if (conference.isLoading) return <Skeleton className="h-96 w-full rounded-xl" />;
  if (conference.isError || !conference.data) {
    return <Alert tone="error">This conference could not be loaded.</Alert>;
  }
  const c = conference.data;

  const tabs: TabDefinition[] = [
    { id: 'details', label: 'Details', content: <DetailsTab conference={c} /> },
    {
      id: 'tracks',
      label: 'Tracks',
      badge: <Badge tone="slate">{tracks.data?.length ?? 0}</Badge>,
      content: <TracksTab conferenceId={c.id} />,
    },
    { id: 'files', label: 'Files', content: <FilesTab conferenceId={c.id} /> },
    { id: 'extensions', label: 'Deadline extensions', content: <ExtensionsTab conference={c} /> },
    { id: 'submissions', label: 'Submissions', content: <SubmissionsTab conference={c} /> },
    { id: 'committee', label: 'Program Committee', content: <CommitteeTab conference={c} /> },
    { id: 'release', label: 'Release', content: <ReleaseTab conference={c} /> },
  ];

  return (
    <div className="space-y-6">
      <Link
        to="/admin/conferences"
        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> All conferences
      </Link>
      <PageHeader
        title={c.name}
        subtitle={`${c.acronym} ${c.editionYear} · /${c.slug}`}
        badge={<Badge tone="indigo">{c.status.replace(/_/g, ' ')}</Badge>}
      />
      <p className="text-xs text-slate-500">
        Last updated {formatDateTime(c.updatedAt)}. Submission deadline{' '}
        {formatDateTime(c.submissionDeadline)}.
      </p>
      <PublishChecklist conference={c} />
      <Card className="p-5">
        <Tabs
          tabs={tabs}
          activeId={activeTab}
          onChange={setActiveTab}
          label="Conference sections"
        />
      </Card>
    </div>
  );
};
