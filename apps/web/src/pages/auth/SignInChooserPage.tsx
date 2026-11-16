import React from 'react';
import { Link } from 'react-router-dom';
import { ClipboardCheck, PenLine } from 'lucide-react';
import { Seo } from '../../components/layout/Seo.js';

const OPTIONS = [
  {
    to: '/author/login',
    title: 'Author',
    text: 'Submit and track manuscripts, respond to reviews.',
    icon: <PenLine className="h-5 w-5" aria-hidden="true" />,
  },
  {
    to: '/evaluator/login',
    title: 'Evaluator',
    text: 'Review the manuscripts assigned to you.',
    icon: <ClipboardCheck className="h-5 w-5" aria-hidden="true" />,
  },
] as const;

/** Neutral entry point for shared links ("Sign in"). Sends people to the sign-in page for their role. */
export const SignInChooserPage: React.FC = () => (
  <section aria-labelledby="chooser-heading" className="mx-auto my-10 w-full max-w-2xl">
    <Seo title="Sign in" />
    <h1 id="chooser-heading" className="text-center font-serif text-2xl font-bold text-slate-900">
      Sign in
    </h1>
    <p className="mt-1 text-center text-sm text-slate-600">
      Choose the portal that matches your role.
    </p>
    <ul className="mt-8 grid gap-4 sm:grid-cols-2">
      {OPTIONS.map((option) => (
        <li key={option.to}>
          <Link
            to={option.to}
            className="flex h-full flex-col gap-2 rounded-xl border border-slate-200 bg-white p-6 shadow-sm transition-colors hover:border-indigo-300 hover:bg-indigo-50/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <span className="inline-flex w-fit rounded-lg bg-slate-900 p-2 text-white">
              {option.icon}
            </span>
            <span className="font-serif text-lg font-bold text-slate-900">
              {option.title} sign in
            </span>
            <span className="text-sm text-slate-600">{option.text}</span>
          </Link>
        </li>
      ))}
    </ul>
  </section>
);
