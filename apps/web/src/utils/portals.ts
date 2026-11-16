import type { PortalRole } from '@journal/shared-types';

/** Where each role lands after signing in, and which sign-in page belongs to it. */
export const PORTAL_HOME: Record<PortalRole, string> = {
  AUTHOR: '/author',
  EVALUATOR: '/evaluator',
  ADMIN: '/admin',
};

export const PORTAL_LOGIN: Record<PortalRole, string> = {
  AUTHOR: '/author/login',
  EVALUATOR: '/evaluator/login',
  ADMIN: '/admin/login',
};

export const homeFor = (role: PortalRole): string => PORTAL_HOME[role];

export const loginPathFor = (role: PortalRole): string => PORTAL_LOGIN[role];

/**
 * The sign-in page an unauthenticated visitor should be sent to for a protected URL. Areas that belong to one
 * role go to that role's page; shared pages (notifications, …) go to the neutral chooser.
 */
export function loginPathForUrl(pathname: string): string {
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return PORTAL_LOGIN.ADMIN;
  if (pathname === '/evaluator' || pathname.startsWith('/evaluator/'))
    return PORTAL_LOGIN.EVALUATOR;
  if (pathname === '/author' || pathname.startsWith('/author/')) return PORTAL_LOGIN.AUTHOR;
  return '/login';
}
