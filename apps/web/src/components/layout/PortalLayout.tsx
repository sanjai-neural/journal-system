import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  FilePlus,
  FileText,
  Globe,
  History,
  KeyRound,
  LayoutDashboard,
  ScrollText,
  UserCircle,
  UserCog,
  UserPlus,
  Users,
} from 'lucide-react';
import { UserRole } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';
import { useApplicationQueue } from '../../hooks/useApplications.js';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
  /** Rendered after the label (e.g. a live count). */
  badge?: React.ReactNode;
}

const icon = (node: React.ReactNode) => node;

/** Live count of evaluator applications waiting for a decision (real data, refreshed every minute). */
const PendingApplicationsBadge: React.FC = () => {
  const { data } = useApplicationQueue({ status: 'PENDING', pageSize: 1 }, 60);
  const pending = data?.data.counts.PENDING ?? 0;
  if (pending === 0) return null;
  return (
    <span className="ml-auto rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
      {pending}
      <span className="sr-only"> pending</span>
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
    { to: '/admin/papers', label: 'Submissions', icon: icon(<FileText className="h-4 w-4" />) },
    { to: '/admin/evaluators', label: 'Evaluators', icon: icon(<Users className="h-4 w-4" />) },
    {
      to: '/admin/applications',
      label: 'Applications',
      icon: icon(<UserPlus className="h-4 w-4" />),
      badge: <PendingApplicationsBadge />,
    },
    { to: '/admin/production', label: 'Production', icon: icon(<BookOpen className="h-4 w-4" />) },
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
      to: '/author/papers/new',
      label: 'New Submission',
      icon: icon(<FilePlus className="h-4 w-4" />),
    },
    { to: '/author/profile', label: 'Profile', icon: icon(<UserCircle className="h-4 w-4" />) },
    { to: '/archive', label: 'Public Archive', icon: icon(<Globe className="h-4 w-4" />) },
  ],
};

/** `sidebar` (default) puts the sections beside the page on wide screens; `tabs` keeps them above it at every width. */
export type PortalNavigation = 'sidebar' | 'tabs';

/**
 * Role-aware portal shell with persistent section navigation. Pages that need the whole content width (a wide data
 * table) ask for `tabs`: the same links as a horizontal bar above the page, which scrolls inside itself when needed.
 */
export const PortalLayout: React.FC<{
  children: React.ReactNode;
  navigation?: PortalNavigation;
}> = ({ children, navigation = 'sidebar' }) => {
  const { user } = useAuth();
  const items = user ? PORTAL_NAV[user.role] : [];
  const sidebar = navigation === 'sidebar';

  return (
    <div
      className={`grid grid-cols-[minmax(0,1fr)] gap-6 ${sidebar ? 'lg:grid-cols-[210px_minmax(0,1fr)]' : ''}`}
    >
      <nav
        aria-label="Portal sections"
        data-navigation={navigation}
        className={sidebar ? 'lg:sticky lg:top-24 lg:self-start' : ''}
      >
        {/* relative: keeps the badges' absolutely positioned screen-reader text inside the scrolling tab bar */}
        <ul
          // items-center: a link made taller by a count badge stays in line with its neighbours in the tab bar
          className={`relative flex items-center gap-1 overflow-x-auto pb-1 ${sidebar ? 'lg:flex-col lg:items-stretch lg:overflow-visible lg:pb-0' : ''}`}
        >
          {items.map((item) => (
            <li key={item.to} className="shrink-0">
              <NavLink
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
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
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-6">{children}</div>
    </div>
  );
};
