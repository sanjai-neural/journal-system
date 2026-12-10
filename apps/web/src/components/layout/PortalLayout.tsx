import React, { useEffect, useId, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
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
  KeyRound,
  LayoutDashboard,
  Library,
  ScrollText,
  UserCircle,
  UserCog,
  UserPlus,
  Users,
} from 'lucide-react';
import { UserRole } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';
import { useApplicationQueue } from '../../hooks/useApplications.js';
import { STAGE_COUNTS_KEY, useStageCounts } from '../../hooks/useAdmin.js';
import { SUBMISSION_PAGE_LIST } from '../admin/submissions/pages.js';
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
    <span className="ml-auto rounded-full bg-warning-100 px-2 py-0.5 text-[11px] font-bold text-warning-900">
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
      className="ml-auto min-w-[1.5rem] rounded-full border border-slate-300 bg-white px-1.5 text-center text-[11px] font-bold leading-4 text-slate-800"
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
    { to: '/admin/evaluators', label: 'Evaluators', icon: icon(<Users className="h-4 w-4" />) },
    {
      to: '/admin/applications',
      label: 'Applications',
      icon: icon(<UserPlus className="h-4 w-4" />),
      badge: <PendingApplicationsBadge />,
    },
    { to: '/admin/production', label: 'Production', icon: icon(<BookOpen className="h-4 w-4" />) },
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

const NavItemLink: React.FC<{ item: NavItem }> = ({ item }) => (
  <NavLink
    to={item.to}
    end={item.end}
    className={({ isActive }) =>
      `flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
        isActive
          ? 'bg-slate-900 text-white shadow-sm'
          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
      }`
    }
  >
    {item.icon}
    {item.label}
    {item.badge}
  </NavLink>
);

/**
 * A heading with its links: indented under it beside the page, in line after it in the narrow bar. The heading is
 * emphasised anywhere inside the group, including pages that no single link stands for (one paper).
 */
const NavGroup: React.FC<{ item: NavItem }> = ({ item }) => {
  const headingId = useId();
  const { pathname } = useLocation();
  const inside = pathname === item.to || pathname.startsWith(`${item.to}/`);
  return (
    <div
      role="group"
      aria-labelledby={headingId}
      className="flex items-center gap-1 lg:flex-col lg:items-stretch"
    >
      <p
        id={headingId}
        data-group-active={inside || undefined}
        className={`flex items-center gap-2.5 whitespace-nowrap px-3 py-2 text-xs font-bold ${
          inside ? 'text-slate-900' : 'text-slate-600'
        }`}
      >
        {item.icon}
        {item.label}
      </p>
      <ul className="flex items-center gap-1 lg:ml-5 lg:flex-col lg:items-stretch lg:border-l lg:border-slate-200 lg:pl-2">
        {item.children?.map((child) => (
          <li key={child.to} className="shrink-0">
            <NavItemLink item={child} />
          </li>
        ))}
      </ul>
    </div>
  );
};

/**
 * Role-aware portal shell with persistent section navigation: a menu on the left of every portal page on wide screens;
 * on narrow screens the same links sit above the page in a bar that scrolls inside itself.
 */
export const PortalLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const items = user ? PORTAL_NAV[user.role] : [];
  const { pathname } = useLocation();
  const queryClient = useQueryClient();

  // arriving on a page re-reads the totals, so the menu agrees with the list the editor is looking at
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: STAGE_COUNTS_KEY });
  }, [pathname, queryClient]);

  // in the narrow bar, bring the current page's entry into sight (again once the badges have widened the entries).
  // Only the bar is scrolled, never the page.
  const listRef = useRef<HTMLUListElement>(null);
  const { data: stageCounts } = useStageCounts(user?.role === 'ADMIN');
  useEffect(() => {
    const list = listRef.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !current || list.scrollWidth <= list.clientWidth) return;
    const [bar, entry] = [list.getBoundingClientRect(), current.getBoundingClientRect()];
    if (entry.left < bar.left || entry.right > bar.right) {
      list.scrollLeft += entry.left - bar.left - 8;
    }
  }, [pathname, stageCounts]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[210px_minmax(0,1fr)]">
      <nav
        aria-label="Portal sections"
        // a long menu scrolls within the window instead of hiding its last entries
        className="lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto"
      >
        {/* relative: keeps the badges' absolutely positioned screen-reader text inside the scrolling bar */}
        <ul
          ref={listRef}
          // items-center: a link made taller by a count badge stays in line with its neighbours in the narrow bar
          className="relative flex items-center gap-1 overflow-x-auto pb-1 lg:flex-col lg:items-stretch lg:overflow-visible lg:pb-0"
        >
          {items.map((item) => (
            <li key={item.to} className="shrink-0">
              {item.children ? <NavGroup item={item} /> : <NavItemLink item={item} />}
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-6">{children}</div>
    </div>
  );
};
