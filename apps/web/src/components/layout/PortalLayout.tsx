import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  FilePlus,
  FileText,
  Globe,
  LayoutDashboard,
  ScrollText,
  UserCircle,
  Users,
} from 'lucide-react';
import { UserRole } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
}

const icon = (node: React.ReactNode) => node;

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
    { to: '/admin/production', label: 'Production', icon: icon(<BookOpen className="h-4 w-4" />) },
    { to: '/admin/audit-logs', label: 'Audit Log', icon: icon(<ScrollText className="h-4 w-4" />) },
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

/** Role-aware portal shell: persistent section navigation beside the page content. */
export const PortalLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const items = user ? PORTAL_NAV[user.role] : [];

  return (
    <div className="grid gap-6 lg:grid-cols-[210px_minmax(0,1fr)]">
      <nav aria-label="Portal sections" className="lg:sticky lg:top-24 lg:self-start">
        <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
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
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-6">{children}</div>
    </div>
  );
};
