import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { EvaluatorProfileDTO, UpdateEvaluatorProfilePayload } from '@journal/shared-types';
import {
  useEvaluatorProfile,
  useEvaluatorWorkload,
  useReplaceEvaluatorPhoto,
  useUpdateEvaluatorProfile,
} from '../../hooks/useEvaluator.js';
import { PhotoField, ReviewerPhoto } from '../../components/ReviewerPhoto.js';
import { useAuth } from '../../context/AuthContext.js';
import { useToast } from '../../components/ui/Toast.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  PageHeader,
  SelectInput,
  Skeleton,
  TextInput,
  Td,
  Th,
} from '../../components/ui/index.js';
import { ASSIGNMENT_STATUS_TONE } from '../../utils/labels.js';
import { deadlineLabel, formatDate, humanize } from '../../utils/format.js';
import { toErrorMessage, toFieldErrors } from '../../utils/errors.js';

const LEAD_DAY_CHOICES = [1, 2, 3, 5, 7, 10, 14];

interface FormState {
  affiliation: string;
  department: string;
  country: string;
  orcid: string;
  discipline: string;
  specializations: string;
  reminderLeadDays: string;
}

const toForm = (p: EvaluatorProfileDTO): FormState => ({
  affiliation: p.affiliation ?? '',
  department: p.department ?? '',
  country: p.country ?? '',
  orcid: p.orcid ?? '',
  discipline: p.discipline ?? '',
  specializations: p.specializations.join(', '),
  reminderLeadDays: p.reminderLeadDays === null ? '' : String(p.reminderLeadDays),
});

/** Accessible on/off switch (WAI-ARIA switch pattern). */
const AvailabilitySwitch: React.FC<{
  checked: boolean;
  busy: boolean;
  onChange: (next: boolean) => void;
}> = ({ checked, busy, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-labelledby="availability-label"
    disabled={busy}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:ring-offset-2 disabled:opacity-60 ${
      checked ? 'border-success-700 bg-success-700' : 'border-slate-500 bg-slate-500'
    }`}
  >
    <span
      aria-hidden="true"
      className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
        checked ? 'translate-x-6' : 'translate-x-1'
      }`}
    />
  </button>
);

const PhotoCard: React.FC<{ hasPhoto: boolean | undefined }> = ({ hasPhoto }) => {
  const { user } = useAuth();
  const replace = useReplaceEvaluatorPhoto();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <Card as="section">
      <CardHeader title="Profile photo" />
      <div className="flex flex-wrap items-start gap-4 px-5 py-4">
        <ReviewerPhoto
          // the user id keeps one account's picture from being served from cache to the next
          src={hasPhoto ? `/evaluator/profile/photo?u=${user?.id}` : null}
          alt="Your profile photo"
          className="h-24 w-24"
        />
        <div className="min-w-0 flex-1 space-y-3">
          <PhotoField file={file} onChange={setFile} error={error} onError={setError} />
          <div className="flex justify-end">
            <Button
              disabled={!file}
              loading={replace.isPending}
              onClick={() =>
                replace.mutate(file!, {
                  onSuccess: () => setFile(null),
                  onError: (err) => setError(toErrorMessage(err)),
                })
              }
            >
              Save photo
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
};

export const EvaluatorProfilePage: React.FC = () => {
  const toast = useToast();
  const profile = useEvaluatorProfile();
  const workload = useEvaluatorWorkload();
  const update = useUpdateEvaluatorProfile();
  const [form, setForm] = useState<FormState | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (profile.data) setForm(toForm(profile.data));
  }, [profile.data]);

  const set =
    (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setForm((f) => (f ? { ...f, [key]: e.target.value } : f));

  const toggleAvailability = (next: boolean) => {
    update.mutate(
      { isAvailable: next },
      {
        onSuccess: () =>
          toast.success(
            next
              ? 'You are available for new review invitations.'
              : 'You are marked unavailable. Editors cannot assign you new reviews.',
          ),
        onError: (err) => toast.error(toErrorMessage(err)),
      },
    );
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setErrors({});
    setFormError(null);
    const payload: UpdateEvaluatorProfilePayload = {
      affiliation: form.affiliation,
      department: form.department,
      country: form.country,
      orcid: form.orcid,
      discipline: form.discipline,
      specializations: form.specializations
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      reminderLeadDays: form.reminderLeadDays === '' ? null : Number(form.reminderLeadDays),
    };
    update.mutate(payload, {
      onSuccess: () => toast.success('Profile saved.'),
      onError: (err) => {
        setErrors(toFieldErrors(err));
        setFormError(toErrorMessage(err));
      },
    });
  };

  const p = profile.data;
  const w = workload.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Profile & availability"
        subtitle="Your expertise helps editors choose the right reviews for you. Your name is never shown to authors."
      />

      {profile.isError ? <Alert tone="error">Your profile could not be loaded.</Alert> : null}

      <PhotoCard hasPhoto={p?.hasPhoto} />

      <Card as="section">
        <CardHeader title="Availability" />
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div>
            <p id="availability-label" className="text-sm font-semibold text-slate-900">
              {p?.isAvailable === false
                ? 'Not accepting new review invitations'
                : 'Accepting new review invitations'}
            </p>
            <p className="text-xs text-slate-600">
              While switched off, editors cannot assign you to new manuscripts. Reviews you already
              hold are not affected.
            </p>
          </div>
          {p ? (
            <AvailabilitySwitch
              checked={p.isAvailable}
              busy={update.isPending}
              onChange={toggleAvailability}
            />
          ) : (
            <Skeleton className="h-7 w-12" />
          )}
        </div>
      </Card>

      <Card as="section">
        <CardHeader
          title="Workload"
          subtitle={
            w
              ? `${w.capacity.used} of ${w.capacity.max} review slots in use · ${w.capacity.remaining} free`
              : undefined
          }
        />
        {workload.isError ? (
          <div className="p-5">
            <Alert tone="error">Your workload could not be loaded.</Alert>
          </div>
        ) : !w ? (
          <div className="p-5">
            <Skeleton className="h-16 w-full" />
          </div>
        ) : w.assignments.length === 0 ? (
          <EmptyState
            title="No open reviews"
            description="Invitations and active reviews will appear here with their deadlines."
            action={
              <Link
                to="/evaluator/assignments"
                className="text-sm font-semibold text-indigo-700 underline"
              >
                View all assignments
              </Link>
            }
          />
        ) : (
          <DataTable caption="Open review assignments by deadline">
            <thead>
              <tr>
                <Th>Manuscript</Th>
                <Th>Round</Th>
                <Th>Status</Th>
                <Th>Deadline</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {w.assignments.map((a) => {
                const d = deadlineLabel(a.deadlineAt);
                return (
                  <tr key={a.assignmentId}>
                    <Td className="max-w-md">
                      <Link
                        to={`/evaluator/assignments/${a.assignmentId}`}
                        className="font-semibold text-slate-900 hover:text-indigo-700 hover:underline"
                      >
                        {a.paperTitle}
                      </Link>
                      <p className="text-xs text-slate-600">{a.paperCode}</p>
                    </Td>
                    <Td>Round {a.roundNumber}</Td>
                    <Td>
                      <Badge tone={ASSIGNMENT_STATUS_TONE[a.assignmentStatus]}>
                        {humanize(a.assignmentStatus)}
                      </Badge>
                    </Td>
                    <Td>
                      <span className={d.overdue ? 'font-semibold text-danger-700' : ''}>
                        {formatDate(a.deadlineAt)}
                      </span>
                      <p className={`text-xs ${d.overdue ? 'text-danger-700' : 'text-slate-600'}`}>
                        {d.text}
                      </p>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        )}
      </Card>

      <Card as="section">
        <CardHeader title="Expertise and reminders" />
        {!form || !p ? (
          <div className="p-5">
            <Skeleton className="h-40 w-full" />
          </div>
        ) : (
          <form onSubmit={save} noValidate className="space-y-4 px-5 py-4">
            {formError ? (
              <div role="alert">
                <Alert tone="error">{formError}</Alert>
              </div>
            ) : null}
            <div className="grid gap-4 md:grid-cols-2">
              <TextInput
                label="Affiliation"
                value={form.affiliation}
                onChange={set('affiliation')}
                error={errors['affiliation']}
                announceError={false}
                autoComplete="organization"
              />
              <TextInput
                label="Department"
                value={form.department}
                onChange={set('department')}
                error={errors['department']}
                announceError={false}
              />
              <TextInput
                label="Country"
                value={form.country}
                onChange={set('country')}
                error={errors['country']}
                announceError={false}
                autoComplete="country-name"
              />
              <TextInput
                label="ORCID iD"
                value={form.orcid}
                onChange={set('orcid')}
                error={errors['orcid']}
                announceError={false}
                help="Format 0000-0000-0000-0000. Leave empty if you have none."
                inputMode="text"
              />
              <TextInput
                label="Discipline"
                value={form.discipline}
                onChange={set('discipline')}
                error={errors['discipline']}
                announceError={false}
              />
              <TextInput
                label="Specializations"
                value={form.specializations}
                onChange={set('specializations')}
                error={errors['specializations']}
                announceError={false}
                help="Separate with commas (up to 15). Editors match these keywords to submissions."
              />
              <SelectInput
                label="Remind me before a review deadline"
                value={form.reminderLeadDays}
                onChange={set('reminderLeadDays')}
                error={errors['reminderLeadDays']}
                announceError={false}
                help={`Applies to reviews you have accepted. The journal default is ${p.effectiveReminderLeadDays} days when no choice is made.`}
              >
                <option value="">Journal default</option>
                {LEAD_DAY_CHOICES.map((d) => (
                  <option key={d} value={d}>
                    {d} {d === 1 ? 'day' : 'days'} before
                  </option>
                ))}
              </SelectInput>
              <div className="text-xs text-slate-600">
                <p className="font-semibold text-slate-700">Review capacity</p>
                <p>
                  Up to {p.maxActiveReviews} reviews at once. The editorial office sets this limit.
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="submit" loading={update.isPending}>
                Save profile
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
};
