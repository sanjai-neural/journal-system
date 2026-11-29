import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { UserRole } from '@prisma/client';
import { app } from '../src/app.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import {
  INVITATION_TOKEN_PATTERN,
  TEST_PASSWORD,
  api,
  assignEvaluators,
  createUser,
  outbox,
  screenPaper,
  submitPaperViaApi,
  tokenFromEmail,
  type TestUser,
} from './helpers/factory.js';

/** User management: list, deactivate (sessions revoked, never yourself or the last administrator), reactivate. */
const csrf = { 'X-Requested-With': 'XMLHttpRequest' };
const REASON = 'Left the editorial board and no longer reviews for the journal';

describe('administrator user management', () => {
  let admin: TestUser;
  let colleague: TestUser;
  let author: TestUser;
  let evaluator: TestUser;

  const as = (user: TestUser) => ({ Authorization: user.auth, ...csrf });
  const list = (query = '', who: TestUser = admin) =>
    api().get(`/api/v1/admin/users${query}`).set('Authorization', who.auth);
  const deactivate = (id: string, body: object = { reason: REASON }, who: TestUser = admin) =>
    api().post(`/api/v1/admin/users/${id}/deactivate`).set(as(who)).send(body);
  const reactivate = (
    id: string,
    body: object = { reason: 'Returned to the board after leave' },
    who: TestUser = admin,
  ) => api().post(`/api/v1/admin/users/${id}/reactivate`).set(as(who)).send(body);

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({
      role: UserRole.ADMIN,
      firstName: 'Edith',
      lastName: 'Editor',
      email: 'edith@users.example.test',
    });
    colleague = await createUser({
      role: UserRole.ADMIN,
      firstName: 'Colin',
      lastName: 'Colleague',
      email: 'colin@users.example.test',
    });
    author = await createUser({
      role: UserRole.AUTHOR,
      firstName: 'Ada',
      lastName: 'Author',
      email: 'ada@users.example.test',
    });
    evaluator = await createUser({
      role: UserRole.EVALUATOR,
      firstName: 'Evan',
      lastName: 'Evaluator',
      email: 'evan@users.example.test',
      maxActiveReviews: 20,
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('access', () => {
    it('is closed to anonymous callers, authors and evaluators', async () => {
      expect((await api().get('/api/v1/admin/users')).status).toBe(401);
      for (const who of [author, evaluator]) {
        expect((await list('', who)).status).toBe(403);
        expect((await deactivate(author.id, { reason: REASON }, who)).status).toBe(403);
        expect((await reactivate(author.id, { reason: REASON }, who)).status).toBe(403);
      }
      expect(
        (await api().post(`/api/v1/admin/users/${author.id}/deactivate`).send({ reason: REASON }))
          .status,
      ).toBe(401);
    });

    it('requires the anti-CSRF safeguard on the writes', async () => {
      const res = await api()
        .post(`/api/v1/admin/users/${author.id}/deactivate`)
        .set('Authorization', admin.auth)
        .set('Origin', 'https://evil.example')
        .set('Content-Type', 'text/plain')
        .send(JSON.stringify({ reason: REASON }));
      expect([400, 403]).toContain(res.status);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: author.id } })).isActive).toBe(
        true,
      );
    });
  });

  describe('listing', () => {
    it('lists every account with a safe projection and the two-factor state of administrators only', async () => {
      const res = await list();
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(4);
      const byEmail = new Map(res.body.data.map((u: { email: string }) => [u.email, u]));
      expect(byEmail.get('ada@users.example.test')).toMatchObject({
        name: 'Ada Author',
        role: 'AUTHOR',
        isActive: true,
        twoFactor: null,
      });
      expect(byEmail.get('edith@users.example.test')).toMatchObject({
        role: 'ADMIN',
        twoFactor: 'AWAITING_ENROLMENT',
      });
      for (const user of res.body.data) {
        expect(Object.keys(user).sort()).toEqual([
          'affiliation',
          'createdAt',
          'email',
          'id',
          'isActive',
          'isEmailVerified',
          'name',
          'pendingReplacements',
          'role',
          'twoFactor',
        ]);
      }
      expect(JSON.stringify(res.body)).not.toMatch(
        /passwordHash|argon2|refreshToken|secretCiphertext|sessions/i,
      );
    });

    it('filters by text, role and status, and paginates', async () => {
      expect((await list('?q=colin')).body.data.map((u: { email: string }) => u.email)).toEqual([
        'colin@users.example.test',
      ]);
      expect((await list('?q=EVALUATOR.EXAMPLE')).body.data).toHaveLength(0);
      expect((await list('?role=ADMIN')).body.data).toHaveLength(2);
      expect((await list('?role=AUTHOR&status=active')).body.data).toHaveLength(1);
      expect((await list('?status=inactive')).body.data).toHaveLength(0);
      const page = await list('?page=2&pageSize=3');
      expect(page.body.data).toHaveLength(1);
      expect(page.body.meta).toMatchObject({ page: 2, totalCount: 4 });
      for (const bad of ['?role=SUPERUSER', '?status=banned', '?pageSize=0'])
        expect((await list(bad)).status, bad).toBe(400);
    });
  });

  describe('deactivating', () => {
    beforeAll(async () => {
      await stepUpAdmin(admin);
    });

    it('validates the id and the reason, and reports unknown accounts', async () => {
      expect((await deactivate('not-a-uuid')).status).toBe(400);
      expect((await deactivate(author.id, { reason: 'short' })).status).toBe(400);
      expect((await deactivate(author.id, {})).status).toBe(400);
      expect((await deactivate(author.id, { reason: REASON, role: 'ADMIN' })).status).toBe(400); // strict body: no smuggling
      expect((await deactivate('00000000-0000-4000-8000-000000000000')).status).toBe(404);
    });

    it('refuses to deactivate yourself', async () => {
      const res = await deactivate(admin.id);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('CANNOT_DEACTIVATE_SELF');
      expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).isActive).toBe(
        true,
      );
    });

    it('deactivates an account and revokes every session in the same transaction, then locks them out everywhere', async () => {
      const second = await prisma.userSession.create({
        data: {
          userId: author.id,
          refreshTokenHash: 'x'.repeat(40),
          familyId: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
      expect(second.isRevoked).toBe(false);
      const since = new Date();
      const res = await deactivate(author.id);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        userId: author.id,
        isActive: false,
        sessionsRevoked: 2,
        vacatedSlots: [],
      });
      expect(
        await prisma.userSession.count({ where: { userId: author.id, isRevoked: false } }),
      ).toBe(0);

      // the existing access token stops working at once, and a fresh sign-in is refused
      const old = await api().get('/api/v1/papers').set('Authorization', author.auth);
      expect([401, 403]).toContain(old.status);
      const signIn = await request(app)
        .post('/api/v1/auth/login')
        .send({ portal: 'AUTHOR', email: author.email, password: TEST_PASSWORD });
      expect(signIn.status).toBe(403);
      expect(signIn.body.error.code).toBe('ACCOUNT_DISABLED');
      expect(signIn.headers['set-cookie']).toBeUndefined();

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'USER_DEACTIVATED', entityId: author.id, createdAt: { gte: since } },
      });
      expect(audit).toMatchObject({ userId: admin.id, userRole: 'ADMIN' });
      expect(audit.details).toMatchObject({
        reason: REASON,
        targetRole: 'AUTHOR',
        sessionsRevoked: 2,
        targetEmail: author.email,
      });
      expect(JSON.stringify(audit.details)).not.toMatch(/password|token/i);
    });

    it('cannot be repeated, and the deactivated account shows as inactive in the list', async () => {
      const again = await deactivate(author.id);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('ALREADY_INACTIVE');
      expect((await list('?status=inactive')).body.data.map((u: { id: string }) => u.id)).toEqual([
        author.id,
      ]);
    });

    it('also stops a deactivated evaluator acting through an old e-mailed invitation link', async () => {
      const writer = await createUser({ role: UserRole.AUTHOR });
      const other = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 20 });
      const paper = await submitPaperViaApi(writer, {
        title: 'A Manuscript Used To Test Deactivated Evaluators',
      });
      await screenPaper(admin, paper.id);
      outbox.clear();
      expect((await assignEvaluators(admin, paper.id, [evaluator, other])).status).toBe(201);
      const token = tokenFromEmail(outbox.to(evaluator.email)[0], INVITATION_TOKEN_PATTERN);

      expect((await api().get(`/api/v1/evaluator/invitations/${token}`)).status).toBe(200);
      expect((await deactivate(evaluator.id)).status).toBe(200);

      const unknown = await api().get(`/api/v1/evaluator/invitations/${'f'.repeat(64)}`);
      const preview = await api().get(`/api/v1/evaluator/invitations/${token}`);
      expect(preview.status).toBe(unknown.status);
      expect(preview.body.error.code).toBe(unknown.body.error.code); // indistinguishable from a bad link
      const respond = await api()
        .post(`/api/v1/evaluator/invitations/${token}/respond`)
        .send({ action: 'ACCEPT' });
      expect(respond.status).toBe(unknown.status);
      const assignment = await prisma.reviewAssignment.findFirstOrThrow({
        where: { evaluatorId: evaluator.id },
      });
      expect(assignment.status).toBe('CANCELLED'); // deactivation cancelled it; the old link changed nothing
    });
  });

  describe('the last active administrator', () => {
    it('cannot be removed by two administrators deactivating each other at the same moment', async () => {
      const first = await createUser({ role: UserRole.ADMIN });
      const second = await createUser({ role: UserRole.ADMIN });
      await stepUpAdmin(first);
      await stepUpAdmin(second);
      await prisma.user.updateMany({
        where: { id: { in: [admin.id, colleague.id] } },
        data: { isActive: false },
      }); // others out of the way
      const results = await Promise.all([
        deactivate(second.id, { reason: REASON }, first),
        deactivate(first.id, { reason: REASON }, second),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)?.body.error.code).toBe('LAST_ACTIVE_ADMIN');
      expect(await prisma.user.count({ where: { role: UserRole.ADMIN, isActive: true } })).toBe(1);
      await prisma.user.updateMany({ where: { role: UserRole.ADMIN }, data: { isActive: true } }); // restore for the next tests
    });

    it('is also protected by the database, against any other writer', async () => {
      // make `admin` the only active administrator
      await prisma.user.updateMany({
        where: { role: UserRole.ADMIN, id: { not: admin.id } },
        data: { isActive: false },
      });
      await expect(
        prisma.user.update({ where: { id: admin.id }, data: { isActive: false } }),
      ).rejects.toThrow(/last active administrator/i);
      await expect(
        prisma.user.update({ where: { id: admin.id }, data: { role: UserRole.AUTHOR } }),
      ).rejects.toThrow(/last active administrator/i);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).isActive).toBe(
        true,
      );

      // with a second administrator active, deactivating one is fine
      await prisma.user.update({ where: { id: colleague.id }, data: { isActive: true } });
      await expect(
        prisma.user.update({ where: { id: colleague.id }, data: { isActive: false } }),
      ).resolves.toBeDefined();
      await prisma.user.updateMany({ where: { role: UserRole.ADMIN }, data: { isActive: true } }); // restore for the next tests
    });
  });

  describe('reactivating and role safety', () => {
    it('reactivates an account (audited), after which it can sign in again', async () => {
      const since = new Date();
      const res = await reactivate(author.id);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        userId: author.id,
        isActive: true,
        sessionsRevoked: 0,
        vacatedSlots: [],
      });
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'USER_REACTIVATED', entityId: author.id, createdAt: { gte: since } },
      });
      expect(audit.details).toMatchObject({
        reason: 'Returned to the board after leave',
        targetRole: 'AUTHOR',
      });
      const signIn = await request(app)
        .post('/api/v1/auth/login')
        .send({ portal: 'AUTHOR', email: author.email, password: TEST_PASSWORD });
      expect(signIn.status).toBe(200);
      expect((await reactivate(author.id)).body.error.code).toBe('ALREADY_ACTIVE');
      expect((await reactivate(author.id, { reason: 'x' })).status).toBe(400);
    });

    it('offers no way to change a role or create an administrator', async () => {
      for (const attempt of [
        api().patch(`/api/v1/admin/users/${author.id}`).set(as(admin)).send({ role: 'ADMIN' }),
        api().put(`/api/v1/admin/users/${author.id}/role`).set(as(admin)).send({ role: 'ADMIN' }),
        api()
          .post('/api/v1/admin/users')
          .set(as(admin))
          .send({ email: 'new.admin@users.example.test', role: 'ADMIN' }),
      ]) {
        expect((await attempt).status).toBe(404);
      }
      expect((await prisma.user.findUniqueOrThrow({ where: { id: author.id } })).role).toBe(
        UserRole.AUTHOR,
      );
      expect(await prisma.user.count({ where: { role: UserRole.ADMIN } })).toBe(4); // unchanged: no admin was created here
    });
  });
});
