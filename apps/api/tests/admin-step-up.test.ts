import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@prisma/client';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { MAX_FAILED_CODES } from '../src/modules/auth/two-factor/two-factor.service.js';
import { requireRecentStepUp } from '../src/middlewares/require-recent-step-up.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser } from './helpers/factory.js';
import {
  adminSignIn,
  codeNow,
  enrolAdmin,
  stepUpAdmin,
  stepUpWithToken,
} from './helpers/two-factor.js';

/**
 * Recent-2FA step-up for sensitive admin actions (docs/STEP_UP_DESIGN.md). Covers the middleware itself (with
 * an injected clock), every one of the 12 protected routes, the step-up endpoint's own failure modes, and the
 * scope and lifetime of a step-up (sessions, refresh rotation, sign-out).
 */

const currentSession = (userId: string) =>
  prisma.userSession.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: 'desc' } });

const clearReplayGuard = (userId: string) =>
  prisma.adminTwoFactor.update({
    where: { userId },
    data: { lastUsedStep: null, failedAttempts: 0, lockedUntil: null },
  });

function fakeResponse(): Response & { statusCode: number; body: unknown } {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      return res;
    },
  };
  return res as unknown as Response & { statusCode: number; body: unknown };
}

describe('requireRecentStepUp middleware (unit, injectable clock)', () => {
  it('admits a session stepped up exactly at the boundary, refuses one second past it', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    const session = await currentSession(admin.id);
    const verifiedAt = new Date('2026-01-01T00:00:00.000Z');
    await prisma.userSession.update({
      where: { id: session.id },
      data: { stepUpVerifiedAt: verifiedAt },
    });
    const req = { user: { sessionId: session.id } } as unknown as Request;

    const next1 = vi.fn();
    const atBoundary = fakeResponse();
    await requireRecentStepUp(300, () => new Date(verifiedAt.getTime() + 300_000))(
      req,
      atBoundary,
      next1 as unknown as NextFunction,
    );
    expect(next1).toHaveBeenCalledTimes(1);
    expect(atBoundary.statusCode).toBe(0); // untouched: the middleware never wrote a response

    const next2 = vi.fn();
    const pastBoundary = fakeResponse();
    await requireRecentStepUp(300, () => new Date(verifiedAt.getTime() + 300_001))(
      req,
      pastBoundary,
      next2 as unknown as NextFunction,
    );
    expect(next2).not.toHaveBeenCalled();
    expect(pastBoundary.statusCode).toBe(403);
    expect(pastBoundary.body).toMatchObject({ error: { code: 'STEP_UP_REQUIRED' } });
  });

  it('refuses a session that has never stepped up', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    const session = await currentSession(admin.id);
    const req = { user: { sessionId: session.id } } as unknown as Request;
    const next = vi.fn();
    const res = fakeResponse();
    await requireRecentStepUp(300, () => new Date())(req, res, next as unknown as NextFunction);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it('refuses a session id that does not exist, and requires req.user at all', async () => {
    const req1 = { user: { sessionId: crypto.randomUUID() } } as unknown as Request;
    const next1 = vi.fn();
    const res1 = fakeResponse();
    await requireRecentStepUp()(req1, res1, next1 as unknown as NextFunction);
    expect(next1).not.toHaveBeenCalled();
    expect(res1.statusCode).toBe(403);

    const req2 = {} as unknown as Request;
    const next2 = vi.fn();
    const res2 = fakeResponse();
    await requireRecentStepUp()(req2, res2, next2 as unknown as NextFunction);
    expect(next2).not.toHaveBeenCalled();
    expect(res2.statusCode).toBe(401);
  });
});

/** Exactly the 12 routes docs/STEP_UP_DESIGN.md names as sensitive. */
const SENSITIVE_ROUTES: Array<{
  name: string;
  method: 'post' | 'put' | 'delete';
  path: () => string;
}> = [
  {
    name: 'direct-publish',
    method: 'post',
    path: () => `/api/v1/admin/papers/${crypto.randomUUID()}/direct-publish`,
  },
  {
    name: '2fa-reset',
    method: 'post',
    path: () => `/api/v1/admin/users/${crypto.randomUUID()}/2fa/reset`,
  },
  {
    name: 'user-deactivate',
    method: 'post',
    path: () => `/api/v1/admin/users/${crypto.randomUUID()}/deactivate`,
  },
  {
    name: 'publication-publish',
    method: 'post',
    path: () => `/api/v1/admin/publications/${crypto.randomUUID()}/publish`,
  },
  {
    name: 'publication-publish-online-first',
    method: 'post',
    path: () => `/api/v1/admin/publications/${crypto.randomUUID()}/publish-online-first`,
  },
  {
    name: 'publication-unpublish',
    method: 'post',
    path: () => `/api/v1/admin/publications/${crypto.randomUUID()}/unpublish`,
  },
  { name: 'archive-settings', method: 'put', path: () => '/api/v1/admin/archive/settings' },
  {
    name: 'issue-schedule',
    method: 'post',
    path: () => `/api/v1/admin/archive/issues/${crypto.randomUUID()}/schedule`,
  },
  {
    name: 'issue-release',
    method: 'post',
    path: () => `/api/v1/admin/archive/issues/${crypto.randomUUID()}/release`,
  },
  {
    name: 'conference-delete',
    method: 'delete',
    path: () => `/api/v1/admin/conferences/${crypto.randomUUID()}`,
  },
  {
    name: 'conference-publish',
    method: 'post',
    path: () => `/api/v1/admin/conferences/${crypto.randomUUID()}/publish`,
  },
  {
    name: 'conference-archive',
    method: 'post',
    path: () => `/api/v1/admin/conferences/${crypto.randomUUID()}/archive`,
  },
];

describe('every sensitive admin route', () => {
  it('is exactly the 12 routes the design names', () => {
    expect(SENSITIVE_ROUTES).toHaveLength(12);
  });

  it('refuses every one of them without a recent step-up, before any other check', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    for (const route of SENSITIVE_ROUTES) {
      const res = await api()[route.method](route.path()).set('Authorization', admin.auth).send({});
      expect([res.status, res.body.error?.code], route.name).toEqual([403, 'STEP_UP_REQUIRED']);
    }
  });

  it('admits every one of them past the gate once the admin has stepped up', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    await stepUpAdmin(admin);
    for (const route of SENSITIVE_ROUTES) {
      const res = await api()[route.method](route.path()).set('Authorization', admin.auth).send({});
      expect(res.body.error?.code, route.name).not.toBe('STEP_UP_REQUIRED');
    }
  });
});

/**
 * Eight routine editorial/account actions added to the gate on 2026-11-30, after a read-only audit of every
 * admin mutation found them irreversible, destructive or security/access-relevant and not already covered.
 * Same two-sided proof as the original 12, kept in a separate table and test so the "is exactly the 12
 * routes" assertion above still documents the original set precisely.
 */
const NEWLY_PROTECTED_ROUTES: Array<{
  name: string;
  method: 'post' | 'put' | 'delete' | 'get';
  path: () => string;
}> = [
  { name: '2fa-recovery-codes', method: 'post', path: () => '/api/v1/admin/2fa/recovery-codes' },
  {
    name: 'user-reactivate',
    method: 'post',
    path: () => `/api/v1/admin/users/${crypto.randomUUID()}/reactivate`,
  },
  { name: 'evaluator-invite', method: 'post', path: () => '/api/v1/admin/evaluators/invite' },
  {
    name: 'evaluator-application-approve',
    method: 'post',
    path: () => `/api/v1/admin/evaluator-applications/${crypto.randomUUID()}/approve`,
  },
  {
    name: 'decision-override',
    method: 'post',
    path: () => `/api/v1/admin/papers/${crypto.randomUUID()}/decisions/override`,
  },
  {
    name: 'issue-close',
    method: 'post',
    path: () => `/api/v1/admin/archive/issues/${crypto.randomUUID()}/close`,
  },
  {
    name: 'volume-close',
    method: 'post',
    path: () => `/api/v1/admin/archive/volumes/${crypto.randomUUID()}/close`,
  },
  { name: 'audit-logs-export', method: 'get', path: () => '/api/v1/admin/audit-logs/export' },
];

describe('the eight routes added to the gate on 2026-11-30', () => {
  it('is exactly those eight', () => {
    expect(NEWLY_PROTECTED_ROUTES).toHaveLength(8);
  });

  it('refuses every one of them without a recent step-up, before any other check', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    for (const route of NEWLY_PROTECTED_ROUTES) {
      const res = await api()[route.method](route.path()).set('Authorization', admin.auth).send({});
      expect([res.status, res.body.error?.code], route.name).toEqual([403, 'STEP_UP_REQUIRED']);
    }
  });

  it('admits every one of them past the gate once the admin has stepped up', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    await stepUpAdmin(admin);
    for (const route of NEWLY_PROTECTED_ROUTES) {
      const res = await api()[route.method](route.path()).set('Authorization', admin.auth).send({});
      expect(res.body.error?.code, route.name).not.toBe('STEP_UP_REQUIRED');
    }
  });
});

/**
 * Multi-journal support, chunk 3 (AGENTS.md §3.6): archive, unarchive and delete a journal are irreversible
 * or security-relevant in the same way archive/delete already are for a conference. Same two-sided proof.
 */
const MULTI_JOURNAL_STEP_UP_ROUTES: Array<{
  name: string;
  method: 'post' | 'put' | 'delete' | 'get';
  path: () => string;
}> = [
  {
    name: 'journal-archive',
    method: 'post',
    path: () => `/api/v1/admin/journals/${crypto.randomUUID()}/archive`,
  },
  {
    name: 'journal-unarchive',
    method: 'post',
    path: () => `/api/v1/admin/journals/${crypto.randomUUID()}/unarchive`,
  },
  {
    name: 'journal-delete',
    method: 'delete',
    path: () => `/api/v1/admin/journals/${crypto.randomUUID()}`,
  },
];

describe('the three journal routes added to the gate in multi-journal chunk 3', () => {
  it('is exactly those three', () => {
    expect(MULTI_JOURNAL_STEP_UP_ROUTES).toHaveLength(3);
  });

  it('refuses every one of them without a recent step-up, before any other check', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    for (const route of MULTI_JOURNAL_STEP_UP_ROUTES) {
      const res = await api()[route.method](route.path()).set('Authorization', admin.auth).send({});
      expect([res.status, res.body.error?.code], route.name).toEqual([403, 'STEP_UP_REQUIRED']);
    }
  });

  it('admits every one of them past the gate once the admin has stepped up', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    await stepUpAdmin(admin);
    for (const route of MULTI_JOURNAL_STEP_UP_ROUTES) {
      const res = await api()[route.method](route.path()).set('Authorization', admin.auth).send({});
      expect(res.body.error?.code, route.name).not.toBe('STEP_UP_REQUIRED');
    }
  });
});

describe('POST /auth/admin/step-up', () => {
  it('rejects a wrong code: audited, no side effect on the gate, the code itself never recorded', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    await enrolAdmin(admin.id);
    const res = await api()
      .post('/api/v1/auth/admin/step-up')
      .set('Authorization', admin.auth)
      .send({ code: '000000' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TWO_FACTOR_CODE');
    expect((await currentSession(admin.id)).stepUpVerifiedAt).toBeNull();
    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'ADMIN_STEP_UP_FAILED', userId: admin.id },
    });
    expect(entry.details).toMatchObject({ reason: 'BAD_TOTP_CODE' });
    expect(JSON.stringify(entry.details)).not.toContain('000000');
  });

  it('rejects a replayed code, exactly like sign-in, and leaves the earlier step-up untouched', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    const secret = await stepUpAdmin(admin); // consumes this time step
    const stepUpAt = (await currentSession(admin.id)).stepUpVerifiedAt;

    const res = await api()
      .post('/api/v1/auth/admin/step-up')
      .set('Authorization', admin.auth)
      .send({ code: codeNow(secret) }); // same step, already used
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TWO_FACTOR_CODE');
    expect((await currentSession(admin.id)).stepUpVerifiedAt).toEqual(stepUpAt);
  });

  it('locks out after too many wrong codes, like sign-in; the sensitive route stays closed throughout', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    const { secret } = await enrolAdmin(admin.id);
    for (let i = 0; i < MAX_FAILED_CODES; i += 1) {
      const res = await api()
        .post('/api/v1/auth/admin/step-up')
        .set('Authorization', admin.auth)
        .send({ code: '000000' });
      expect(res.status, `attempt ${i + 1}`).toBe(401);
    }
    const lockedAttempt = await api()
      .post('/api/v1/auth/admin/step-up')
      .set('Authorization', admin.auth)
      .send({ code: codeNow(secret) }); // a GENUINELY correct code, still refused while locked
    expect(lockedAttempt.status).toBe(429);
    expect(lockedAttempt.body.error.code).toBe('TWO_FACTOR_LOCKED');
    expect((await currentSession(admin.id)).stepUpVerifiedAt).toBeNull();
    await prisma.auditLog.findFirstOrThrow({
      where: { action: 'ADMIN_STEP_UP_LOCKED', userId: admin.id },
    });
  });

  it('refuses an admin with no 2FA enrolled, and the sensitive route stays permanently closed to them', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN }); // never enrolled
    const res = await api()
      .post('/api/v1/auth/admin/step-up')
      .set('Authorization', admin.auth)
      .send({ code: '123456' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TWO_FACTOR_NOT_ENROLLED');
    const gate = await api()
      .post(`/api/v1/admin/papers/${crypto.randomUUID()}/direct-publish`)
      .set('Authorization', admin.auth)
      .send({});
    expect([gate.status, gate.body.error?.code]).toEqual([403, 'STEP_UP_REQUIRED']);
  });

  it('refuses a non-admin role, and refuses an anonymous caller', async () => {
    await resetDatabase();
    const author = await createUser({ role: UserRole.AUTHOR });
    const anonymous = await api().post('/api/v1/auth/admin/step-up').send({ code: '123456' });
    expect(anonymous.status).toBe(401);
    const asAuthor = await api()
      .post('/api/v1/auth/admin/step-up')
      .set('Authorization', author.auth)
      .send({ code: '123456' });
    expect(asAuthor.status).toBe(403);
  });

  it('never writes the submitted code or the TOTP secret to the audit log or the console', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    const { secret } = await enrolAdmin(admin.id);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const code = codeNow(secret);
      const res = await api()
        .post('/api/v1/auth/admin/step-up')
        .set('Authorization', admin.auth)
        .send({ code });
      expect(res.status).toBe(200);

      const entries = await prisma.auditLog.findMany({ where: { userId: admin.id } });
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) {
        expect(JSON.stringify(entry.details)).not.toContain(code);
        expect(JSON.stringify(entry.details)).not.toContain(secret);
      }
      for (const call of [...logSpy.mock.calls, ...errorSpy.mock.calls]) {
        const text = call.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' ');
        expect(text).not.toContain(code);
        expect(text).not.toContain(secret);
      }
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});

describe('the scope and lifetime of a step-up', () => {
  it('is scoped to exactly one session: a concurrent sign-in, or a fresh login, must step up on its own', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    const { secret } = await enrolAdmin(admin.id);
    await stepUpAdmin(admin, secret);

    const other = await adminSignIn(admin.email, secret);
    expect(other.status).toBe(200);
    const otherToken = other.body.data.accessToken as string;
    const viaOther = await api()
      .post(`/api/v1/admin/papers/${crypto.randomUUID()}/direct-publish`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({});
    expect([viaOther.status, viaOther.body.error?.code]).toEqual([403, 'STEP_UP_REQUIRED']);

    // the original session is unaffected: this is scoping, not a step-up that silently stopped working
    const viaOriginal = await api()
      .post(`/api/v1/admin/papers/${crypto.randomUUID()}/direct-publish`)
      .set('Authorization', admin.auth)
      .send({});
    expect(viaOriginal.body.error?.code).not.toBe('STEP_UP_REQUIRED');
  });

  it('survives a refresh-token rotation within the same session family', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    const { secret } = await enrolAdmin(admin.id);
    const signIn = await adminSignIn(admin.email, secret);
    expect(signIn.status).toBe(200);
    const cookie = signIn.headers['set-cookie'];
    const token = signIn.body.data.accessToken as string;
    await clearReplayGuard(admin.id); // adminSignIn just consumed this time step
    await stepUpWithToken(token, secret);

    const refreshed = await api()
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'XMLHttpRequest');
    expect(refreshed.status).toBe(200);
    const newToken = refreshed.body.data.accessToken as string;
    expect(newToken).not.toBe(token);

    const res = await api()
      .post(`/api/v1/admin/papers/${crypto.randomUUID()}/direct-publish`)
      .set('Authorization', `Bearer ${newToken}`)
      .send({});
    expect(res.body.error?.code).not.toBe('STEP_UP_REQUIRED');
  });

  it('is not carried over when a lost refresh answer is retried', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    const { secret } = await enrolAdmin(admin.id);
    const signIn = await adminSignIn(admin.email, secret);
    await clearReplayGuard(admin.id);
    await stepUpWithToken(signIn.body.data.accessToken as string, secret);
    const refresh = () =>
      api()
        .post('/api/v1/auth/refresh')
        .set('Cookie', signIn.headers['set-cookie'])
        .set('X-Requested-With', 'XMLHttpRequest');

    expect((await refresh()).status).toBe(200); // the answer that never arrives
    const retried = await refresh();
    expect(retried.status).toBe(200);

    const res = await api()
      .post(`/api/v1/admin/papers/${crypto.randomUUID()}/direct-publish`)
      .set('Authorization', `Bearer ${retried.body.data.accessToken as string}`)
      .send({});
    expect([res.status, res.body.error?.code]).toEqual([403, 'STEP_UP_REQUIRED']);
  });

  it('a signed-out session cannot be reused at all, and a later sign-in starts unstepped', async () => {
    await resetDatabase();
    const admin = await createUser({ role: UserRole.ADMIN });
    const { secret } = await enrolAdmin(admin.id);
    const signIn = await adminSignIn(admin.email, secret);
    const token = signIn.body.data.accessToken as string;
    await clearReplayGuard(admin.id);
    await stepUpWithToken(token, secret);

    const loggedOut = await api()
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${token}`)
      .send();
    expect(loggedOut.status).toBe(200);

    const reused = await api()
      .post(`/api/v1/admin/papers/${crypto.randomUUID()}/direct-publish`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(reused.status).toBe(401); // the session itself is gone, not merely unstepped

    const again = await adminSignIn(admin.email, secret);
    expect(again.status).toBe(200);
    const freshToken = again.body.data.accessToken as string;
    const res = await api()
      .post(`/api/v1/admin/papers/${crypto.randomUUID()}/direct-publish`)
      .set('Authorization', `Bearer ${freshToken}`)
      .send({});
    expect([res.status, res.body.error?.code]).toEqual([403, 'STEP_UP_REQUIRED']);
  });
});

/**
 * Polish batch 1, item 1: `POST /auth/admin/step-up` is now gated by TWO independent rate limiters chained
 * together — the pre-existing per-IP one (`adminTwoFactorRateLimiter`, shared with the other 2FA routes,
 * unchanged) and a new per-user one (`adminStepUpUserRateLimiter`, step-up only). Both run before the
 * controller, and both only count non-2xx responses, so neither changes the existing TOTP lockout
 * (`MAX_FAILED_CODES` = 5, per account) or the ordinary success path. The 429 body is identical regardless
 * of which limiter trips (`TOO_MANY_REQUESTS`, the same generic message) — nothing reveals which key, or
 * whether the account/IP exists, to the caller.
 */
describe('step-up rate limiting: per user AND per IP (polish batch 1, item 1)', () => {
  // These tests need distinct source IPs to actually arrive as distinct keys, which requires the app to
  // honour X-Forwarded-For — off by default (env.TRUST_PROXY=false); admin-two-factor.test.ts's own
  // "rate-limits the second step per address" test establishes the same pattern. Scoped to this describe
  // block only, restored immediately after, so no other test in this file is affected.
  beforeAll(() => {
    app.set('trust proxy', 1);
  });
  afterAll(() => {
    app.set('trust proxy', false);
  });

  it('one admin is limited across many different source IPs (the per-user key), beyond what the per-IP key alone could ever catch', async () => {
    await resetDatabase();
    const userCap = env.ADMIN_STEP_UP_MAX_FAILED_PER_USER;
    const admin = await createUser({ role: UserRole.ADMIN });
    await enrolAdmin(admin.id);

    const statuses: Array<{ status: number; code: string | undefined }> = [];
    for (let i = 0; i < userCap + 1; i += 1) {
      const res = await api()
        .post('/api/v1/auth/admin/step-up')
        .set('Authorization', admin.auth)
        .set('X-Forwarded-For', `10.77.1.${i + 1}`) // a fresh, never-reused IP every single attempt
        .send({ code: '000000' });
      statuses.push({ status: res.status, code: res.body.error?.code });
    }

    // Every one of these requests came from an IP seen exactly once, so the per-IP limiter (cap well above
    // userCap in this suite's config) never has a chance to fire on its own — only the per-account TOTP
    // lockout (first MAX_FAILED_CODES) and then the new per-user rate limiter can explain what happens next.
    for (let i = 0; i < MAX_FAILED_CODES; i += 1) {
      expect(statuses[i], `attempt ${i + 1}`).toEqual({
        status: 401,
        code: 'INVALID_TWO_FACTOR_CODE',
      });
    }
    for (let i = MAX_FAILED_CODES; i < userCap; i += 1) {
      expect(statuses[i], `attempt ${i + 1}`).toEqual({ status: 429, code: 'TWO_FACTOR_LOCKED' });
    }
    // The (userCap + 1)th attempt is the one the per-user key alone can explain: the account lockout and the
    // (never-reused) per-IP limiter both already permit it, yet it is refused — with the rate limiter's own
    // error code, not the lockout's — because this one admin's own budget, tracked across every IP, is spent.
    expect(statuses[userCap]).toEqual({ status: 429, code: 'TOO_MANY_REQUESTS' });
  });

  it('many different admins failing once each from the same shared IP do not lock each other out below the IP cap — only once that shared cap is itself spent does a brand-new admin on that IP get refused', async () => {
    await resetDatabase();
    const ipCap = env.ADMIN_2FA_MAX_FAILED_PER_IP;
    const sharedIp = '10.88.2.1';

    for (let i = 0; i < ipCap; i += 1) {
      const admin = await createUser({ role: UserRole.ADMIN });
      await enrolAdmin(admin.id);
      const res = await api()
        .post('/api/v1/auth/admin/step-up')
        .set('Authorization', admin.auth)
        .set('X-Forwarded-For', sharedIp)
        .send({ code: '000000' });
      // Each admin's own per-user budget (and their own account lockout) is untouched by the OTHER admins who
      // share this IP: a single wrong code from a fresh account is just a fresh account's first wrong code.
      expect([res.status, res.body.error?.code], `admin ${i + 1} on the shared IP`).toEqual([
        401,
        'INVALID_TWO_FACTOR_CODE',
      ]);
    }

    // A brand-new admin — never enrolled before this moment, zero failures of their own on either key — makes
    // their very first step-up attempt ever, from the same shared IP that the ipCap admins above just spent.
    const freshAdmin = await createUser({ role: UserRole.ADMIN });
    await enrolAdmin(freshAdmin.id);
    const blocked = await api()
      .post('/api/v1/auth/admin/step-up')
      .set('Authorization', freshAdmin.auth)
      .set('X-Forwarded-For', sharedIp)
      .send({ code: '000000' });
    expect([blocked.status, blocked.body.error?.code]).toEqual([429, 'TOO_MANY_REQUESTS']);
  });
});
