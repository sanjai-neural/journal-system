import React from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpenCheck,
  ClipboardCheck,
  EyeOff,
  FileCheck2,
  HelpCircle,
  Library,
  Lock,
  PenLine,
  ScrollText,
  ShieldCheck,
} from 'lucide-react';
import { Seo } from '../components/layout/Seo.js';
import { useAuth } from '../context/AuthContext.js';
import { useArchiveSearch } from '../hooks/useArchive.js';
import { formatDate } from '../utils/format.js';
import { homeFor } from '../utils/portals.js';
import { ReviewNotice } from '../components/archive/ReviewNotice.js';

const primaryButton =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-accent-600 px-6 py-3 text-base font-semibold text-white shadow-sm hover:bg-accent-700';
const outlineButton =
  'inline-flex items-center justify-center gap-2 rounded-lg border border-white/60 px-6 py-3 text-base font-semibold text-white hover:bg-white/10';

const STEPS = [
  { title: 'Submit', text: 'Authors upload an original manuscript and an anonymised copy.' },
  { title: 'Editorial screening', text: 'The editors check scope and format before review.' },
  { title: 'Double-blind review', text: 'Two independent reviewers review the anonymised copy.' },
  {
    title: 'Decision',
    text: 'The editors weigh both reviews and decide.',
    outcomes: [
      {
        className: 'bg-success-50 text-success-800 border-success-200',
        label: 'Accept → publication',
      },
      {
        className: 'bg-warning-50 text-warning-900 border-warning-200',
        label: 'Revision requested → back to review',
      },
      {
        className: 'bg-danger-50 text-danger-800 border-danger-200',
        label: 'Reject → process ends',
      },
    ],
  },
  { title: 'Publication', text: 'Accepted work is published in the open-access archive.' },
] as const;

const COMMITMENTS = [
  {
    icon: <EyeOff className="h-5 w-5" aria-hidden="true" />,
    title: 'Double-blind by design',
    text: 'Authors never learn who reviewed their work, and reviewers never see who wrote it. Identifying file metadata is removed from the anonymised copy.',
  },
  {
    icon: <Lock className="h-5 w-5" aria-hidden="true" />,
    title: 'Private manuscript storage',
    text: 'Manuscripts are never publicly reachable. Every download goes through an authorised, audited request.',
  },
  {
    icon: <ScrollText className="h-5 w-5" aria-hidden="true" />,
    title: 'A permanent audit trail',
    text: 'Every submission, assignment, review and editorial decision is written to an append-only record that cannot be edited afterwards.',
  },
  {
    icon: <BookOpenCheck className="h-5 w-5" aria-hidden="true" />,
    title: 'Open access, citable',
    text: 'Published articles are free to read and download, with ready-made BibTeX and APA citations.',
  },
] as const;

const GUIDELINES_HIGHLIGHTS = [
  'PDF or Word (.docx), up to 25 MB, plus a separate anonymised copy for reviewers.',
  'An abstract of 150–350 words and 3–10 keywords.',
  'Every co-author named, with one marked as the corresponding author.',
] as const;

const FAQS = [
  {
    q: 'Is there a fee to submit or publish?',
    a: 'Submitting is free. If a journal charges a publication fee, you see the amount before you submit, and you pay only after your paper is accepted.',
  },
  {
    q: 'Who reviews my paper, and can I see who they are?',
    a: 'Two independent reviewers, invited by the editors. Review is double-blind: you are never told who they are, and they are never told who you are.',
  },
  {
    q: 'What happens if I am asked to revise?',
    a: 'Your revision becomes a new version of the paper, reviewed on its own; nothing you submitted before is overwritten.',
  },
  {
    q: 'How do I become a reviewer?',
    a: 'Apply through "Become a reviewer". Reviewer accounts are never self-registered — the editors review applications and send an invitation.',
  },
  {
    q: 'Is published research free to read?',
    a: 'Yes. Every published article is open access, free to read and download, with a ready-made citation.',
  },
] as const;

export const HomePage: React.FC = () => {
  const { user, isAuthenticated } = useAuth();
  const { data: recent } = useArchiveSearch({ sort: 'newest', pageSize: 3 });
  const articles = recent?.items ?? [];

  return (
    <div className="space-y-16">
      <Seo title="Rigorous double-blind peer review" />

      {/* Hero */}
      <section
        aria-labelledby="home-heading"
        className="overflow-hidden rounded-2xl bg-navy-900 px-6 py-12 text-white shadow-sm sm:px-12 sm:py-16"
      >
        <div className="flex flex-col items-center gap-10 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <h1
              id="home-heading"
              className="mt-3 font-serif text-4xl font-bold leading-tight text-white sm:text-5xl"
            >
              Rigorous peer review, from submission to publication
            </h1>
            <p className="mt-5 text-lg leading-relaxed text-slate-200">
              A scholarly journal where every manuscript is judged anonymously by independent
              reviewers and every editorial decision is recorded.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              {isAuthenticated && user ? (
                <Link to={homeFor(user.role)} className={primaryButton}>
                  Go to your dashboard
                </Link>
              ) : (
                <Link to="/author/register" className={primaryButton}>
                  Submit a manuscript
                </Link>
              )}
              <Link to="/archive" className={outlineButton}>
                Browse the archive
              </Link>
            </div>
          </div>
          <HeroIllustration />
        </div>
      </section>

      {/* Three audiences */}
      <section aria-labelledby="audiences-heading" className="space-y-6">
        <div className="max-w-2xl">
          <h2 id="audiences-heading" className="font-serif text-3xl font-bold text-slate-900">
            Choose your path
          </h2>
          <p className="mt-2 text-slate-700">
            Whether you write, review or read, there is a place for you.
          </p>
        </div>
        <div className="grid gap-5 lg:grid-cols-3">
          <article
            id="for-authors"
            tabIndex={-1}
            className="flex scroll-mt-24 flex-col rounded-xl border border-slate-200 bg-white p-6 focus:outline-none"
          >
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-accent-50 text-accent-800">
              <PenLine className="h-6 w-6" aria-hidden="true" />
            </span>
            <h3 className="mt-4 font-serif text-xl font-bold text-slate-900">Authors</h3>
            <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-700">
              Submit your manuscript with its co-authors, follow its progress, read anonymised
              reviewer feedback and submit revisions.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
              <Link
                to="/author/register"
                className="inline-flex items-center gap-1.5 font-semibold text-accent-700 underline-offset-2 hover:underline"
              >
                Create an author account
              </Link>
              {isAuthenticated ? null : (
                <Link
                  to="/author/login"
                  className="text-sm font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900"
                >
                  Author sign in
                </Link>
              )}
            </div>
          </article>

          <article
            id="for-reviewers"
            tabIndex={-1}
            className="flex scroll-mt-24 flex-col rounded-xl border border-slate-200 bg-white p-6 focus:outline-none"
          >
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-success-50 text-success-800">
              <ClipboardCheck className="h-6 w-6" aria-hidden="true" />
            </span>
            <h3 className="mt-4 font-serif text-xl font-bold text-slate-900">Reviewers</h3>
            <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-700">
              Review anonymised manuscripts with a structured scorecard. Reviewers join by
              invitation after the editors have reviewed their application.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
              <Link
                to="/become-an-evaluator"
                className="inline-flex items-center gap-1.5 font-semibold text-accent-700 underline-offset-2 hover:underline"
              >
                Become a reviewer
              </Link>
              {isAuthenticated ? null : (
                <Link
                  to="/evaluator/login"
                  className="text-sm font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900"
                >
                  Reviewer sign in
                </Link>
              )}
            </div>
          </article>

          <article
            id="for-readers"
            tabIndex={-1}
            className="flex scroll-mt-24 flex-col rounded-xl border border-slate-200 bg-white p-6 focus:outline-none"
          >
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-warning-50 text-warning-900">
              <Library className="h-6 w-6" aria-hidden="true" />
            </span>
            <h3 className="mt-4 font-serif text-xl font-bold text-slate-900">Readers</h3>
            <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-700">
              Search and read published articles for free, download the PDF and copy a ready-made
              citation. No account is needed.
            </p>
            <div className="mt-5">
              <Link
                to="/archive"
                className="inline-flex items-center gap-1.5 font-semibold text-accent-700 underline-offset-2 hover:underline"
              >
                Browse the archive
              </Link>
            </div>
          </article>
        </div>
      </section>

      {/* How it works */}
      <section aria-labelledby="process-heading" className="space-y-6">
        <h2 id="process-heading" className="font-serif text-3xl font-bold text-slate-900">
          How peer review works here
        </h2>
        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {STEPS.map((step, index) => (
            <li key={step.title} className="rounded-xl border border-slate-200 bg-white p-5">
              <span
                aria-hidden="true"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-navy-900 text-sm font-bold text-white"
              >
                {index + 1}
              </span>
              <h3 className="mt-3 font-semibold text-slate-900">
                <span className="sr-only">Step {index + 1}: </span>
                {step.title}
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-700">{step.text}</p>
              {'outcomes' in step ? (
                <ul className="mt-3 flex flex-col gap-1.5">
                  {step.outcomes.map((outcome) => (
                    <li key={outcome.label}>
                      <span
                        className={`inline-block rounded-md border px-2 py-0.5 text-xs font-medium ${outcome.className}`}
                      >
                        {outcome.label}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>
      </section>

      {/* Commitments */}
      <section aria-labelledby="commitments-heading" className="space-y-6">
        <h2 id="commitments-heading" className="font-serif text-3xl font-bold text-slate-900">
          Our commitments
        </h2>
        <ul className="grid gap-5 sm:grid-cols-2">
          {COMMITMENTS.map((item) => (
            <li
              key={item.title}
              className="flex gap-4 rounded-xl border border-slate-200 bg-white p-5"
            >
              <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-800">
                {item.icon}
              </span>
              <div>
                <h3 className="font-semibold text-slate-900">{item.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-700">{item.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* Guidelines summary */}
      <section
        aria-labelledby="guidelines-heading"
        className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8"
      >
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h2 id="guidelines-heading" className="font-serif text-3xl font-bold text-slate-900">
              Before you submit
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-700">
              A short checklist of what every submission needs.
            </p>
          </div>
          <Link
            to="/guidelines"
            className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-accent-700 underline-offset-2 hover:underline"
          >
            Read the full guidelines
          </Link>
        </div>
        <ul className="mt-6 grid gap-3 sm:grid-cols-3">
          {GUIDELINES_HIGHLIGHTS.map((item) => (
            <li
              key={item}
              className="flex items-start gap-2 rounded-lg bg-slate-50 p-4 text-sm leading-relaxed text-slate-700"
            >
              <FileCheck2 className="mt-0.5 h-4 w-4 shrink-0 text-accent-700" aria-hidden="true" />
              {item}
            </li>
          ))}
        </ul>
      </section>

      {/* Latest published articles — real data; the section stays out of the way when there is nothing to show */}
      {articles.length > 0 ? (
        <section aria-labelledby="recent-heading" className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 id="recent-heading" className="font-serif text-3xl font-bold text-slate-900">
              Recently published
            </h2>
            <Link
              to="/archive"
              className="font-semibold text-accent-700 underline underline-offset-2"
            >
              View the whole archive
            </Link>
          </div>
          <ul className="grid gap-5 lg:grid-cols-3">
            {articles.map((article) => (
              <li
                key={article.id}
                className="flex flex-col rounded-xl border border-slate-200 bg-white p-5"
              >
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  <FileCheck2 className="h-4 w-4" aria-hidden="true" />{' '}
                  {article.volume === null
                    ? 'Online First'
                    : `Volume ${article.volume}, Issue ${article.issue}`}
                </p>
                <h3 className="mt-2 font-serif text-lg font-bold leading-snug text-slate-900">
                  <Link to={`/archive/${article.id}`} className="hover:underline">
                    {article.title}
                  </Link>
                </h3>
                <p className="mt-2 text-sm text-slate-700">
                  {article.authors.map((a) => a.name).join(', ')}
                </p>
                <div className="mt-2 empty:hidden">
                  <ReviewNotice notice={article.reviewNotice} />
                </div>
                <p className="mt-auto pt-3 text-xs text-slate-600">
                  Published {formatDate(article.publishedAt)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Questions and answers */}
      <section aria-labelledby="faq-heading" className="space-y-6">
        <h2
          id="faq-heading"
          className="flex items-center gap-2 font-serif text-3xl font-bold text-slate-900"
        >
          <HelpCircle className="h-7 w-7 text-accent-700" aria-hidden="true" />
          Questions and answers
        </h2>
        <dl className="grid gap-5 sm:grid-cols-2">
          {FAQS.map((item) => (
            <div key={item.q} className="rounded-xl border border-slate-200 bg-white p-5">
              <dt className="font-semibold text-slate-900">{item.q}</dt>
              <dd className="mt-1.5 text-sm leading-relaxed text-slate-700">{item.a}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section
        aria-label="Integrity"
        className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700"
      >
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-success-700" aria-hidden="true" />
        <p>
          Accounts for reviewers and editors are never created by self-registration. Reviewers are
          invited after review of their application, and editorial accounts are provisioned by the
          journal.
        </p>
      </section>

      {/* Closing call to action */}
      <section
        aria-labelledby="cta-heading"
        className="flex flex-col items-center gap-5 rounded-2xl bg-navy-900 px-6 py-10 text-center text-white sm:px-12"
      >
        <h2 id="cta-heading" className="font-serif text-2xl font-bold text-white sm:text-3xl">
          Ready to take the next step?
        </h2>
        <div className="flex flex-col gap-3 sm:flex-row">
          {isAuthenticated && user ? (
            <Link to={homeFor(user.role)} className={primaryButton}>
              Go to your dashboard
            </Link>
          ) : (
            <Link to="/author/register" className={primaryButton}>
              Submit a manuscript
            </Link>
          )}
          <Link to="/archive" className={outlineButton}>
            Browse published research
          </Link>
        </div>
      </section>
    </div>
  );
};

/** Purely decorative — an abstract document-and-review motif in the hero. Hidden from assistive technology. */
const HeroIllustration: React.FC = () => (
  <svg
    viewBox="0 0 220 200"
    className="hidden h-auto w-56 shrink-0 lg:block xl:w-64"
    aria-hidden="true"
  >
    <rect x="18" y="16" width="120" height="156" rx="10" className="fill-white/10" />
    <rect x="18" y="16" width="120" height="156" rx="10" className="fill-none stroke-white/25" />
    <rect x="38" y="42" width="80" height="8" rx="4" className="fill-white/40" />
    <rect x="38" y="62" width="80" height="6" rx="3" className="fill-white/25" />
    <rect x="38" y="78" width="60" height="6" rx="3" className="fill-white/25" />
    <rect x="38" y="94" width="80" height="6" rx="3" className="fill-white/25" />
    <rect x="38" y="110" width="50" height="6" rx="3" className="fill-white/25" />
    <circle cx="156" cy="130" r="46" className="fill-accent-600" />
    <path
      d="M138 130l12 12 28-28"
      fill="none"
      stroke="#fff"
      strokeWidth="7"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="182" cy="46" r="16" className="fill-info-400/70" />
  </svg>
);
