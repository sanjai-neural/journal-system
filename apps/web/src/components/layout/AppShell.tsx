import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Navbar } from './Navbar.js';
import { Sidebar } from './Sidebar.js';
import { Topbar } from './Topbar.js';
import { useAuth } from '../../context/AuthContext.js';
import { SITE_NAME } from '../../content/siteDetails.js';

interface AppShellProps {
  children: React.ReactNode;
}

const FOOTER_GROUPS = [
  {
    title: 'Readers',
    links: [{ to: '/archive', label: 'Browse the archive' }],
  },
  {
    title: 'Authors',
    links: [
      { to: '/author/register', label: 'Create an author account' },
      { to: '/author/login', label: 'Author sign in' },
    ],
  },
  {
    title: 'Evaluators',
    links: [
      { to: '/become-an-evaluator', label: 'Become an evaluator' },
      { to: '/evaluator/login', label: 'Evaluator sign in' },
    ],
  },
  {
    title: 'The journal',
    links: [
      { to: '/about', label: 'About' },
      { to: '/guidelines', label: 'Publishing guidelines' },
      { to: '/contact', label: 'Contact' },
      { to: '/privacy', label: 'Privacy policy' },
    ],
  },
] as const;

/**
 * Page chrome shared by every route: a skip link, the header, the main landmark and a footer made only of real links.
 * On client-side navigation, focus moves to the main region (so keyboard and screen-reader users are not left on the
 * link they just activated) and the page scrolls to the top or to the requested #section.
 */
export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const { pathname, hash } = useLocation();
  const { isAuthenticated } = useAuth();
  const previousPath = useRef(pathname);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // children (the page) must never sit inside the isAuthenticated-conditional branch below: a page
  // that is mid-flight when auth status resolves (e.g. verifying an e-mail token right after
  // registration) would otherwise be unmounted and remounted, losing its state and re-reading
  // one-time inputs (like a verification token already stripped from the URL) as if for the first time.
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (hash) {
      const target = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (target) {
        target.scrollIntoView();
        target.focus({ preventScroll: true });
        return;
      }
    }
    window.scrollTo(0, 0);
    // Only a real client-side navigation moves focus; the initial load (and StrictMode's repeat of the effect) must not.
    if (previousPath.current !== pathname) {
      previousPath.current = pathname;
      document.getElementById('main-content')?.focus({ preventScroll: true });
    }
  }, [pathname, hash]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-800">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-slate-900 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      <div className="flex min-h-screen flex-1">
        {isAuthenticated ? (
          <Sidebar open={drawerOpen} onClose={() => setDrawerOpen(false)} />
        ) : null}

        <div
          className={
            isAuthenticated
              ? 'flex min-w-0 flex-1 flex-col lg:pl-64'
              : 'flex w-full flex-1 flex-col'
          }
        >
          {isAuthenticated ? <Topbar onOpenMenu={() => setDrawerOpen(true)} /> : <Navbar />}

          <main
            id="main-content"
            tabIndex={-1}
            className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 focus:outline-none sm:px-6 lg:px-8"
          >
            {children}
          </main>

          <footer className="mt-auto border-t border-slate-200 bg-white">
            {isAuthenticated ? (
              <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-slate-600 sm:px-6 lg:px-8">
                <p>
                  &copy; {new Date().getFullYear()} {SITE_NAME}.
                </p>
                <div className="flex flex-wrap gap-4">
                  {[
                    { to: '/archive', label: 'Public Archive' },
                    { to: '/contact', label: 'Contact' },
                    { to: '/privacy', label: 'Privacy policy' },
                  ].map((link) => (
                    <Link
                      key={link.to}
                      to={link.to}
                      className="font-medium text-slate-700 hover:text-slate-900 hover:underline"
                    >
                      {link.label}
                    </Link>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
                {pathname === '/admin/login' ? null : (
                  <nav aria-label="Footer" className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
                    {FOOTER_GROUPS.map((group) => (
                      <div key={group.title}>
                        <h2 className="text-sm font-semibold text-slate-900">{group.title}</h2>
                        <ul className="mt-3 space-y-2">
                          {group.links.map((link) => (
                            <li key={link.to}>
                              <Link
                                to={link.to}
                                className="text-sm text-slate-700 underline-offset-2 hover:text-slate-900 hover:underline"
                              >
                                {link.label}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </nav>
                )}
                <p
                  className={`text-xs leading-relaxed text-slate-600 ${pathname === '/admin/login' ? '' : 'mt-10 border-t border-slate-200 pt-6'}`}
                >
                  &copy; {new Date().getFullYear()} {SITE_NAME}. All rights reserved. Peer review is
                  governed by double-blind confidentiality.
                </p>
              </div>
            )}
          </footer>
        </div>
      </div>
    </div>
  );
};
