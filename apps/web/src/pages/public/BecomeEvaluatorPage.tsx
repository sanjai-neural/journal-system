import React from 'react';
import { Link } from 'react-router-dom';
import { Bell, ClipboardCheck, EyeOff, FileSearch, Lock, Scale, UserCheck } from 'lucide-react';
import { Seo } from '../../components/layout/Seo.js';
import { EvaluatorApplicationForm } from '../../components/public/EvaluatorApplicationForm.js';

/**
 * Every statement on this page describes behaviour the system actually has (double-blind files, the six-criterion
 * scorecard, accept/decline, conflict declarations, private CV storage, invitation-only accounts). Eligibility
 * wording is the editorial office's policy statement and is intentionally general.
 */
const BENEFITS = [
  {
    icon: <EyeOff className="h-5 w-5" aria-hidden="true" />,
    title: 'Properly anonymised manuscripts',
    text: 'You receive a blinded copy with identifying file metadata removed, and you never see who wrote it.',
  },
  {
    icon: <ClipboardCheck className="h-5 w-5" aria-hidden="true" />,
    title: 'A clear, structured scorecard',
    text: 'Score six criteria on a 1–5 scale — originality, technical quality, methodology, results, writing and references — and add your comments.',
  },
  {
    icon: <Lock className="h-5 w-5" aria-hidden="true" />,
    title: 'A confidential line to the editors',
    text: 'Keep remarks for the editors separate from the feedback the authors will read. Authors never learn who you are.',
  },
  {
    icon: <Scale className="h-5 w-5" aria-hidden="true" />,
    title: 'You stay in control',
    text: 'Accept or decline each invitation, and declare a conflict of interest for any manuscript.',
  },
  {
    icon: <Bell className="h-5 w-5" aria-hidden="true" />,
    title: 'Deadlines you can plan around',
    text: 'Every assignment shows its deadline, with a reminder before it falls due.',
  },
] as const;

const ELIGIBILITY = [
  'Research experience in your discipline, typically shown by peer-reviewed publications.',
  'An affiliation with a university, research institute or comparable organisation.',
  'The ability to review impartially, with no conflict of interest in the manuscripts you accept.',
  'Willingness to keep manuscripts confidential and to meet review deadlines.',
] as const;

const PROCESS = [
  { title: 'Apply', text: 'Complete the form below and attach your CV.' },
  {
    title: 'Editorial review',
    text: 'The editors read your profile and CV and decide whether to approve it.',
  },
  {
    title: 'Invitation',
    text: 'If approved, you receive a personal, single-use invitation by e-mail.',
  },
  {
    title: 'Activate and review',
    text: 'Create your password, activate your evaluator account and start reviewing.',
  },
] as const;

const FAQ = [
  {
    q: 'Why can’t I create an evaluator account directly?',
    a: 'To protect the integrity of peer review, evaluator accounts are by invitation only. Applying lets the editors check your expertise first. Submitting this form does not create an account.',
  },
  {
    q: 'Will authors know who I am?',
    a: 'No. Review is double-blind: authors never see reviewer identities, and you never see who wrote the manuscript.',
  },
  {
    q: 'Who can see my CV?',
    a: 'Only the journal’s administrators. It is kept in private storage, never shown to authors or other evaluators, and each time an editor downloads it the event is recorded in the audit log.',
  },
  {
    q: 'What does reviewing involve?',
    a: 'You read an anonymised manuscript, score six criteria from 1 to 5, give a recommendation, and write comments for the authors and, separately, confidential comments for the editors.',
  },
  {
    q: 'Do I have to review every manuscript I am offered?',
    a: 'No. You can decline an invitation, and you can declare a conflict of interest for any specific manuscript.',
  },
  {
    q: 'Which file formats can I upload?',
    a: 'A PDF or Word (.docx) CV of up to 5 MB.',
  },
  {
    q: 'How long until I hear back?',
    a: 'We will e-mail you once the editors have reviewed your application. We do not publish a fixed turnaround time.',
  },
  {
    q: 'Can I apply again if I am not accepted?',
    a: 'Yes. You may submit a new application 90 days after a decision.',
  },
] as const;

const sectionTitle = 'font-serif text-2xl font-bold text-slate-900';

export const BecomeEvaluatorPage: React.FC = () => (
  <article className="mx-auto max-w-4xl space-y-14">
    <Seo title="Become an evaluator" />

    <header className="space-y-4">
      <p className="text-sm font-semibold uppercase tracking-wider text-indigo-800">
        For researchers and reviewers
      </p>
      <h1 className="font-serif text-4xl font-bold leading-tight text-slate-900">
        Become an evaluator
      </h1>
      <p className="max-w-2xl text-lg leading-relaxed text-slate-700">
        Help safeguard the quality of published research. Evaluators review manuscripts under
        double-blind conditions and shape what the journal publishes.
      </p>
      <div className="flex flex-wrap items-center gap-4 pt-2">
        <a
          href="#apply"
          className="inline-flex items-center rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
        >
          Start your application
        </a>
        <p className="text-sm text-slate-600">
          Already invited?{' '}
          <Link
            to="/evaluator/accept-invitation"
            className="font-semibold text-indigo-800 underline underline-offset-2"
          >
            Activate your account
          </Link>{' '}
          or{' '}
          <Link
            to="/evaluator/login"
            className="font-semibold text-indigo-800 underline underline-offset-2"
          >
            sign in
          </Link>
          .
        </p>
      </div>
    </header>

    <section aria-labelledby="benefits-heading" className="space-y-5">
      <h2 id="benefits-heading" className={sectionTitle}>
        What reviewing with us looks like
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {BENEFITS.map((item) => (
          <li
            key={item.title}
            className="flex gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-800">
              {item.icon}
            </span>
            <div>
              <h3 className="font-semibold text-slate-900">{item.title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">{item.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>

    <section aria-labelledby="eligibility-heading" className="space-y-4">
      <h2 id="eligibility-heading" className={sectionTitle}>
        Who can apply
      </h2>
      <p className="text-slate-700">We look for researchers who can offer:</p>
      <ul className="space-y-3">
        {ELIGIBILITY.map((item) => (
          <li key={item} className="flex items-start gap-3 text-slate-700">
            <UserCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </section>

    <section aria-labelledby="process-heading" className="space-y-5">
      <h2 id="process-heading" className={sectionTitle}>
        How it works
      </h2>
      <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {PROCESS.map((step, index) => (
          <li
            key={step.title}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <span
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white"
              aria-hidden="true"
            >
              {index + 1}
            </span>
            <h3 className="mt-3 font-semibold text-slate-900">
              <span className="sr-only">Step {index + 1}: </span>
              {step.title}
            </h3>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">{step.text}</p>
          </li>
        ))}
      </ol>
    </section>

    <section aria-labelledby="faq-heading" className="space-y-4">
      <h2 id="faq-heading" className={sectionTitle}>
        Frequently asked questions
      </h2>
      <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white shadow-sm">
        {FAQ.map((item) => (
          <details key={item.q} className="group p-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2">
              {item.q}
              <span
                aria-hidden="true"
                className="text-xl leading-none text-slate-500 transition-transform group-open:rotate-45"
              >
                +
              </span>
            </summary>
            <p className="mt-3 text-sm leading-relaxed text-slate-700">{item.a}</p>
          </details>
        ))}
      </div>
    </section>

    <section id="apply" aria-labelledby="apply-heading" className="scroll-mt-24 space-y-5">
      <div className="space-y-2">
        <h2 id="apply-heading" className={sectionTitle}>
          Apply now
        </h2>
        <p className="flex items-start gap-2 text-sm leading-relaxed text-slate-600">
          <FileSearch className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          Your details are used only to assess your application and, if approved, to send your
          invitation.
        </p>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <EvaluatorApplicationForm />
      </div>
    </section>
  </article>
);
