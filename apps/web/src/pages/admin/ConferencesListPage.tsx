import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarDays, Plus } from 'lucide-react';
import type { ConferenceStatus } from '@journal/shared-types';
import { useConferenceAction, useConferences } from '../../hooks/useConferencesAdmin.js';
import { conferencesAdminApi } from '../../services/conferences-admin.api.js';
import { toFieldErrors } from '../../utils/errors.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Modal,
  PageHeader,
  Skeleton,
  Td,
  TextArea,
  TextInput,
  Th,
} from '../../components/ui/index.js';
import { formatDate } from '../../utils/format.js';

const STATUS_TONE: Record<
  ConferenceStatus,
  'slate' | 'emerald' | 'amber' | 'rose' | 'sky' | 'indigo'
> = {
  DRAFT: 'slate',
  PUBLISHED: 'emerald',
  SUBMISSIONS_CLOSED: 'amber',
  IN_REVIEW: 'sky',
  DECISIONS_RELEASED: 'sky',
  CAMERA_READY: 'sky',
  CONFERENCE_HELD: 'indigo',
  PROCEEDINGS_PUBLISHED: 'indigo',
  ARCHIVED: 'rose',
};

interface NewConferenceForm {
  slug: string;
  name: string;
  acronym: string;
  editionYear: string;
  description: string;
  contactEmail: string;
  timezone: string;
  submissionDeadline: string;
}

const EMPTY: NewConferenceForm = {
  slug: '',
  name: '',
  acronym: '',
  editionYear: String(new Date().getFullYear() + 1),
  description: '',
  contactEmail: '',
  timezone: 'UTC',
  submissionDeadline: '',
};

export const ConferencesListPage: React.FC = () => {
  const conferences = useConferences();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<NewConferenceForm>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const create = useConferenceAction(
    () =>
      conferencesAdminApi.create({
        slug: form.slug.trim(),
        name: form.name.trim(),
        acronym: form.acronym.trim().toUpperCase(),
        editionYear: Number(form.editionYear),
        description: form.description.trim(),
        contactEmail: form.contactEmail.trim(),
        timezone: form.timezone.trim(),
        submissionDeadline: new Date(form.submissionDeadline).toISOString(),
      }),
    {
      success: 'Conference created as a draft.',
      showsValidationErrors: true,
      onDone: (created) => {
        setCreating(false);
        setForm(EMPTY);
        navigate(`/admin/conferences/${created.id}`);
      },
      onError: (error) => setErrors(toFieldErrors(error)),
    },
  );

  const set =
    (key: keyof NewConferenceForm) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));

  const list = conferences.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Conferences"
        subtitle="Create a conference, build its tracks and call for papers, then publish it for submissions."
        actions={
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>
            New conference
          </Button>
        }
      />

      {conferences.isError ? (
        <Alert tone="error">Conferences could not be loaded.</Alert>
      ) : conferences.isLoading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-8 w-8" />}
          title="No conferences yet"
          description="Create one to start accepting conference submissions alongside journal papers."
          action={
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>
              New conference
            </Button>
          }
        />
      ) : (
        <Card>
          <DataTable caption="Conferences">
            <thead>
              <tr>
                <Th>Conference</Th>
                <Th>Status</Th>
                <Th>Submission deadline</Th>
                <Th>Tracks</Th>
                <Th>Submissions</Th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <Td>
                    <Link
                      to={`/admin/conferences/${c.id}`}
                      className="font-semibold text-indigo-700 hover:underline"
                    >
                      {c.name}
                    </Link>
                    <div className="text-xs text-slate-500">
                      {c.acronym} {c.editionYear} · /{c.slug}
                    </div>
                  </Td>
                  <Td>
                    <Badge tone={STATUS_TONE[c.status]}>{c.status.replace(/_/g, ' ')}</Badge>
                  </Td>
                  <Td>{formatDate(c.submissionDeadline)}</Td>
                  <Td>{c.trackCount}</Td>
                  <Td>{c.submissionCount}</Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Card>
      )}

      <Modal
        open={creating}
        title="New conference"
        description="Created as a draft; publish it once its details, tracks and deadline are ready."
        onClose={() => setCreating(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button
              loading={create.isPending}
              onClick={() => {
                setErrors({});
                create.mutate();
              }}
            >
              Create draft
            </Button>
          </>
        }
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setErrors({});
            create.mutate();
          }}
        >
          <TextInput
            label="Name"
            value={form.name}
            onChange={set('name')}
            error={errors.name ?? null}
            required
          />
          <div className="grid grid-cols-2 gap-4">
            <TextInput
              label="Acronym"
              value={form.acronym}
              onChange={set('acronym')}
              error={errors.acronym ?? null}
              help="2–12 letters, e.g. ICAI"
              required
            />
            <TextInput
              label="Edition year"
              type="number"
              value={form.editionYear}
              onChange={set('editionYear')}
              error={errors.editionYear ?? null}
              required
            />
          </div>
          <TextInput
            label="URL slug"
            value={form.slug}
            onChange={set('slug')}
            error={errors.slug ?? null}
            help="Lowercase letters, numbers and hyphens, e.g. icai-2027"
            required
          />
          <TextArea
            label="Description"
            value={form.description}
            onChange={set('description')}
            error={errors.description ?? null}
            required
          />
          <div className="grid grid-cols-2 gap-4">
            <TextInput
              label="Contact e-mail"
              type="email"
              value={form.contactEmail}
              onChange={set('contactEmail')}
              error={errors.contactEmail ?? null}
              required
            />
            <TextInput
              label="Timezone"
              value={form.timezone}
              onChange={set('timezone')}
              error={errors.timezone ?? null}
              help="An IANA zone, e.g. UTC or Asia/Kolkata"
              required
            />
          </div>
          <TextInput
            label="Submission deadline"
            type="datetime-local"
            value={form.submissionDeadline}
            onChange={set('submissionDeadline')}
            error={errors.submissionDeadline ?? null}
            required
          />
        </form>
      </Modal>
    </div>
  );
};
