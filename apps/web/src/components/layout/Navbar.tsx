import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { BookOpen, Menu, X } from 'lucide-react';
import { BRAND_NAME } from '../../content/siteDetails.js';

// Public (unauthenticated) header only: AppShell renders the Sidebar/Topbar shell, not this, once signed in (stage 4).
const publicLinkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-2 text-sm font-medium transition-colors ${
    isActive ? 'bg-white/15 text-white' : 'text-white/80 hover:bg-white/10 hover:text-white'
  }`;

const publicMobileLinkClass = ({ isActive }: { isActive: boolean }) =>
  `block rounded-md px-3 py-3 text-base font-medium ${
    isActive ? 'bg-white/15 text-white' : 'text-white/85 hover:bg-white/10 hover:text-white'
  }`;

const PUBLIC_NAV: ReadonlyArray<{ to: string; label: string; end?: boolean }> = [
  { to: '/', label: 'Home', end: true },
  { to: '/archive', label: 'Publications' },
  { to: '/guidelines', label: 'Guidelines' },
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
];

export const Navbar: React.FC = () => {
  const { pathname } = useLocation();

  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  // The editorial-office sign-in page shows a bare header: no public navigation, no registration or application links.
  const bareHeader = pathname === '/admin/login';

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || !menuOpen) return;
    setMenuOpen(false);
    menuButton.current?.focus();
  };

  return (
    <header
      className="sticky top-0 z-30 border-b border-navy-800 bg-navy-900"
      onKeyDown={onKeyDown}
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between gap-4">
          <Link to="/" className="group flex items-center gap-2.5 rounded-md">
            <span
              className="rounded-lg bg-white/10 p-2 text-white transition-colors group-hover:bg-white/20"
              aria-hidden="true"
            >
              <BookOpen className="h-5 w-5" />
            </span>
            <span className="leading-tight">
              <span className="block font-serif text-base font-bold text-white">{BRAND_NAME}</span>
              <span className="hidden text-[11px] font-medium uppercase tracking-widest text-white/70 sm:block">
                Peer Review &amp; Governance
              </span>
            </span>
          </Link>

          {bareHeader ? null : (
            <>
              <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary">
                {PUBLIC_NAV.map(({ to, label, end }) => (
                  <NavLink key={to} to={to} end={end} className={publicLinkClass}>
                    {label}
                  </NavLink>
                ))}
              </nav>

              <div className="hidden items-center gap-2 lg:flex">
                <Link
                  to="/login"
                  className="rounded-md px-3 py-2 text-sm font-medium text-white/80 hover:bg-white/10 hover:text-white"
                >
                  Login
                </Link>
                <Link
                  to="/author/register"
                  className="inline-flex h-11 items-center justify-center rounded-lg bg-accent-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-accent-700"
                >
                  Submit manuscript
                </Link>
              </div>

              {/* Mobile controls */}
              <div className="flex items-center gap-2 lg:hidden">
                <button
                  ref={menuButton}
                  type="button"
                  aria-expanded={menuOpen}
                  aria-controls="mobile-nav"
                  aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                  onClick={() => setMenuOpen((open) => !open)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-white/30 text-white hover:bg-white/10"
                >
                  {menuOpen ? (
                    <X className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Menu className="h-5 w-5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {!bareHeader && menuOpen ? (
        <nav
          id="mobile-nav"
          aria-label="Primary"
          className="border-t border-white/10 bg-navy-900 px-4 pb-4 pt-2 lg:hidden"
        >
          <ul className="space-y-1">
            {PUBLIC_NAV.map(({ to, label, end }) => (
              <li key={to}>
                <NavLink to={to} end={end} className={publicMobileLinkClass}>
                  {label}
                </NavLink>
              </li>
            ))}
            <li className="space-y-1 border-t border-white/10 pt-2">
              <Link to="/login" className={publicMobileLinkClass({ isActive: false })}>
                Login
              </Link>
              <Link
                to="/author/register"
                className="mt-2 block rounded-lg bg-accent-600 px-3 py-3 text-center text-base font-semibold text-white"
              >
                Submit manuscript
              </Link>
            </li>
          </ul>
        </nav>
      ) : null}
    </header>
  );
};
