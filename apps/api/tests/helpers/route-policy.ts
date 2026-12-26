import { UserRole } from '@prisma/client';
import type { RouteInfo } from './routes.js';

/**
 * The declared access policy of every endpoint, shared by the authorization matrix (which proves the API enforces it)
 * and the API-contract test (which proves docs/API_CONTRACT.md states it).
 */
export type Access = 'PUBLIC' | 'ANY' | UserRole[];

export const AUTHOR = [UserRole.AUTHOR];
export const ADMIN = [UserRole.ADMIN];
export const EVALUATOR = [UserRole.EVALUATOR];
export const ALL_ROLES: UserRole[] = [UserRole.AUTHOR, UserRole.EVALUATOR, UserRole.ADMIN];

/** `/auth/*` mixes public credential flows with authenticated ones, so each is declared explicitly. */
const AUTH_POLICY: Record<string, Access> = {
  'POST /auth/register': 'PUBLIC',
  'POST /auth/login': 'PUBLIC',
  'POST /auth/admin/login': 'PUBLIC', // credential flow; admin-only by role check, rate-limited and audited
  'POST /auth/admin/login/verify': 'PUBLIC', // second step; needs the signed challenge from the password step
  'POST /auth/admin/2fa/enroll/start': 'PUBLIC', // needs the challenge AND a one-time enrolment code
  'POST /auth/admin/2fa/enroll/confirm': 'PUBLIC', // needs the challenge AND a code from the new authenticator
  'POST /auth/admin/step-up': ADMIN, // already-authenticated admin re-proving a fresh TOTP code
  'POST /auth/refresh': 'PUBLIC', // authenticated by the httpOnly refresh cookie, not a bearer token
  'POST /auth/refresh-recovery': 'PUBLIC',
  'POST /auth/reconcile-cookie': 'PUBLIC',
  'POST /auth/verify-email': 'PUBLIC', // single-use emailed token
  'POST /auth/resend-verification': 'PUBLIC',
  'POST /auth/forgot-password': 'PUBLIC',
  'POST /auth/reset-password': 'PUBLIC', // single-use emailed token
  'POST /auth/evaluators/accept': 'PUBLIC', // single-use invitation token (Rule 2)
  'POST /auth/invitations/accept': 'PUBLIC',
  'POST /auth/logout': 'PUBLIC', // cookie-based
  'POST /auth/logout-all': 'ANY',
  'GET /auth/me': 'ANY',
  'POST /auth/change-password': 'ANY', // signed-in self-service (polish batch 1, item 2)
  'POST /auth/change-email': 'ANY', // requires current password, step-up if 2FA
  'POST /auth/confirm-email-change': 'PUBLIC', // single-use emailed token, like verify-email/reset-password
  'POST /auth/evaluators/invite': ADMIN,
  'POST /auth/evaluators/revoke': ADMIN,
  'GET /auth/evaluators/invitations': ADMIN,
  'DELETE /auth/evaluators/invitations/:id': ADMIN,
};

/** Crawler pages and feeds at the site root (outside /api/v1). */
const SITE_ROOT_PAGES = [
  'GET /', // the homepage as Markdown
  'GET /llms.txt',
  'GET /robots.txt',
  'GET /sitemap.xml',
  'GET /rss.xml',
  'GET /articles/:identifier',
  // Per-journal equivalents (AGENTS.md §3.6, chunk 2)
  'GET /journals/:journalSlug/sitemap.xml',
  'GET /journals/:journalSlug/rss.xml',
  'GET /journals/:journalSlug/articles/:identifier',
];

export function policyFor(route: RouteInfo): Access | undefined {
  const path = route.path.replace(/^\/api\/v1/, '');
  const key = `${route.method} ${path}`;
  if (path === '/health' || path === '/healthz' || path === '/readyz') return 'PUBLIC';
  if (path.startsWith('/public/')) return 'PUBLIC';
  if (SITE_ROOT_PAGES.includes(key)) return 'PUBLIC';
  // Razorpay has no account here: its signature over the message is the credential (payments.test.ts)
  if (key === 'POST /webhooks/razorpay/:mode') return 'PUBLIC';
  if (path.startsWith('/auth/')) return AUTH_POLICY[key];
  if (path.startsWith('/admin/')) return ADMIN;
  if (path.startsWith('/author/')) return AUTHOR;
  // Token-bearer evaluator invitation links work without signing in (the e-mailed token is the credential)
  if (
    key === 'GET /evaluator/invitations/:token' ||
    key === 'POST /evaluator/invitations/:token/respond' ||
    key === 'GET /evaluator/pc-invitations/:token' ||
    key === 'POST /evaluator/pc-invitations/:token/respond'
  ) {
    return 'PUBLIC';
  }
  if (path.startsWith('/evaluator/')) return EVALUATOR;
  if (path.startsWith('/notifications')) return 'ANY';
  // Ownership / assignment is enforced inside the service for downloads (see download-authorization.test.ts)
  if (key === 'GET /papers/:paperId/versions/:versionId/download') return ALL_ROLES;
  // Owner-or-admin is enforced inside PaperVersionsService.downloadSupplementary; never an evaluator in practice,
  // but no role middleware restricts the route itself, so it is declared the same way as the download route above.
  if (key === 'GET /papers/:paperId/versions/:versionId/supplementary-download') return ALL_ROLES;
  if (path.startsWith('/papers')) return AUTHOR;
  return undefined;
}

/** The wording used for each access class in docs/API_CONTRACT.md. */
export function accessLabel(access: Access): string {
  if (access === 'PUBLIC') return 'Public';
  if (access === 'ANY') return 'Any user';
  if (access.length === ALL_ROLES.length) return 'Author, Evaluator, Admin';
  return access.map((role) => role[0] + role.slice(1).toLowerCase()).join(', ');
}
