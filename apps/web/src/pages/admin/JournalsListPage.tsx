import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookOpen, Plus } from 'lucide-react';
import { useJournalAction, useJournals } from '../../hooks/useJournalsAdmin.js';
import { journalsAdminApi } from '../../services/journals-admin.api.js';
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
  TextInput,
  Th,
} from '../../components/ui/index.js';

interface NewJournalForm {
  slug: string;
  name: string;
  shortName: string;
}

const EMPTY: NewJournalForm = { slug: '', name: '', shortName: '' };

/** Multi-journal support (AGENTS.md §3.6, chunk 3): the admin journal builder — list and create. */
export const JournalsListPage: React.FC = () => {
  const journals = useJournals();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<NewJournalForm>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const create = useJournalAction(
    () =>
      journalsAdminApi.create({
        slug: form.slug.trim(),
        name: form.name.trim(),
        shortName: form.shortName.trim().toUpperCase(),
      }),
    {
      success: 'Journal created.',
      showsValidationErrors: true,
      onDone: (created) => {
        setCreating(false);
        setForm(EMPTY);
        navigate(`/admin/journals/${created.id}`);
      },
      onError: (error) => setErrors(toFieldErrors(error)),
    },
  );

  const set = (key: keyof NewJournalForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const list = journals.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Journals"
        subtitle="Every journal published on this platform. The default journal cannot be deleted."
        actions={
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>
            New journal
          </Button>
        }
      />

      {journals.isError ? (
        <Alert tone="error">Journals could not be loaded.</Alert>
      ) : journals.isLoading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="h-8 w-8" />}
          title="No journals yet"
          action={
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>
              New journal
            </Button>
          }
        />
      ) : (
        <Card>
          <DataTable caption="Journals">
            <thead>
              <tr>
                <Th>Journal</Th>
                <Th>Status</Th>
                <Th>Volumes</Th>
                <Th>Papers</Th>
              </tr>
            </thead>
            <tbody>
              {list.map((j) => (
                <tr key={j.id} className="hover:bg-slate-50">
                  <Td>
                    <Link
                      to={`/admin/journals/${j.id}`}
                      className="font-semibold text-indigo-700 hover:underline"
                    >
                      {j.name}
                    </Link>
                    <div className="text-xs text-slate-500">
                      {j.shortName} · /{j.slug}
                      {j.isDefault ? ' · default' : ''}
                    </div>
                  </Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={j.status === 'ARCHIVED' ? 'rose' : 'emerald'}>{j.status}</Badge>
                      {j.status !== 'ARCHIVED' && !j.hasActiveSubjectCategory && (
                        <Badge tone="amber">No subject categories — authors cannot submit</Badge>
                      )}
                    </div>
                  </Td>
                  <Td>{j.volumeCount}</Td>
                  <Td>{j.paperCount}</Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Card>
      )}

      <Modal
        open={creating}
        title="New journal"
        description="The short name is load-bearing for paper codes and cannot change once the journal has a volume or paper."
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
              Create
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
          <TextInput
            label="Short name"
            value={form.shortName}
            onChange={set('shortName')}
            error={errors.shortName ?? null}
            help="Uppercase letters and numbers, e.g. JCR — used as the paper-code prefix"
            required
          />
          <TextInput
            label="URL slug"
            value={form.slug}
            onChange={set('slug')}
            error={errors.slug ?? null}
            help="Lowercase letters, numbers and hyphens, e.g. journal-of-careful-results"
            required
          />
        </form>
      </Modal>
    </div>
  );
};
