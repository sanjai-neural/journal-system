import React from 'react';
import { Link } from 'react-router-dom';
import { Seo } from '../../components/layout/Seo.js';

/** Shown for an address that matches no page. The server answers the same addresses with a 404 status. */
export const NotFoundPage: React.FC = () => (
  <div className="mx-auto my-16 max-w-lg rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
    <Seo title="Page not found" noindex />
    <h1 className="font-serif text-2xl font-bold text-slate-900">Page not found</h1>
    <p className="mt-2 text-sm leading-relaxed text-slate-700">
      There is no page at this address. It may have moved, or the link may be incomplete.
    </p>
    <div className="mt-6 flex flex-wrap justify-center gap-5">
      <Link to="/" className="font-semibold text-accent-800 underline underline-offset-2">
        Go to the homepage
      </Link>
      <Link to="/archive" className="font-semibold text-accent-800 underline underline-offset-2">
        Browse the archive
      </Link>
    </div>
  </div>
);
