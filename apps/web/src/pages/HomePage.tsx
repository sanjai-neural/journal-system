import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpenCheck,
  ClipboardCheck,
  EyeOff,
  FileCheck2,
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
  'inline-flex items-center justify-center gap-2 rounded-lg bg-white px-6 py-3 text-base font-semibold text-slate-900 shadow-sm hover:bg-indigo-50';
const outlineButton =
  'inline-flex items-center justify-center gap-2 rounded-lg border border-white/60 px-6 py-3 text-base font-semibold text-white hover:bg-white/10';

const STEPS = [
  { title: 'Submit', text: 'Authors upload an original manuscript and an anonymised copy.' },
  { title: 'Editorial screening', text: 'The editors check scope and format before review.' },
  { title: 'Double-blind review', text: 'Two independent evaluators review the anonymised copy.' },
  { title: 'Decision', text: 'The editors weigh both reviews and decide; authors may revise.' },
  { title: 'Publication', text: 'Accepted work is published in the open-access archive.' },
] as const;

const COMMITMENTS = [
  {
    icon: <EyeOff className="h-5 w-5" aria-hidden="true" />,
    title: 'Double-blind by design',
    text: 'Authors never learn who reviewed their work, and evaluators never see who wrote it. Identifying file metadata is removed from the anonymised copy.',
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
        className="rounded-2xl bg-slate-900 px-6 py-12 text-white shadow-sm sm:px-12 sm:py-16"
      >
        <div className="max-w-3xl">
          <p className="text-sm font-semibold uppercase tracking-widest text-indigo-200">
            Double-blind peer review
          </p>
          <h1
            id="home-heading"
            className="mt-3 font-serif text-4xl font-bold leading-tight text-white sm:text-5xl"
          >
            Rigorous peer review, from submission to publication
          </h1>
          <p className="mt-5 text-lg leading-relaxed text-slate-200">
            A scholarly journal where every manuscript is judged anonymously by independent
            evaluators and every editorial decision is recorded.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            {isAuthenticated && user ? (
              <Link to={homeFor(user.role)} className={primaryButton}>
                Go to your dashboard <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </Link>
            ) : (
              <Link to="/author/register" className={primaryButton}>
                Submit a manuscript <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </Link>
            )}
            <Link to="/archive" className={outlineButton}>
              Browse the archive
            </Link>
          </div>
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
            className="flex scroll-mt-24 flex-col rounded-xl border border-slate-200 bg-white p-6 shadow-sm focus:outline-none"
          >
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-indigo-50 text-indigo-800">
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
                className="inline-flex items-center gap-1.5 font-semibold text-indigo-800 underline-offset-2 hover:underline"
              >
                Create an author account <ArrowRight className="h-4 w-4" aria-hidden="true" />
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
            id="for-evaluators"
            tabIndex={-1}
            className="flex scroll-mt-24 flex-col rounded-xl border border-slate-200 bg-white p-6 shadow-sm focus:outline-none"
          >
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-emerald-50 text-emerald-800">
              <ClipboardCheck className="h-6 w-6" aria-hidden="true" />
            </span>
            <h3 className="mt-4 font-serif text-xl font-bold text-slate-900">Evaluators</h3>
            <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-700">
              Review anonymised manuscripts with a structured scorecard. Evaluators join by
              invitation after the editors have reviewed their application.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
              <Link
                to="/become-an-evaluator"
                className="inline-flex items-center gap-1.5 font-semibold text-indigo-800 underline-offset-2 hover:underline"
              >
                Become an evaluator <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              {isAuthenticated ? null : (
                <Link
                  to="/evaluator/login"
                  className="text-sm font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900"
                >
                  Evaluator sign in
                </Link>
              )}
            </div>
          </article>

          <article
            id="for-readers"
            tabIndex={-1}
            className="flex scroll-mt-24 flex-col rounded-xl border border-slate-200 bg-white p-6 shadow-sm focus:outline-none"
          >
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-amber-50 text-amber-900">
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
                className="inline-flex items-center gap-1.5 font-semibold text-indigo-800 underline-offset-2 hover:underline"
              >
                Browse the archive <ArrowRight className="h-4 w-4" aria-hidden="true" />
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
            <li
              key={step.title}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <span
                aria-hidden="true"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white"
              >
                {index + 1}
              </span>
              <h3 className="mt-3 font-semibold text-slate-900">
                <span className="sr-only">Step {index + 1}: </span>
                {step.title}
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-700">{step.text}</p>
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
              className="flex gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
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

      {/* Latest published articles — real data; the section stays out of the way when there is nothing to show */}
      {articles.length > 0 ? (
        <section aria-labelledby="recent-heading" className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 id="recent-heading" className="font-serif text-3xl font-bold text-slate-900">
              Recently published
            </h2>
            <Link
              to="/archive"
              className="font-semibold text-indigo-800 underline underline-offset-2"
            >
              View the whole archive
            </Link>
          </div>
          <ul className="grid gap-5 lg:grid-cols-3">
            {articles.map((article) => (
              <li
                key={article.id}
                className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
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

      <section
        aria-label="Integrity"
        className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700 shadow-sm"
      >
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
        <p>
          Accounts for evaluators and editors are never created by self-registration. Evaluators are
          invited after review of their application, and editorial accounts are provisioned by the
          journal.
        </p>
      </section>
    </div>
  );
};
