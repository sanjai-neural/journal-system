import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  LogOut,
  Menu,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { UserRole } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';
import { BRAND_NAME } from '../../content/siteDetails.js';
import { ConfirmDialog } from '../ui/ConfirmDialog.js';
import { NotificationBell } from './NotificationBell.js';
import { homeFor, loginPathFor } from '../../utils/portals.js';

const ROLE_BADGE: Record<UserRole, { label: string; className: string }> = {
  ADMIN: { label: 'ADMINISTRATOR', className: 'bg-warning-50 text-warning-900 border-warning-300' },
  EVALUATOR: { label: 'EVALUATOR', className: 'bg-success-50 text-success-900 border-success-300' },
  AUTHOR: { label: 'AUTHOR', className: 'bg-accent-50 text-accent-900 border-accent-300' },
};

// Signed-in (authenticated) header: unchanged white chrome, pending the portal shell (stage 4).
const linkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-2 text-sm font-medium transition-colors ${
    isActive
      ? 'bg-slate-100 text-slate-900'
      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
  }`;

const mobileLinkClass = ({ isActive }: { isActive: boolean }) =>
  `block rounded-md px-3 py-3 text-base font-medium ${
    isActive ? 'bg-slate-100 text-slate-900' : 'text-slate-800 hover:bg-slate-100'
  }`;

// Public (unauthenticated) header: the brief's navy frame (docs/ui/REDESIGN_PLAN.md stage 3).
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
  const { user, isAuthenticated, logout, logoutAll } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  // The editorial-office sign-in page shows a bare header: no public navigation, no registration or application links.
  const bareHeader = pathname === '/admin/login' && !isAuthenticated;

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || !menuOpen) return;
    setMenuOpen(false);
    menuButton.current?.focus();
  };

  const signOut = async (everywhere: boolean) => {
    const destination = user ? loginPathFor(user.role) : '/login';
    try {
      setBusy(true);
      if (everywhere) await logoutAll();
      else await logout();
      setConfirmAll(false);
      navigate(destination);
    } finally {
      setBusy(false);
    }
  };

  const displayName = user
    ? user.firstName
      ? `${user.firstName} ${user.lastName}`
      : user.email
    : '';

  return (
    <>
      <header
        className={`sticky top-0 z-30 border-b ${
          isAuthenticated ? 'border-slate-200 bg-white shadow-sm' : 'border-navy-800 bg-navy-900'
        }`}
        onKeyDown={onKeyDown}
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between gap-4">
            <Link to="/" className="group flex items-center gap-2.5 rounded-md">
              <span
                className={`rounded-lg p-2 transition-colors ${
                  isAuthenticated
                    ? 'bg-slate-900 text-white group-hover:bg-accent-900'
                    : 'bg-white/10 text-white group-hover:bg-white/20'
                }`}
                aria-hidden="true"
              >
                <BookOpen className="h-5 w-5" />
              </span>
              <span className="leading-tight">
                <span
                  className={`block font-serif text-base font-bold ${isAuthenticated ? 'text-slate-900' : 'text-white'}`}
                >
                  {BRAND_NAME}
                </span>
                <span
                  className={`hidden text-[11px] font-medium uppercase tracking-widest sm:block ${
                    isAuthenticated ? 'text-slate-600' : 'text-white/70'
                  }`}
                >
                  Peer Review &amp; Governance
                </span>
              </span>
            </Link>

            {bareHeader ? null : (
              <>
                {/* Desktop navigation. Signed-in: only shown below the lg breakpoint, where the portal
                    sidebar (PortalLayout's own Dashboard/Submissions/Archive links) is not yet visible. */}
                <nav
                  className={`hidden items-center gap-1 ${isAuthenticated && user ? 'md:flex lg:hidden' : 'lg:flex'}`}
                  aria-label="Primary"
                >
                  {isAuthenticated && user ? (
                    <>
                      <NavLink to={homeFor(user.role)} end className={linkClass}>
                        Dashboard
                      </NavLink>
                      {user.role === 'AUTHOR' ? (
                        <NavLink to="/author/papers" className={linkClass}>
                          Submissions
                        </NavLink>
                      ) : null}
                      <NavLink to="/archive" className={linkClass}>
                        Archive
                      </NavLink>
                    </>
                  ) : (
                    PUBLIC_NAV.map(({ to, label, end }) => (
                      <NavLink key={to} to={to} end={end} className={publicLinkClass}>
                        {label}
                      </NavLink>
                    ))
                  )}
                </nav>

                {isAuthenticated && user ? (
                  <div>
                    <NotificationBell />
                  </div>
                ) : null}

                <div
                  className={`hidden items-center gap-2 ${isAuthenticated && user ? 'md:flex' : 'lg:flex'}`}
                >
                  {isAuthenticated && user ? (
                    <>
                      <div className="flex items-center gap-2.5 pl-2">
                        <UserIcon className="h-4 w-4 text-slate-500" aria-hidden="true" />
                        <div className="hidden text-left lg:block">
                          <div className="text-xs font-semibold leading-none text-slate-900">
                            {displayName}
                          </div>
                          <div className="max-w-[150px] truncate text-[11px] text-slate-600">
                            {user.email}
                          </div>
                        </div>
                        <span
                          className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${ROLE_BADGE[user.role].className}`}
                        >
                          {ROLE_BADGE[user.role].label}
                        </span>
                      </div>
                      <Link
                        to="/account-security"
                        aria-label="Account Security"
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="hidden xl:inline">Account Security</span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => void signOut(false)}
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                      >
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Sign Out</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmAll(true)}
                        disabled={busy}
                        aria-label="Sign Out All"
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-danger-300 px-2.5 py-1.5 text-xs font-medium text-danger-800 hover:bg-danger-50 disabled:opacity-50"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="hidden xl:inline">Sign Out All</span>
                      </button>
                    </>
                  ) : (
                    <>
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
                    </>
                  )}
                </div>

                {/* Mobile controls */}
                <div
                  className={`flex items-center gap-2 ${isAuthenticated && user ? 'md:hidden' : 'lg:hidden'}`}
                >
                  <button
                    ref={menuButton}
                    type="button"
                    aria-expanded={menuOpen}
                    aria-controls="mobile-nav"
                    aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                    onClick={() => setMenuOpen((open) => !open)}
                    className={`inline-flex h-11 w-11 items-center justify-center rounded-md border ${
                      isAuthenticated
                        ? 'border-slate-300 text-slate-800 hover:bg-slate-100'
                        : 'border-white/30 text-white hover:bg-white/10'
                    }`}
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
            className={`border-t px-4 pb-4 pt-2 ${isAuthenticated && user ? 'md:hidden' : 'lg:hidden'} ${
              isAuthenticated ? 'border-slate-200 bg-white' : 'border-white/10 bg-navy-900'
            }`}
          >
            <ul className="space-y-1">
              {isAuthenticated && user ? (
                <>
                  <li>
                    <NavLink to={homeFor(user.role)} end className={mobileLinkClass}>
                      Dashboard
                    </NavLink>
                  </li>
                  {user.role === 'AUTHOR' ? (
                    <li>
                      <NavLink to="/author/papers" className={mobileLinkClass}>
                        Submissions
                      </NavLink>
                    </li>
                  ) : null}
                  <li>
                    <NavLink to="/archive" className={mobileLinkClass}>
                      Archive
                    </NavLink>
                  </li>
                  <li className="border-t border-slate-200 pt-2">
                    <p className="px-3 pb-1 text-sm text-slate-700">
                      {displayName} · {ROLE_BADGE[user.role].label}
                    </p>
                    <Link
                      to="/account-security"
                      onClick={() => setMenuOpen(false)}
                      className="block w-full rounded-md px-3 py-3 text-left text-base font-medium text-slate-800 hover:bg-slate-100"
                    >
                      Account Security
                    </Link>
                    <button
                      type="button"
                      onClick={() => void signOut(false)}
                      disabled={busy}
                      className="block w-full rounded-md px-3 py-3 text-left text-base font-medium text-slate-800 hover:bg-slate-100"
                    >
                      Sign Out
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setConfirmAll(true);
                      }}
                      disabled={busy}
                      className="block w-full rounded-md px-3 py-3 text-left text-base font-medium text-danger-800 hover:bg-danger-50"
                    >
                      Sign Out All devices
                    </button>
                  </li>
                </>
              ) : (
                <>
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
                </>
              )}
            </ul>
          </nav>
        ) : null}
      </header>

      <ConfirmDialog
        open={confirmAll}
        title="Sign out of every device?"
        tone="danger"
        confirmLabel="Sign Out All Devices"
        loading={busy}
        onCancel={() => setConfirmAll(false)}
        onConfirm={() => void signOut(true)}
        message={
          <>
            This ends <strong>all active sessions on all devices</strong> linked to your account.
            You will need to sign in again everywhere.
          </>
        }
      />
    </>
  );
};
