import { adminSignIn, enrolAdmin } from './helpers/two-factor.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { UserRole } from '@prisma/client';
import { app } from '../src/app.js';
import { PasswordService } from '../src/modules/auth/password.service.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { TEST_PASSWORD, createUser, type TestUser } from './helpers/factory.js';

/**
 * Role-specific sign-in on ONE backend. Each portal names itself; the account must hold exactly that role,
 * otherwise the response is byte-for-byte the generic "wrong password" answer — a caller can never learn that a
 * valid account exists under another role. Administrator sign-in is a separate endpoint with a stricter limiter
 * and full audit coverage.
 *
 * `trust proxy` is enabled for this file only so each scenario can present its own client IP; that keeps the
 * (deliberately tiny) failed-login budgets of one scenario from starving another.
 */
type Portal = 'AUTHOR' | 'EVALUATOR' | 'ADMIN';

let ipCounter = 0;
const freshIp = () => `10.20.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

function signIn(portal: Portal, email: string, password: string, ip = freshIp()) {
  const base =
    portal === 'ADMIN'
      ? request(app).post('/api/v1/auth/admin/login').send({ email, password })
      : request(app).post('/api/v1/auth/login').send({ portal, email, password });
  return base.set('X-Forwarded-For', ip).set('User-Agent', 'portal-login-test');
}

const auditFor = (action: string, since: Date) =>
  prisma.auditLog.findMany({
    where: { action, createdAt: { gte: since } },
    orderBy: { createdAt: 'asc' },
  });

/** Response body with the volatile timestamp removed, for exact comparison. */
const stable = (body: { timestamp?: string }) => {
  const { timestamp: _timestamp, ...rest } = body;
  return rest;
};

describe('role-specific sign-in', () => {
  let author: TestUser;
  let evaluator: TestUser;
  let admin: TestUser;
  let adminSecret: string;
  const ROLES: Record<Portal, () => TestUser> = {
    AUTHOR: () => author,
    EVALUATOR: () => evaluator,
    ADMIN: () => admin,
  };

  beforeAll(async () => {
    app.set('trust proxy', 1);
    await resetDatabase();
    author = await createUser({ role: UserRole.AUTHOR });
    evaluator = await createUser({ role: UserRole.EVALUATOR });
    admin = await createUser({ role: UserRole.ADMIN });
    adminSecret = (await enrolAdmin(admin.id)).secret;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    app.set('trust proxy', false);
    await prisma.$disconnect();
  });

  describe('the portal × account-role matrix', () => {
    const portals: Portal[] = ['AUTHOR', 'EVALUATOR', 'ADMIN'];
    for (const portal of portals) {
      for (const role of portals) {
        const allowed = portal === role;
        it(`${role} account on the ${portal} portal → ${allowed ? (portal === 'ADMIN' ? '200 second step, no session yet' : '200 signed in') : '401 generic rejection'}`, async () => {
          const account = ROLES[role]();
          const res = await signIn(portal, account.email, TEST_PASSWORD);

          if (allowed && portal === 'ADMIN') {
            // a password alone earns a second step, never a session, a token or a cookie
            expect(res.status).toBe(200);
            expect(res.body.data.status).toBe('TWO_FACTOR_REQUIRED');
            expect(res.body.data.challengeToken).toEqual(expect.any(String));
            expect(res.body.data.accessToken).toBeUndefined();
            expect(res.body.data.user).toBeUndefined();
            expect(res.headers['set-cookie']).toBeUndefined();
          } else if (allowed) {
            expect(res.status).toBe(200);
            expect(res.body.data.user.role).toBe(role);
            expect(res.body.data.accessToken).toEqual(expect.any(String));
            const cookie = (res.headers['set-cookie'] as unknown as string[]).join(';');
            expect(cookie).toMatch(/journal_refresh_token=/);
            expect(cookie).toMatch(/HttpOnly/i);
            expect(cookie).toMatch(/SameSite=Strict/i);
            expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
          } else {
            expect(res.status).toBe(401);
            expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
            expect(res.body.error.message).toBe('Invalid email or password.');
            expect(res.headers['set-cookie']).toBeUndefined();
            expect(JSON.stringify(res.body)).not.toMatch(/accessToken|role|AUTHOR|EVALUATOR|ADMIN/);
          }
        });
      }
    }
  });

  describe('the rejection is indistinguishable (no account or role enumeration)', () => {
    it.each(['AUTHOR', 'EVALUATOR', 'ADMIN'] as Portal[])(
      'on the %s portal: wrong role, wrong password and unknown e-mail give the same answer',
      async (portal) => {
        const wrongRole = (['AUTHOR', 'EVALUATOR', 'ADMIN'] as Portal[]).find((r) => r !== portal)!;
        const [byRole, byPassword, unknown] = await Promise.all([
          signIn(portal, ROLES[wrongRole]().email, TEST_PASSWORD),
          signIn(portal, ROLES[portal]().email, 'Definitely-Wrong-Passw0rd!'),
          signIn(portal, 'nobody.at.all@nowhere.example.test', TEST_PASSWORD),
        ]);
        for (const res of [byRole, byPassword, unknown]) expect(res.status).toBe(401);
        expect(stable(byRole.body)).toEqual(stable(byPassword.body));
        expect(stable(byRole.body)).toEqual(stable(unknown.body));
        expect(byRole.headers['content-type']).toBe(byPassword.headers['content-type']);
        expect(byRole.headers['set-cookie']).toBeUndefined();
      },
    );

    it('verifies the password BEFORE considering the role, so timing does not betray the difference', async () => {
      const verify = vi.spyOn(PasswordService, 'verifyPassword');
      const dummy = vi.spyOn(PasswordService, 'dummyVerify');

      await signIn('AUTHOR', admin.email, TEST_PASSWORD); // valid account, wrong portal
      expect(verify).toHaveBeenCalledTimes(1);
      expect(dummy).not.toHaveBeenCalled();

      verify.mockClear();
      await signIn('AUTHOR', 'ghost@nowhere.example.test', TEST_PASSWORD); // no such account
      expect(dummy).toHaveBeenCalledTimes(1); // same Argon2id cost is still paid
    });

    it('does not reveal a disabled account to someone using the wrong portal, only to the right one', async () => {
      const disabled = await createUser({ role: UserRole.EVALUATOR, active: false });
      const wrongPortal = await signIn('AUTHOR', disabled.email, TEST_PASSWORD);
      expect(wrongPortal.status).toBe(401);
      expect(wrongPortal.body.error.code).toBe('INVALID_CREDENTIALS');

      const rightPortal = await signIn('EVALUATOR', disabled.email, TEST_PASSWORD);
      expect(rightPortal.status).toBe(403);
      expect(rightPortal.body.error.code).toBe('ACCOUNT_DISABLED');
    });
  });

  describe('request validation', () => {
    it('requires a portal on /auth/login and rejects unknown values', async () => {
      const ip = freshIp();
      const missing = await request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ip)
        .send({ email: author.email, password: TEST_PASSWORD });
      expect(missing.status).toBe(400);
      expect(missing.body.error.code).toBe('VALIDATION_ERROR');

      const bogus = await request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ip)
        .send({ portal: 'SUPERUSER', email: author.email, password: TEST_PASSWORD });
      expect(bogus.status).toBe(400);
    });

    it('never lets an administrator sign in through the shared endpoint, whatever portal is claimed', async () => {
      const ip = freshIp();
      const claimAdmin = await request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ip)
        .send({ portal: 'ADMIN', email: admin.email, password: TEST_PASSWORD });
      expect(claimAdmin.status).toBe(400);
      expect(claimAdmin.headers['set-cookie']).toBeUndefined();

      const asAuthor = await signIn('AUTHOR', admin.email, TEST_PASSWORD, ip);
      expect(asAuthor.status).toBe(401);
    });

    it('rejects unexpected fields (the admin endpoint takes no portal at all)', async () => {
      const res = await request(app)
        .post('/api/v1/auth/admin/login')
        .set('X-Forwarded-For', freshIp())
        .send({ portal: 'ADMIN', email: admin.email, password: TEST_PASSWORD });
      expect(res.status).toBe(400);
    });
  });

  describe('audit trail', () => {
    it('records valid credentials used on the wrong author/evaluator portal, without telling the caller', async () => {
      const since = new Date();
      const res = await signIn('EVALUATOR', author.email, TEST_PASSWORD);
      expect(res.status).toBe(401);

      const [entry] = await auditFor('LOGIN_PORTAL_MISMATCH', since);
      expect(entry.userId).toBe(author.id);
      expect(entry.userRole).toBe('AUTHOR'); // the account's real role, recorded for investigators only
      expect(entry.details).toMatchObject({ portal: 'EVALUATOR', reason: 'PORTAL_MISMATCH' });
      expect(JSON.stringify(entry.details)).not.toContain(TEST_PASSWORD);
      expect(JSON.stringify(res.body)).not.toContain('LOGIN_PORTAL_MISMATCH');
    });

    it('does not let anonymous typos flood the audit trail on the author/evaluator portals', async () => {
      const since = new Date();
      await signIn('AUTHOR', author.email, 'a-typo-Passw0rd!');
      await signIn('EVALUATOR', 'ghost2@nowhere.example.test', 'whatever-Passw0rd!');
      const rows = await prisma.auditLog.count({
        where: {
          createdAt: { gte: since },
          action: { in: ['LOGIN_PORTAL_MISMATCH', 'ADMIN_LOGIN_FAILED'] },
        },
      });
      expect(rows).toBe(0);
    });

    it('audits every administrator attempt: success, wrong password, unknown account, wrong role', async () => {
      const since = new Date();
      const ip = freshIp();
      const ok = await adminSignIn(admin.email, adminSecret, {
        headers: { 'X-Forwarded-For': ip, 'User-Agent': 'portal-login-test' },
      });
      expect(ok.status).toBe(200);
      expect(ok.body.data.accessToken).toEqual(expect.any(String));
      await signIn('ADMIN', admin.email, 'Wrong-Admin-Passw0rd!');
      await signIn('ADMIN', 'ghost.admin@nowhere.example.test', 'Wrong-Admin-Passw0rd!');
      await signIn('ADMIN', author.email, TEST_PASSWORD);

      const [success] = await auditFor('ADMIN_LOGIN_SUCCEEDED', since);
      expect(success).toMatchObject({
        userId: admin.id,
        userRole: 'ADMIN',
        userAgent: 'portal-login-test',
      });
      expect(success.ipAddress).toMatch(/^10\.20\./);

      const failures = await auditFor('ADMIN_LOGIN_FAILED', since);
      expect(failures.map((f) => (f.details as { reason: string }).reason)).toEqual([
        'BAD_PASSWORD',
        'UNKNOWN_ACCOUNT',
        'PORTAL_MISMATCH',
      ]);
      expect(failures[0]).toMatchObject({ userId: admin.id, userRole: 'ADMIN' });
      expect(failures[1]).toMatchObject({ userId: null, userRole: 'ANONYMOUS' });
      expect(failures[2]).toMatchObject({ userId: author.id, userRole: 'AUTHOR' });
      for (const entry of [success, ...failures]) {
        const text = JSON.stringify(entry.details);
        expect(text).not.toContain(TEST_PASSWORD);
        expect(text).not.toContain('Wrong-Admin-Passw0rd!');
      }
    });
  });

  describe('administrator rate limiting (stricter than the other portals)', () => {
    it('blocks the 6th failed attempt from one address — even with the right password — and audits the block', async () => {
      const ip = freshIp();
      const since = new Date();
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const res = await signIn('ADMIN', admin.email, 'Wrong-Admin-Passw0rd!', ip);
        expect(res.status, `attempt ${attempt}`).toBe(401);
      }
      const blocked = await signIn('ADMIN', admin.email, TEST_PASSWORD, ip);
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
      expect(blocked.headers['set-cookie']).toBeUndefined();

      await vi.waitFor(async () => {
        const [entry] = await auditFor('ADMIN_LOGIN_RATE_LIMITED', since);
        expect(entry).toBeDefined();
        expect(entry.ipAddress).toBe(ip);
      });

      // a different address is unaffected, and the author portal has its own separate budget
      expect((await signIn('ADMIN', admin.email, TEST_PASSWORD)).status).toBe(200);
      expect((await signIn('AUTHOR', author.email, TEST_PASSWORD, ip)).status).toBe(200);
    });

    it('does not count successful sign-ins against the budget', async () => {
      const ip = freshIp();
      for (let i = 0; i < 8; i += 1) {
        expect((await signIn('ADMIN', admin.email, TEST_PASSWORD, ip)).status).toBe(200);
      }
    });
  });
});
