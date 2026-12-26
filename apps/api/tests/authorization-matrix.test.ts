import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { UserRole } from '@prisma/client';
import { app } from '../src/app.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { createUser, type TestUser } from './helpers/factory.js';
import { listRoutes, type RouteInfo } from './helpers/routes.js';
import { ALL_ROLES, policyFor, type Access } from './helpers/route-policy.js';

/**
 * Backend permission enforcement (Rule 16), proven against the REAL routers.
 *
 * The test enumerates every route the application registers and requires each one to have a declared
 * access policy. For each guarded route it then calls the endpoint as an anonymous visitor and as each
 * role, and checks the HTTP layer — not the UI — grants or refuses access exactly as declared.
 *
 *   - Adding a route without a policy fails "every route has a declared policy".
 *   - Making a route public by accident fails "the public surface is exactly the reviewed list".
 *   - Weakening a guard fails the matrix row for that route.
 */
/** The complete, reviewed list of endpoints reachable without a bearer token. Change it deliberately. */
const EXPECTED_PUBLIC = [
  'GET /api/v1/evaluator/invitations/:token',
  'GET /api/v1/evaluator/pc-invitations/:token',
  'GET /api/v1/health',
  'GET /healthz',
  'GET /readyz',
  'GET /api/v1/public/archive/papers',
  'GET /api/v1/public/archive/papers/:identifier',
  'GET /api/v1/public/archive/papers/:identifier/citation',
  'GET /api/v1/public/archive/papers/:identifier/download',
  'GET /api/v1/public/archive/volumes',
  // reviewed with Archive Settings: released work only, through the one visibility rule
  'GET /api/v1/public/archive/current-issue',
  'GET /api/v1/public/archive/issues',
  'GET /api/v1/public/archive/issues/:issueId',
  'GET /api/v1/public/archive/issues/:issueId/cover',
  'GET /api/v1/public/archive/online-first',
  'GET /articles/:identifier',
  // reviewed with the AI-readiness work: journal identity and links to public pages, nothing else
  'GET /',
  'GET /llms.txt',
  'GET /robots.txt',
  'GET /rss.xml',
  'GET /sitemap.xml',
  'GET /api/v1/public/features', // reviewed in D1: read-only on/off flags, no configuration or secrets
  'GET /api/v1/public/conferences', // conference submission (AGENTS.md §3.4): DRAFT excluded by the visibility rule
  'GET /api/v1/public/conferences/:slug',
  'GET /api/v1/public/conferences/:slug/files/:fileId',
  // Multi-journal support (AGENTS.md §3.6, chunk 2): the default journal's bare aliases above are
  // unchanged; every other journal gets this same surface under /journals/:journalSlug/...
  'GET /journals/:journalSlug/sitemap.xml',
  'GET /journals/:journalSlug/rss.xml',
  'GET /journals/:journalSlug/articles/:identifier',
  'GET /api/v1/public/journals',
  'GET /api/v1/public/journals/:journalSlug/archive/papers',
  'GET /api/v1/public/journals/:journalSlug/archive/volumes',
  'GET /api/v1/public/journals/:journalSlug/archive/issues',
  'GET /api/v1/public/journals/:journalSlug/archive/issues/:issueId',
  'GET /api/v1/public/journals/:journalSlug/archive/issues/:issueId/cover',
  'GET /api/v1/public/journals/:journalSlug/archive/current-issue',
  'GET /api/v1/public/journals/:journalSlug/archive/online-first',
  'GET /api/v1/public/journals/:journalSlug/archive/papers/:identifier',
  'GET /api/v1/public/journals/:journalSlug/archive/papers/:identifier/citation',
  'GET /api/v1/public/journals/:journalSlug/archive/papers/:identifier/download',
  'POST /api/v1/auth/confirm-email-change',
  'POST /api/v1/auth/evaluators/accept',
  'POST /api/v1/auth/forgot-password',
  'POST /api/v1/auth/invitations/accept',
  'POST /api/v1/auth/admin/login',
  'POST /api/v1/auth/admin/login/verify',
  'POST /api/v1/auth/admin/2fa/enroll/start',
  'POST /api/v1/auth/admin/2fa/enroll/confirm',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/logout',
  'POST /api/v1/auth/reconcile-cookie',
  'POST /api/v1/auth/refresh',
  'POST /api/v1/auth/refresh-recovery',
  'POST /api/v1/auth/register',
  'POST /api/v1/auth/resend-verification',
  'POST /api/v1/auth/reset-password',
  'POST /api/v1/auth/verify-email',
  'POST /api/v1/evaluator/invitations/:token/respond',
  'POST /api/v1/evaluator/pc-invitations/:token/respond',
  'POST /api/v1/public/evaluator-applications',
  'POST /api/v1/webhooks/razorpay/:mode',
].sort();

const UUID = '00000000-0000-4000-8000-000000000001';
const concrete = (path: string) =>
  path.replace(/:(\w+)/g, (_m, name: string) =>
    name === 'token' ? 'a'.repeat(64) : name === 'slotNumber' ? '1' : UUID,
  );

const verbs = {
  GET: (u: string) => request(app).get(u),
  POST: (u: string) => request(app).post(u),
  PUT: (u: string) => request(app).put(u),
  PATCH: (u: string) => request(app).patch(u),
  DELETE: (u: string) => request(app).delete(u),
} as const;

function call(route: RouteInfo, actor?: TestUser) {
  let req = verbs[route.method](concrete(route.path)).set('X-Requested-With', 'XMLHttpRequest');
  if (actor) req = req.set('Authorization', actor.auth);
  return route.method === 'GET' ? req : req.send({});
}

/** Error codes that mean "the access gate itself refused you" (as opposed to a domain/validation outcome). */
const GATE_CODES = new Set([
  'UNAUTHORIZED',
  'FORBIDDEN',
  'INVALID_TOKEN',
  'TOKEN_EXPIRED',
  'INVALID_SESSION',
  'ACCOUNT_DISABLED',
  'EMAIL_NOT_VERIFIED',
]);

const routes = listRoutes(app);
const guarded = routes.filter((r) => {
  const policy = policyFor(r);
  // logout-all is exercised separately because it (correctly) revokes the caller's sessions
  return (
    policy !== undefined &&
    policy !== 'PUBLIC' &&
    `${r.method} ${r.path}` !== 'POST /api/v1/auth/logout-all'
  );
});

describe('authorization matrix over every registered route (Rule 16)', () => {
  const actors = {} as Record<UserRole, TestUser>;

  beforeAll(async () => {
    await resetDatabase();
    actors.AUTHOR = await createUser({ role: UserRole.AUTHOR });
    actors.EVALUATOR = await createUser({ role: UserRole.EVALUATOR });
    actors.ADMIN = await createUser({ role: UserRole.ADMIN });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('route inventory', () => {
    it('discovers the real route table (guards against a broken enumerator passing vacuously)', () => {
      expect(routes.length).toBeGreaterThanOrEqual(85);
      expect(new Set(routes.map((r) => `${r.method} ${r.path}`)).size).toBe(routes.length);
      expect(
        routes.some((r) => r.path === '/api/v1/papers/:paperId/versions/:versionId/download'),
      ).toBe(true);
      expect(
        routes.some((r) => r.path === '/api/v1/admin/papers/:paperId/decisions/override'),
      ).toBe(true);
    });

    it('every route has a declared access policy', () => {
      const undeclared = routes
        .filter((r) => policyFor(r) === undefined)
        .map((r) => `${r.method} ${r.path}`);
      expect(
        undeclared,
        'declare an access policy in authorization-matrix.test.ts for these routes',
      ).toEqual([]);
    });

    it('the public (no bearer token) surface is exactly the reviewed list', () => {
      const publicRoutes = routes
        .filter((r) => policyFor(r) === 'PUBLIC')
        .map((r) => `${r.method} ${r.path}`)
        .sort();
      expect(publicRoutes).toEqual(EXPECTED_PUBLIC);
    });
  });

  describe.each(guarded.map((r) => [`${r.method} ${r.path.replace('/api/v1', '')}`, r] as const))(
    '%s',
    (_label, route) => {
      const policy = policyFor(route) as 'ANY' | UserRole[];
      const allowed = policy === 'ANY' ? ALL_ROLES : policy;
      const refused = ALL_ROLES.filter((role) => !allowed.includes(role));

      it('refuses anonymous callers with 401', async () => {
        const res = await call(route);
        expect(res.status).toBe(401);
        expect(res.body.success).toBe(false);
      });

      it('refuses a forged bearer token with 401', async () => {
        const res = await call(route, {
          auth: `Bearer ${'x'.repeat(20)}.${'y'.repeat(20)}.${'z'.repeat(20)}`,
        } as TestUser);
        expect(res.status).toBe(401);
      });

      if (refused.length > 0) {
        it.each(refused)(
          'refuses role %s with 403 FORBIDDEN (decided before any business logic runs)',
          async (role) => {
            const res = await call(route, actors[role]);
            expect(res.status).toBe(403);
            expect(res.body.error.code).toBe('FORBIDDEN');
          },
        );
      }

      it.each(allowed)(
        'lets role %s through the gate (any outcome except an access refusal or a server error)',
        async (role) => {
          const res = await call(route, actors[role]);
          expect(res.status, `unexpected ${res.status}: ${JSON.stringify(res.body)}`).toBeLessThan(
            500,
          );
          expect(
            res.status === 401 || (res.status === 403 && GATE_CODES.has(res.body?.error?.code)),
          ).toBe(false);
        },
      );
    },
  );

  describe('sessions and account state are checked on every guarded request, not just at login', () => {
    it('refuses a valid token whose session was revoked (logout-all) and shows the token is not self-sufficient', async () => {
      const victim = await createUser({ role: UserRole.AUTHOR });
      const before = await request(app).get('/api/v1/auth/me').set('Authorization', victim.auth);
      expect(before.status).toBe(200);

      const out = await request(app)
        .post('/api/v1/auth/logout-all')
        .set('Authorization', victim.auth)
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({});
      expect(out.status).toBe(200);

      const after = await request(app).get('/api/v1/auth/me').set('Authorization', victim.auth);
      expect(after.status).toBe(401);
      expect(after.body.error.code).toBe('INVALID_SESSION');
    });

    it('refuses a deactivated account immediately (403 ACCOUNT_DISABLED) although its token is still valid', async () => {
      const user = await createUser({ role: UserRole.ADMIN });
      expect(
        (await request(app).get('/api/v1/admin/papers').set('Authorization', user.auth)).status,
      ).toBe(200);
      await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
      const res = await request(app).get('/api/v1/admin/papers').set('Authorization', user.auth);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
    });

    it('trusts the database role, not the role claim inside the token (a demoted admin loses access at once)', async () => {
      const user = await createUser({ role: UserRole.ADMIN });
      expect(
        (await request(app).get('/api/v1/admin/papers').set('Authorization', user.auth)).status,
      ).toBe(200);
      await prisma.user.update({ where: { id: user.id }, data: { role: UserRole.AUTHOR } });
      const res = await request(app).get('/api/v1/admin/papers').set('Authorization', user.auth);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('requires a verified e-mail for every author write that creates or changes manuscripts', async () => {
      const unverified = await createUser({ role: UserRole.AUTHOR, verified: false });
      const writes = guarded.filter(
        (r) => r.handlers.includes('requireVerifiedEmail') && r.path.startsWith('/api/v1/papers'),
      );
      expect(writes.length).toBeGreaterThanOrEqual(10);
      for (const route of writes) {
        const res = await call(route, unverified);
        expect(res.status, `${route.method} ${route.path}`).toBe(403);
        expect(res.body.error.code, `${route.method} ${route.path}`).toBe('EMAIL_NOT_VERIFIED');
      }
    });
  });

  describe('public token-bearer endpoints never crash on junk input', () => {
    const publicWithInput = routes.filter(
      (r) =>
        policyFor(r) === 'PUBLIC' &&
        (r.path.includes('/evaluator/invitations/') || r.path.startsWith('/api/v1/public/')),
    );
    it.each(publicWithInput.map((r) => [`${r.method} ${r.path}`, r] as const))(
      '%s',
      async (_label, route) => {
        const res = await call(route);
        expect(res.status).toBeLessThan(500);
        expect(res.status).not.toBe(401);
      },
    );
  });
});
