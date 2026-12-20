import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  ChevronDown,
  LogOut,
  Menu,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { UserRole } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';
import { SITE_NAME } from '../../content/siteDetails.js';
import { ConfirmDialog } from '../ui/ConfirmDialog.js';
import { NotificationBell } from './NotificationBell.js';
import { homeFor, loginPathFor } from '../../utils/portals.js';

const ROLE_BADGE: Record<UserRole, { label: string; className: string }> = {
  ADMIN: { label: 'ADMINISTRATOR', className: 'bg-warning-50 text-warning-900 border-warning-300' },
  EVALUATOR: { label: 'EVALUATOR', className: 'bg-success-50 text-success-900 border-success-300' },
  AUTHOR: { label: 'AUTHOR', className: 'bg-accent-50 text-accent-900 border-accent-300' },
};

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

export const Navbar: React.FC = () => {
  const { user, isAuthenticated, logout, logoutAll } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const [menuOpen, setMenuOpen] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const signInButton = useRef<HTMLButtonElement>(null);
  const signInWrapper = useRef<HTMLDivElement>(null);

  // The editorial-office sign-in page shows a bare header: no public navigation, no registration or application links.
  const bareHeader = pathname === '/admin/login' && !isAuthenticated;

  useEffect(() => {
    setMenuOpen(false);
    setSignInOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!signInOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!signInWrapper.current?.contains(event.target as Node)) setSignInOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [signInOpen]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    if (signInOpen) {
      setSignInOpen(false);
      signInButton.current?.focus();
    } else if (menuOpen) {
      setMenuOpen(false);
      menuButton.current?.focus();
    }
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
        className="sticky top-0 z-30 border-b border-slate-200 bg-white shadow-sm"
        onKeyDown={onKeyDown}
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between gap-4">
            <Link to="/" className="group flex items-center gap-2.5 rounded-md">
              <span
                className="rounded-lg bg-slate-900 p-2 text-white transition-colors group-hover:bg-accent-900"
                aria-hidden="true"
              >
                <BookOpen className="h-5 w-5" />
              </span>
              <span className="leading-tight">
                <span className="block font-serif text-base font-bold text-slate-900">
                  {SITE_NAME}
                </span>
                <span className="hidden text-[11px] font-medium uppercase tracking-widest text-slate-600 sm:block">
                  Peer Review &amp; Governance
                </span>
              </span>
            </Link>

            {bareHeader ? null : (
              <>
                {/* Desktop navigation. Signed-in: only shown below the lg breakpoint, where the portal
                    sidebar (PortalLayout's own Dashboard/Submissions/Archive links) is not yet visible. */}
                <nav
                  className={`hidden items-center gap-1 md:flex ${isAuthenticated && user ? 'lg:hidden' : ''}`}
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
                    <>
                      <Link
                        to={{ pathname: '/', hash: '#for-authors' }}
                        className={linkClass({ isActive: false })}
                      >
                        Authors
                      </Link>
                      <NavLink to="/become-an-evaluator" className={linkClass}>
                        Evaluators
                      </NavLink>
                      <NavLink to="/archive" className={linkClass}>
                        Archive
                      </NavLink>
                    </>
                  )}
                </nav>

                {isAuthenticated && user ? (
                  <div>
                    <NotificationBell />
                  </div>
                ) : null}

                <div className="hidden items-center gap-2 md:flex">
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
                      <div className="relative" ref={signInWrapper}>
                        <button
                          ref={signInButton}
                          type="button"
                          aria-expanded={signInOpen}
                          aria-controls="signin-panel"
                          onClick={() => setSignInOpen((open) => !open)}
                          className="inline-flex items-center gap-1 rounded-md px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-100"
                        >
                          Sign in
                          <ChevronDown
                            className={`h-4 w-4 transition-transform ${signInOpen ? 'rotate-180' : ''}`}
                            aria-hidden="true"
                          />
                        </button>
                        {signInOpen ? (
                          <ul
                            id="signin-panel"
                            className="absolute right-0 mt-2 w-56 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg"
                          >
                            <li>
                              <Link
                                to="/author/login"
                                className="block rounded-md px-3 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-100"
                              >
                                Author sign in
                              </Link>
                            </li>
                            <li>
                              <Link
                                to="/evaluator/login"
                                className="block rounded-md px-3 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-100"
                              >
                                Evaluator sign in
                              </Link>
                            </li>
                          </ul>
                        ) : null}
                      </div>
                      <Link
                        to="/author/register"
                        className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-slate-800"
                      >
                        Submit a manuscript
                      </Link>
                    </>
                  )}
                </div>

                {/* Mobile controls */}
                <div className="flex items-center gap-2 md:hidden">
                  <button
                    ref={menuButton}
                    type="button"
                    aria-expanded={menuOpen}
                    aria-controls="mobile-nav"
                    aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                    onClick={() => setMenuOpen((open) => !open)}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-slate-300 text-slate-800 hover:bg-slate-100"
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
            className="border-t border-slate-200 bg-white px-4 pb-4 pt-2 md:hidden"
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
                  <li>
                    <Link
                      to={{ pathname: '/', hash: '#for-authors' }}
                      className={mobileLinkClass({ isActive: false })}
                    >
                      Authors
                    </Link>
                  </li>
                  <li>
                    <NavLink to="/become-an-evaluator" className={mobileLinkClass}>
                      Evaluators
                    </NavLink>
                  </li>
                  <li>
                    <NavLink to="/archive" className={mobileLinkClass}>
                      Archive
                    </NavLink>
                  </li>
                  <li className="space-y-1 border-t border-slate-200 pt-2">
                    <Link to="/author/login" className={mobileLinkClass({ isActive: false })}>
                      Author sign in
                    </Link>
                    <Link to="/evaluator/login" className={mobileLinkClass({ isActive: false })}>
                      Evaluator sign in
                    </Link>
                    <Link
                      to="/author/register"
                      className="mt-2 block rounded-md bg-slate-900 px-3 py-3 text-center text-base font-semibold text-white"
                    >
                      Submit a manuscript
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
