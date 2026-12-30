import React, { useEffect, useId, useRef } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  ClipboardList,
  FilePlus,
  FileText,
  Globe,
  History,
  IndianRupee,
  KeyRound,
  LayoutDashboard,
  Library,
  ScrollText,
  UserCircle,
  UserCog,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { UserRole } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';
import { useApplicationQueue } from '../../hooks/useApplications.js';
import { STAGE_COUNTS_KEY, useStageCounts } from '../../hooks/useAdmin.js';
import { SUBMISSION_PAGE_LIST } from '../admin/submissions/pages.js';
import { BRAND_NAME } from '../../content/siteDetails.js';
import type { StageCountsDTO } from '@journal/shared-types';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
  /** Rendered after the label (e.g. a live count). */
  badge?: React.ReactNode;
  /** A heading with its own links beneath it; the heading itself is not a link. */
  children?: NavItem[];
}

const icon = (node: React.ReactNode) => node;

/** Live count of evaluator applications waiting for a decision (real data, refreshed every minute). */
const PendingApplicationsBadge: React.FC = () => {
  const { data } = useApplicationQueue({ status: 'PENDING', pageSize: 1 }, 60);
  const pending = data?.data.counts.PENDING ?? 0;
  if (pending === 0) return null;
  return (
    <span className="ml-auto rounded-full bg-warning-100 px-2 py-0.5 text-xs font-bold text-warning-900">
      {pending}
      <span className="sr-only"> pending</span>
    </span>
  );
};

/** The live total of one Submissions page. All four badges share one lightweight request. */
const StageCountBadge: React.FC<{ countKey: keyof StageCountsDTO }> = ({ countKey }) => {
  const { data } = useStageCounts();
  if (!data) return null;
  return (
    <span
      data-count={countKey}
      // opaque, not translucent: the active item's own blue background would otherwise show through
      // and drop a white badge below AA contrast
      className="ml-auto min-w-[1.5rem] rounded-full bg-white/90 px-1.5 text-center text-xs font-bold leading-4 text-navy-900"
    >
      {data[countKey]}
      <span className="sr-only"> {data[countKey] === 1 ? 'paper' : 'papers'}</span>
    </span>
  );
};

export const PORTAL_NAV: Record<UserRole, NavItem[]> = {
  ADMIN: [
    {
      to: '/admin',
      label: 'Dashboard',
      icon: icon(<LayoutDashboard className="h-4 w-4" />),
      end: true,
    },
    {
      to: '/admin/papers',
      label: 'Submissions',
      icon: icon(<FileText className="h-4 w-4" />),
      children: SUBMISSION_PAGE_LIST.map((page) => ({
        to: page.path,
        label: page.title,
        icon: null,
        end: true, // one active item: a paper's own page marks only the group
        badge: <StageCountBadge countKey={page.countKey} />,
      })),
    },
    { to: '/admin/evaluators', label: 'Reviewers', icon: icon(<Users className="h-4 w-4" />) },
    {
      to: '/admin/applications',
      label: 'Applications',
      icon: icon(<UserPlus className="h-4 w-4" />),
      badge: <PendingApplicationsBadge />,
    },
    { to: '/admin/production', label: 'Production', icon: icon(<BookOpen className="h-4 w-4" />) },
    { to: '/admin/payments', label: 'Payments', icon: icon(<IndianRupee className="h-4 w-4" />) },
    {
      to: '/admin/archive',
      label: 'Archive Settings',
      icon: icon(<Library className="h-4 w-4" />),
      children: [
        { to: '/admin/archive/settings', label: 'Journal details', icon: null },
        // stays marked while one issue is open
        { to: '/admin/archive/issues', label: 'Volumes & issues', icon: null },
        { to: '/admin/archive/unassigned', label: 'Unassigned papers', icon: null },
      ],
    },
    {
      to: '/admin/conferences',
      label: 'Conferences',
      icon: icon(<CalendarDays className="h-4 w-4" />),
    },
    {
      to: '/admin/journals',
      label: 'Journals',
      icon: icon(<Library className="h-4 w-4" />),
    },
    { to: '/admin/audit-logs', label: 'Audit Log', icon: icon(<ScrollText className="h-4 w-4" />) },
    { to: '/admin/analytics', label: 'Analytics', icon: icon(<BarChart3 className="h-4 w-4" />) },
    { to: '/admin/users', label: 'Users', icon: icon(<UserCog className="h-4 w-4" />) },
    { to: '/admin/security', label: 'Security', icon: icon(<KeyRound className="h-4 w-4" />) },
    { to: '/archive', label: 'Public Archive', icon: icon(<Globe className="h-4 w-4" />) },
  ],
  EVALUATOR: [
    {
      to: '/evaluator',
      label: 'Dashboard',
      icon: icon(<BarChart3 className="h-4 w-4" />),
      end: true,
    },
    {
      to: '/evaluator/assignments',
      label: 'My Assignments',
      icon: icon(<ClipboardList className="h-4 w-4" />),
    },
    {
      to: '/evaluator/history',
      label: 'Review history',
      icon: icon(<History className="h-4 w-4" />),
    },
    {
      to: '/evaluator/profile',
      label: 'Profile & availability',
      icon: icon(<UserCog className="h-4 w-4" />),
    },
    { to: '/archive', label: 'Public Archive', icon: icon(<Globe className="h-4 w-4" />) },
  ],
  AUTHOR: [
    {
      to: '/author',
      label: 'Dashboard',
      icon: icon(<LayoutDashboard className="h-4 w-4" />),
      end: true,
    },
    {
      to: '/author/papers',
      label: 'My Submissions',
      icon: icon(<FileText className="h-4 w-4" />),
      end: true,
    },
    {
      to: '/author/submit/journal',
      label: 'Submit to a Journal',
      icon: icon(<FilePlus className="h-4 w-4" />),
    },
    {
      to: '/author/submit/conference',
      label: 'Submit to a Conference',
      icon: icon(<FilePlus className="h-4 w-4" />),
    },
    { to: '/author/profile', label: 'Profile', icon: icon(<UserCircle className="h-4 w-4" />) },
    { to: '/archive', label: 'Public Archive', icon: icon(<Globe className="h-4 w-4" />) },
  ],
};

/**
 * Top-level section headers for the admin menu only (rendering concern, not a data shape): `PORTAL_NAV.ADMIN`
 * itself stays a flat list, as submissionPages.test.ts and archiveLogic.test.ts expect by searching it directly.
 * Author and Evaluator keep their short, flat menus with no sections.
 */
const ADMIN_SECTIONS: ReadonlyArray<{ label: string; items: string[] }> = [
  { label: 'Overview', items: ['/admin'] },
  { label: 'Editorial', items: ['/admin/papers', '/admin/evaluators', '/admin/applications'] },
  {
    label: 'Publishing',
    items: ['/admin/production', '/admin/conferences', '/admin/journals', '/archive'],
  },
  {
    label: 'Management',
    items: ['/admin/payments', '/admin/archive', '/admin/users', '/admin/analytics'],
  },
  { label: 'System', items: ['/admin/audit-logs', '/admin/security'] },
];

const NavItemLink: React.FC<{ item: NavItem }> = ({ item }) => (
  <NavLink
    to={item.to}
    end={item.end}
    className={({ isActive }) =>
      `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
        isActive ? 'bg-accent-600 text-white' : 'text-white/80 hover:bg-white/10 hover:text-white'
      }`
    }
  >
    {item.icon}
    {item.label}
    {item.badge}
  </NavLink>
);

/** A heading with its links indented beneath it. The heading is emphasised anywhere inside the group. */
const NavGroup: React.FC<{ item: NavItem }> = ({ item }) => {
  const headingId = useId();
  const { pathname } = useLocation();
  const inside = pathname === item.to || pathname.startsWith(`${item.to}/`);
  return (
    <div role="group" aria-labelledby={headingId}>
      <p
        id={headingId}
        data-group-active={inside || undefined}
        className={`flex items-center gap-2.5 px-3 py-2 text-sm font-bold ${
          inside ? 'text-white' : 'text-white/80'
        }`}
      >
        {item.icon}
        {item.label}
      </p>
      <ul className="ml-5 space-y-0.5 border-l border-white/15 pl-2">
        {item.children?.map((child) => (
          <li key={child.to}>
            <NavItemLink item={child} />
          </li>
        ))}
      </ul>
    </div>
  );
};

const SectionHeading: React.FC<{ label: string }> = ({ label }) => (
  <p className="mb-1 mt-5 px-3 text-xs font-bold uppercase tracking-wider text-white/70 first:mt-0">
    {label}
  </p>
);

const NavList: React.FC<{ items: NavItem[] }> = ({ items }) => (
  <ul className="space-y-1">
    {items.map((item) => (
      <li key={item.to}>
        {item.children ? <NavGroup item={item} /> : <NavItemLink item={item} />}
      </li>
    ))}
  </ul>
);

const Brand: React.FC<{ onNavigate?: () => void }> = ({ onNavigate }) => (
  <Link
    to="/"
    onClick={onNavigate}
    className="group flex items-center gap-2.5 rounded-md px-4 py-5"
  >
    <span className="rounded-lg bg-white/10 p-2 text-white transition-colors group-hover:bg-white/20">
      <BookOpen className="h-5 w-5" />
    </span>
    <span className="leading-tight">
      <span className="block font-serif text-base font-bold text-white">{BRAND_NAME}</span>
      <span className="block text-xs font-medium uppercase tracking-widest text-white/60">
        Peer Review &amp; Governance
      </span>
    </span>
  </Link>
);

/** The menu's own scrollable content: brand, then the role's sections or flat list. Shared by the desktop rail and the mobile drawer. */
const SidebarContent: React.FC<{ onNavigate?: () => void }> = ({ onNavigate }) => {
  const { user } = useAuth();
  const items = user ? PORTAL_NAV[user.role] : [];

  if (user?.role === 'ADMIN') {
    const byPath = new Map(items.map((item) => [item.to, item]));
    return (
      <>
        <Brand onNavigate={onNavigate} />
        <nav aria-label="Portal sections" className="flex-1 overflow-y-auto px-3 pb-6">
          {ADMIN_SECTIONS.map((section) => (
            <div key={section.label}>
              <SectionHeading label={section.label} />
              <NavList
                items={section.items.map((path) => byPath.get(path)).filter(Boolean) as NavItem[]}
              />
            </div>
          ))}
        </nav>
      </>
    );
  }

  return (
    <>
      <Brand onNavigate={onNavigate} />
      <nav aria-label="Portal sections" className="flex-1 overflow-y-auto px-3 pb-6">
        <NavList items={items} />
      </nav>
    </>
  );
};

/**
 * Role-aware navy portal sidebar: a persistent rail on large screens (`lg:` and up), and a slide-in drawer,
 * opened from the Topbar's menu button, below it. `open`/`onClose` control the drawer only — the desktop
 * rail is always visible to a signed-in user.
 */
export const Sidebar: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const queryClient = useQueryClient();
  const { pathname } = useLocation();
  const closeButton = useRef<HTMLButtonElement>(null);

  // arriving on a page re-reads the totals, so the menu agrees with the list the editor is looking at
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: STAGE_COUNTS_KEY });
  }, [pathname, queryClient]);

  useEffect(() => {
    if (open) closeButton.current?.focus();
  }, [open]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') onClose();
  };

  return (
    <>
      {/* Desktop: persistent rail */}
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-64 flex-col overflow-hidden bg-navy-900 lg:flex">
        <SidebarContent />
      </aside>

      {/* Mobile / tablet: drawer, mounted only while open (same convention as Navbar's own mobile menu) */}
      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div aria-hidden="true" onClick={onClose} className="absolute inset-0 bg-slate-900/50" />
          <div
            id="portal-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Portal navigation"
            onKeyDown={onKeyDown}
            className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-navy-900 shadow-xl"
          >
            <SidebarContent onNavigate={onClose} />
            <button
              ref={closeButton}
              type="button"
              onClick={onClose}
              aria-label="Close menu"
              className="absolute right-2 top-2 inline-flex h-9 w-9 items-center justify-center rounded-md text-white/80 hover:bg-white/10"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
};
