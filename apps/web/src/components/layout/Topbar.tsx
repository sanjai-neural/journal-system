import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  LogOut,
  Menu,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import type { UserRole } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';
import { ConfirmDialog } from '../ui/ConfirmDialog.js';
import { NotificationBell } from './NotificationBell.js';
import { loginPathFor } from '../../utils/portals.js';
import { PORTAL_NAV } from './Sidebar.js';

const ROLE_BADGE: Record<UserRole, { label: string; className: string }> = {
  ADMIN: { label: 'ADMINISTRATOR', className: 'bg-warning-50 text-warning-900 border-warning-300' },
  EVALUATOR: { label: 'EVALUATOR', className: 'bg-success-50 text-success-900 border-success-300' },
  AUTHOR: { label: 'AUTHOR', className: 'bg-accent-50 text-accent-900 border-accent-300' },
};

/** The current page's own menu entry, so the Topbar can show where you are without a full breadcrumb trail. */
const currentSectionLabel = (pathname: string, role: UserRole): string => {
  let best: string | null = null;
  for (const item of PORTAL_NAV[role]) {
    for (const entry of item.children ?? [item]) {
      if (pathname === entry.to || pathname.startsWith(`${entry.to}/`)) {
        if (!best || entry.to.length > best.length) best = entry.label;
      }
    }
  }
  return best ?? 'Dashboard';
};

/**
 * Slim white header for every signed-in page: the current section, notifications, and a profile menu that
 * holds the account controls the old header spelled out as separate buttons (Account Security, Sign Out,
 * Sign Out All).
 */
export const Topbar: React.FC<{ onOpenMenu: () => void }> = ({ onOpenMenu }) => {
  const { user, logout, logoutAll } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointer = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  if (!user) return null;

  const signOut = async (everywhere: boolean) => {
    try {
      setBusy(true);
      if (everywhere) await logoutAll();
      else await logout();
      setConfirmAll(false);
      setMenuOpen(false);
      navigate(loginPathFor(user.role));
    } finally {
      setBusy(false);
    }
  };

  const displayName = user.firstName ? `${user.firstName} ${user.lastName}` : user.email;

  return (
    <>
      <header className="sticky top-0 z-10 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onOpenMenu}
            aria-label="Open menu"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 lg:hidden"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          {/* Not a heading: every page already has its own h1 (PageHeader). This just names where you are. */}
          <p className="truncate text-sm font-semibold text-slate-900">
            {currentSectionLabel(pathname, user.role)}
          </p>
        </div>

        <div className="flex items-center gap-1">
          <NotificationBell />

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="true"
              aria-expanded={menuOpen}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-100"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-white">
                <UserIcon className="h-4 w-4" aria-hidden="true" />
              </span>
              {/* sr-only below sm, not hidden: the button needs an accessible name at every width */}
              <span className="sr-only text-left sm:not-sr-only sm:static sm:block">
                <span className="block text-xs font-semibold leading-none text-slate-900">
                  {displayName}
                </span>
                <span
                  // stays tiny while sr-only (hidden below sm): at this size its clipped box
                  // doesn't trip the page's horizontal-overflow check; it only needs to read at
                  // >=12px once sm:not-sr-only actually shows it
                  className={`mt-1 inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold sm:text-xs ${ROLE_BADGE[user.role].className}`}
                >
                  {ROLE_BADGE[user.role].label}
                </span>
              </span>
              <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
            </button>

            {menuOpen ? (
              <div
                role="region"
                aria-label="Account"
                className="absolute right-0 z-40 mt-2 w-56 rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl"
              >
                <div className="border-b border-slate-100 px-4 py-2 sm:hidden">
                  <p className="text-xs font-semibold text-slate-900">{displayName}</p>
                  <p className="text-xs text-slate-600">{ROLE_BADGE[user.role].label}</p>
                </div>
                <Link
                  to="/account-security"
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center gap-2 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  Account Security
                </Link>
                <button
                  type="button"
                  onClick={() => void signOut(false)}
                  disabled={busy}
                  className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign Out
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setConfirmAll(true);
                  }}
                  disabled={busy}
                  className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-danger-800 hover:bg-danger-50 disabled:opacity-50"
                >
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  Sign Out All
                </button>
              </div>
            ) : null}
          </div>
        </div>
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
