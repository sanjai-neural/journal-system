import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { applicationsApi } from '../../services/applications.api.js';
import { Button, FileField, TextInput } from '../ui/index.js';
import { PhotoField } from '../ReviewerPhoto.js';
import { toErrorMessage, toFieldErrors } from '../../utils/errors.js';

const MAX_CV_BYTES = 5 * 1024 * 1024;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ORCID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;

interface Values {
  firstName: string;
  lastName: string;
  email: string;
  affiliation: string;
  discipline: string;
  keywords: string;
  orcid: string;
  declaration: boolean;
  /** Honeypot: invisible to people, so anything in it marks the submission as automated. */
  website: string;
}

const EMPTY: Values = {
  firstName: '',
  lastName: '',
  email: '',
  affiliation: '',
  discipline: '',
  keywords: '',
  orcid: '',
  declaration: false,
  website: '',
};

type FieldName = Exclude<keyof Values, 'website'> | 'cv' | 'photo';
type Errors = Partial<Record<FieldName, string>>;

/** Order used for the error summary (matches the visual order of the form). */
const FIELD_ORDER: FieldName[] = [
  'firstName',
  'lastName',
  'email',
  'affiliation',
  'discipline',
  'keywords',
  'orcid',
  'cv',
  'photo',
  'declaration',
];

const FIELD_LABEL: Record<FieldName, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  email: 'E-mail address',
  affiliation: 'Affiliation',
  discipline: 'Discipline',
  keywords: 'Keywords',
  orcid: 'ORCID iD',
  cv: 'Curriculum vitae',
  photo: 'Profile photo',
  declaration: 'Declaration',
};

const fieldId = (name: FieldName) => `application-${name}`;

export const parseKeywords = (text: string): string[] =>
  text
    .split(/[,;\n]/)
    .map((k) => k.trim())
    .filter(Boolean);

export function validateApplication(values: Values, cv: File | null, photo: File | null): Errors {
  const errors: Errors = {};
  if (!values.firstName.trim()) errors.firstName = 'Enter your first name.';
  if (!values.lastName.trim()) errors.lastName = 'Enter your last name.';
  if (!EMAIL.test(values.email.trim()))
    errors.email = 'Enter a valid e-mail address, for example name@university.edu.';
  if (values.affiliation.trim().length < 2)
    errors.affiliation = 'Enter your university or organisation.';
  if (values.discipline.trim().length < 2) errors.discipline = 'Enter your main discipline.';
  const keywords = parseKeywords(values.keywords);
  if (keywords.length === 0) errors.keywords = 'Add at least one keyword.';
  else if (keywords.length > 10)
    errors.keywords = `You entered ${keywords.length} keywords; the maximum is 10.`;
  else if (keywords.some((k) => k.length < 2 || k.length > 60))
    errors.keywords = 'Each keyword must be between 2 and 60 characters.';
  if (values.orcid.trim() && !ORCID.test(values.orcid.trim()))
    errors.orcid = 'Use the format 0000-0002-1825-0097.';
  if (!cv) errors.cv = 'Attach your CV as a PDF or Word (.docx) file.';
  else if (!/\.(pdf|docx)$/i.test(cv.name))
    errors.cv = 'The CV must be a PDF or Word (.docx) file.';
  else if (cv.size > MAX_CV_BYTES) errors.cv = 'The CV must be 5 MB or smaller.';
  if (!photo) errors.photo = 'Add a JPG, PNG or WebP photo of up to 2 MB.';
  if (!values.declaration)
    errors.declaration = 'Confirm the declaration of no conflicts of interest to continue.';
  return errors;
}

/** Maps server-side validation details (keyed by API field names) onto form fields. */
function fromServer(details: Record<string, string>): Errors {
  const out: Errors = {};
  for (const [key, message] of Object.entries(details)) {
    const name = key.split('.')[0] as FieldName;
    if (name in FIELD_LABEL && !out[name]) out[name] = message;
  }
  return out;
}

export const EvaluatorApplicationForm: React.FC = () => {
  const [values, setValues] = useState<Values>(EMPTY);
  const [cv, setCv] = useState<File | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const confirmationRef = useRef<HTMLHeadingElement>(null);

  const set =
    <K extends keyof Values>(key: K) =>
    (e: React.ChangeEvent<HTMLInputElement>) =>
      setValues((prev) => ({ ...prev, [key]: e.target.value }));

  const failed = FIELD_ORDER.filter((name) => errors[name]);
  const focusSummary = () => requestAnimationFrame(() => summaryRef.current?.focus());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const found = validateApplication(values, cv, photo);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusSummary();
      return;
    }

    const form = new FormData();
    form.append('firstName', values.firstName.trim());
    form.append('lastName', values.lastName.trim());
    form.append('email', values.email.trim());
    form.append('affiliation', values.affiliation.trim());
    form.append('discipline', values.discipline.trim());
    form.append('keywords', parseKeywords(values.keywords).join(', '));
    form.append('orcid', values.orcid.trim());
    form.append('conflictDeclaration', 'true');
    form.append('website', values.website);
    form.append('cv', cv as File);
    form.append('photo', photo as File);

    setIsSubmitting(true);
    try {
      const result = await applicationsApi.submit(form);
      setConfirmation(result.message);
      requestAnimationFrame(() => confirmationRef.current?.focus());
    } catch (err: unknown) {
      setErrors(fromServer(toFieldErrors(err)));
      setServerError(
        toErrorMessage(
          err,
          'We could not send your application. Please try again in a few minutes.',
        ),
      );
      focusSummary();
    } finally {
      setIsSubmitting(false);
    }
  };

  if (confirmation) {
    return (
      <div className="rounded-xl border border-success-200 bg-success-50 p-6">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-success-700" aria-hidden="true" />
          <div className="space-y-3">
            <h3
              ref={confirmationRef}
              tabIndex={-1}
              className="font-serif text-xl font-bold text-success-900 focus:outline-none"
            >
              Application received
            </h3>
            <p className="text-sm leading-relaxed text-success-900">{confirmation}</p>
            <p className="text-sm leading-relaxed text-success-900">
              No account has been created. If the editors approve your application you will receive
              a personal, single-use invitation by e-mail.
            </p>
            <Link
              to="/"
              className="inline-block text-sm font-semibold text-success-900 underline underline-offset-2"
            >
              Return to the home page
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-describedby="application-intro"
      className="space-y-5"
    >
      <p id="application-intro" className="text-sm text-slate-600">
        Fields marked <span aria-hidden="true">*</span>
        <span className="sr-only">with an asterisk</span> are required.
      </p>

      {serverError || failed.length > 0 ? (
        <div
          ref={summaryRef}
          role="alert"
          tabIndex={-1}
          className="rounded-lg border border-danger-300 bg-danger-50 p-4 text-sm text-danger-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-danger-500"
        >
          <p className="font-semibold">
            {serverError ?? 'Please correct the following before sending your application:'}
          </p>
          {failed.length > 0 ? (
            <ul className="mt-2 list-inside list-disc space-y-1">
              {failed.map((name) => (
                <li key={name}>
                  <a
                    href={`#${fieldId(name)}`}
                    className="font-medium underline underline-offset-2"
                  >
                    {FIELD_LABEL[name]}
                  </a>
                  : {errors[name]}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <TextInput
          announceError={false}
          id={fieldId('firstName')}
          label="First name"
          name="firstName"
          autoComplete="given-name"
          required
          value={values.firstName}
          onChange={set('firstName')}
          error={errors.firstName}
        />
        <TextInput
          announceError={false}
          id={fieldId('lastName')}
          label="Last name"
          name="lastName"
          autoComplete="family-name"
          required
          value={values.lastName}
          onChange={set('lastName')}
          error={errors.lastName}
        />
      </div>
      <TextInput
        announceError={false}
        id={fieldId('email')}
        label="E-mail address"
        name="email"
        type="email"
        autoComplete="email"
        required
        value={values.email}
        onChange={set('email')}
        error={errors.email}
        help="Use the address where you want to receive your invitation."
      />
      <TextInput
        announceError={false}
        id={fieldId('affiliation')}
        label="Affiliation"
        name="affiliation"
        autoComplete="organization"
        required
        value={values.affiliation}
        onChange={set('affiliation')}
        error={errors.affiliation}
        help="University, institute or organisation."
      />
      <TextInput
        announceError={false}
        id={fieldId('discipline')}
        label="Discipline"
        name="discipline"
        required
        value={values.discipline}
        onChange={set('discipline')}
        error={errors.discipline}
        help="Your main field, for example Computer Science."
      />
      <TextInput
        announceError={false}
        id={fieldId('keywords')}
        label="Keywords"
        name="keywords"
        required
        value={values.keywords}
        onChange={set('keywords')}
        error={errors.keywords}
        help="Your areas of expertise, separated by commas (up to 10)."
      />
      <TextInput
        announceError={false}
        id={fieldId('orcid')}
        label="ORCID iD (optional)"
        name="orcid"
        inputMode="numeric"
        value={values.orcid}
        onChange={set('orcid')}
        error={errors.orcid}
        help="Format: 0000-0002-1825-0097."
      />

      <div id={fieldId('cv')} tabIndex={-1} className="focus:outline-none">
        <FileField
          announceError={false}
          label="Curriculum vitae"
          required
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          file={cv}
          onChange={setCv}
          error={errors.cv}
          help="PDF or Word (.docx), up to 5 MB. Only the editors can see it."
        />
      </div>

      <div id={fieldId('photo')} tabIndex={-1} className="focus:outline-none">
        <PhotoField
          announceError={false}
          required
          file={photo}
          onChange={setPhoto}
          error={errors.photo ?? null}
          onError={(problem) => setErrors((prev) => ({ ...prev, photo: problem ?? undefined }))}
        />
      </div>

      <div>
        <div className="flex items-start gap-3">
          <input
            id={fieldId('declaration')}
            type="checkbox"
            checked={values.declaration}
            onChange={(e) => setValues((prev) => ({ ...prev, declaration: e.target.checked }))}
            aria-invalid={Boolean(errors.declaration) || undefined}
            aria-describedby={errors.declaration ? `${fieldId('declaration')}-error` : undefined}
            required
            className="mt-1 h-5 w-5 shrink-0 rounded border-slate-400 text-indigo-700 focus:ring-2 focus:ring-indigo-500"
          />
          <label
            htmlFor={fieldId('declaration')}
            className="text-sm leading-relaxed text-slate-700"
          >
            I declare that I have no conflict of interest that would prevent me from reviewing
            impartially, and I will disclose any conflict that arises for a specific manuscript.{' '}
            <span aria-hidden="true" className="text-danger-700">
              *
            </span>
          </label>
        </div>
        {errors.declaration ? (
          <p
            id={`${fieldId('declaration')}-error`}
            className="mt-1 text-xs font-medium text-danger-700"
          >
            {errors.declaration}
          </p>
        ) : null}
      </div>

      {/* Honeypot — hidden from sighted users and skipped by assistive technology and the keyboard. */}
      <div
        aria-hidden="true"
        className="absolute -left-[10000px] top-auto h-px w-px overflow-hidden"
      >
        <label>
          Leave this field empty
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={values.website}
            onChange={set('website')}
          />
        </label>
      </div>

      <Button type="submit" loading={isSubmitting} className="w-full py-3 sm:w-auto sm:px-8">
        {isSubmitting ? 'Sending application…' : 'Send application'}
      </Button>
    </form>
  );
};
