import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { resetAdminTwoFactor } from '../src/scripts/admin-2fa-reset.js';
import {
  TwoFactorService,
  MAX_FAILED_CODES,
} from '../src/modules/auth/two-factor/two-factor.service.js';
import { decryptSecret } from '../src/modules/auth/two-factor/secret-box.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { TEST_PASSWORD, createUser, type TestUser } from './helpers/factory.js';
import { codeNow, enrolAdmin, stepUpWithToken } from './helpers/two-factor.js';

/**
 * Mandatory administrator two-factor authentication: no session on a password alone, safe first enrolment, replay and
 * lockout protection, single-use recovery codes, and three ways back in after a lost device (recovery code, reset by
 * another administrator, server-side command).
 */
let ipCounter = 0;
const ip = () => `10.77.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

const post = (path: string, body: object, headers: Record<string, string> = {}) =>
  request(app).post(`/api/v1${path}`).set('X-Forwarded-For', ip()).set(headers).send(body);
const passwordStep = (email: string, password = TEST_PASSWORD) =>
  post('/auth/admin/login', { email, password });
const verify = (challengeToken: string, body: object) =>
  post('/auth/admin/login/verify', { challengeToken, ...body });
const enrolStart = (challengeToken: string, enrolmentCode: string) =>
  post('/auth/admin/2fa/enroll/start', { challengeToken, enrolmentCode });
const enrolConfirm = (challengeToken: string, code: string) =>
  post('/auth/admin/2fa/enroll/confirm', { challengeToken, code });

const csrf = { 'X-Requested-With': 'XMLHttpRequest' };
const withAuth = (token: string) => ({ Authorization: `Bearer ${token}`, ...csrf });

describe('administrator two-factor authentication', () => {
  let author: TestUser;
  let evaluator: TestUser;
  let admin: TestUser; // enrolled
  let secret: string;
  let recoveryCodes: string[];
  let colleague: TestUser; // a second enrolled administrator, who performs resets
  let colleagueSecret: string;

  /** A sign-in that bypasses the replay guard between steps (state setup, not under test). */
  const freshStep = async (user: TestUser) => {
    await prisma.adminTwoFactor.update({
      where: { userId: user.id },
      data: { lastUsedStep: null, failedAttempts: 0, lockedUntil: null },
    });
  };
  const challengeFor = async (user: TestUser): Promise<string> => {
    const res = await passwordStep(user.email);
    return res.body.data.challengeToken as string;
  };
  const signedIn = async (user: TestUser, userSecret: string) => {
    await freshStep(user);
    const res = await verify(await challengeFor(user), { code: codeNow(userSecret) });
    expect(res.status).toBe(200);
    return res.body.data.accessToken as string;
  };

  beforeAll(async () => {
    app.set('trust proxy', 1);
    await resetDatabase();
    author = await createUser({ role: UserRole.AUTHOR });
    evaluator = await createUser({ role: UserRole.EVALUATOR });
    admin = await createUser({ role: UserRole.ADMIN });
    colleague = await createUser({ role: UserRole.ADMIN });
    ({ secret, recoveryCodes } = await enrolAdmin(admin.id));
    ({ secret: colleagueSecret } = await enrolAdmin(colleague.id));
  });

  afterAll(async () => {
    app.set('trust proxy', false);
    await prisma.$disconnect();
  });

  describe('a password alone never opens a session', () => {
    it('answers with the second step required and no token, user or cookie', async () => {
      const res = await passwordStep(admin.email);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        status: 'TWO_FACTOR_REQUIRED',
        challengeToken: expect.any(String),
      });
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toMatch(/accessToken|refresh/);
    });

    it('asks an administrator without a second factor to enrol, and still issues no session', async () => {
      const unenrolled = await createUser({ role: UserRole.ADMIN });
      const res = await passwordStep(unenrolled.email);
      expect(res.body.data.status).toBe('ENROLLMENT_REQUIRED');
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('keeps wrong passwords, unknown accounts and other roles on the identical 401 (nothing about 2FA leaks)', async () => {
      for (const attempt of [
        passwordStep(admin.email, 'Wrong-Passw0rd!#'),
        passwordStep('nobody@nowhere.example.test'),
        passwordStep(author.email),
        passwordStep(evaluator.email),
      ]) {
        const res = await attempt;
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
        expect(JSON.stringify(res.body)).not.toMatch(/two.?factor|challenge/i);
      }
    });

    it('refuses a deactivated administrator at the second step even with a valid challenge and code', async () => {
      const temp = await createUser({ role: UserRole.ADMIN });
      const { secret: tempSecret } = await enrolAdmin(temp.id);
      const challenge = await challengeFor(temp);
      await prisma.user.update({ where: { id: temp.id }, data: { isActive: false } });
      const res = await verify(challenge, { code: codeNow(tempSecret) });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
      expect(res.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('the challenge token', () => {
    it('is not an access token, and an access token is not a challenge', async () => {
      const challenge = await challengeFor(admin);
      const asBearer = await request(app)
        .get('/api/v1/admin/2fa')
        .set('Authorization', `Bearer ${challenge}`);
      expect(asBearer.status).toBe(401);

      const access = await signedIn(admin, secret);
      const asChallenge = await verify(access, { code: codeNow(secret) });
      expect(asChallenge.status).toBe(401);
      expect(asChallenge.body.error.code).toBe('INVALID_CHALLENGE');
    });

    it('expires, and a forged or wrongly-purposed token is refused', async () => {
      const key = (await import('node:crypto'))
        .createHmac('sha256', env.JWT_ACCESS_SECRET)
        .update('admin-2fa-challenge')
        .digest('hex');
      const expired = jwt.sign({ sub: admin.id, purpose: 'admin-2fa' }, key, {
        algorithm: 'HS256',
        expiresIn: -10,
        issuer: env.JWT_ISSUER,
        audience: 'admin-2fa-challenge',
      });
      const wrongPurpose = jwt.sign({ sub: admin.id, purpose: 'something-else' }, key, {
        algorithm: 'HS256',
        expiresIn: '5m',
        issuer: env.JWT_ISSUER,
        audience: 'admin-2fa-challenge',
      });
      const forged = jwt.sign({ sub: admin.id, purpose: 'admin-2fa' }, 'attacker-key', {
        algorithm: 'HS256',
        expiresIn: '5m',
        issuer: env.JWT_ISSUER,
        audience: 'admin-2fa-challenge',
      });
      expect((await verify('garbage', { code: codeNow(secret) })).status).toBe(400); // fails validation first
      for (const token of [expired, wrongPurpose, forged]) {
        const res = await verify(token, { code: codeNow(secret) });
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('INVALID_CHALLENGE');
      }
    });
  });

  describe('signing in with an authenticator code', () => {
    it('opens a session with the right code: cookie, access token, audit with the factor used', async () => {
      await freshStep(admin);
      const since = new Date();
      const res = await verify(await challengeFor(admin), { code: codeNow(secret) });
      expect(res.status).toBe(200);
      expect(res.body.data.accessToken).toEqual(expect.any(String));
      expect(res.body.data.user.role).toBe('ADMIN');
      const cookie = (res.headers['set-cookie'] as unknown as string[]).join(';');
      expect(cookie).toMatch(/journal_refresh_token=.*HttpOnly.*SameSite=Strict/i);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'ADMIN_LOGIN_SUCCEEDED', userId: admin.id, createdAt: { gte: since } },
      });
      expect(audit.details).toMatchObject({ secondFactor: 'TOTP' });
    });

    it('lets a code be used once: replaying it fails, even in a parallel request', async () => {
      await freshStep(admin);
      const code = codeNow(secret);
      const [a, b] = await Promise.all([
        verify(await challengeFor(admin), { code }),
        verify(await challengeFor(admin), { code }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 401]);
      const replay = await verify(await challengeFor(admin), { code });
      expect(replay.status).toBe(401);
      expect(replay.body.error.code).toBe('INVALID_TWO_FACTOR_CODE');
    });

    it('accepts one step of clock drift but never goes backwards', async () => {
      await freshStep(admin);
      expect((await verify(await challengeFor(admin), { code: codeNow(secret, -1) })).status).toBe(
        200,
      );
      expect((await verify(await challengeFor(admin), { code: codeNow(secret, 0) })).status).toBe(
        200,
      );
      expect((await verify(await challengeFor(admin), { code: codeNow(secret, -1) })).status).toBe(
        401,
      );
    });

    it('rejects stale and wrong codes, and validates the shape of the request', async () => {
      await freshStep(admin);
      const challenge = await challengeFor(admin);
      expect((await verify(challenge, { code: codeNow(secret, -10) })).status).toBe(401);
      expect((await verify(challenge, { code: '000000' })).status).toBe(401);
      for (const body of [
        {},
        { code: '12345' },
        { code: 'abcdef' },
        { code: codeNow(secret), recoveryCode: 'AAAAA-BBBBB' },
        { code: codeNow(secret), extra: 1 },
      ]) {
        expect((await verify(challenge, body)).status, JSON.stringify(body)).toBe(400);
      }
    });

    it('does not let an administrator who has not enrolled use the verify step', async () => {
      const unenrolled = await createUser({ role: UserRole.ADMIN });
      const res = await verify(await challengeFor(unenrolled), { code: '123456' });
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('TWO_FACTOR_NOT_ENROLLED');
    });
  });

  describe('lockout and its recovery', () => {
    it('locks the account after five wrong codes, even for the right code, and audits it', async () => {
      const target = await createUser({ role: UserRole.ADMIN });
      const { secret: targetSecret } = await enrolAdmin(target.id);
      const since = new Date();
      const challenge = await challengeFor(target);
      for (let i = 1; i <= MAX_FAILED_CODES; i += 1) {
        expect((await verify(challenge, { code: '000000' })).status, `attempt ${i}`).toBe(401);
      }
      const locked = await verify(challenge, { code: codeNow(targetSecret) });
      expect(locked.status).toBe(429);
      expect(locked.body.error.code).toBe('TWO_FACTOR_LOCKED');
      expect(locked.headers['set-cookie']).toBeUndefined();

      const actions = (
        await prisma.auditLog.findMany({
          where: {
            userId: target.id,
            createdAt: { gte: since },
            action: { in: ['ADMIN_2FA_FAILED', 'ADMIN_2FA_LOCKED'] },
          },
          orderBy: { createdAt: 'asc' },
        })
      ).map((a) => a.action);
      expect(actions).toEqual([
        ...Array(MAX_FAILED_CODES - 1).fill('ADMIN_2FA_FAILED'),
        'ADMIN_2FA_LOCKED',
      ]);
      // the lock also applies to recovery codes and to the whole second step, not just TOTP
      const recoveryWhileLocked = await verify(challenge, { recoveryCode: 'AAAAA-BBBBB' });
      expect(recoveryWhileLocked.status).toBe(429);
    });

    it('recovers by itself when the lock period ends, and a success clears the failure count', async () => {
      const target = await createUser({ role: UserRole.ADMIN });
      const { secret: targetSecret } = await enrolAdmin(target.id);
      const challenge = await challengeFor(target);
      for (let i = 0; i < MAX_FAILED_CODES; i += 1) await verify(challenge, { code: '000000' });
      expect((await verify(challenge, { code: codeNow(targetSecret) })).status).toBe(429);

      await prisma.adminTwoFactor.update({
        where: { userId: target.id },
        data: { lockedUntil: new Date(Date.now() - 1000) },
      });
      expect((await verify(challenge, { code: codeNow(targetSecret) })).status).toBe(200);
      const row = await prisma.adminTwoFactor.findUniqueOrThrow({ where: { userId: target.id } });
      expect(row.failedAttempts).toBe(0);
      expect(row.lockedUntil).toBeNull();
    });

    it('counts failures across attempts: four wrong codes then a right one still works', async () => {
      const target = await createUser({ role: UserRole.ADMIN });
      const { secret: targetSecret } = await enrolAdmin(target.id);
      const challenge = await challengeFor(target);
      for (let i = 0; i < MAX_FAILED_CODES - 1; i += 1) await verify(challenge, { code: '000000' });
      expect((await verify(challenge, { code: codeNow(targetSecret) })).status).toBe(200);
    });

    it('rate-limits the second step per address, audited', async () => {
      const address = '10.99.99.99';
      let last = 0;
      for (let i = 0; i < 11; i += 1) {
        const res = await request(app)
          .post('/api/v1/auth/admin/login/verify')
          .set('X-Forwarded-For', address)
          .send({ challengeToken: 'x'.repeat(30), code: '000000' });
        last = res.status;
      }
      expect(last).toBe(429);
      const logged = await prisma.auditLog.findFirst({
        where: { action: 'ADMIN_2FA_RATE_LIMITED', ipAddress: address },
      });
      expect(logged).not.toBeNull();
    });
  });

  describe('first enrolment is open only with a one-time code issued out of band', () => {
    let target: TestUser;
    let enrolmentCode: string;

    beforeAll(async () => {
      target = await createUser({ role: UserRole.ADMIN });
      ({ enrolmentCode } = await prisma.$transaction((tx) =>
        TwoFactorService.openEnrolment(tx, target.id),
      ));
    });

    it('refuses to start without a code being open (a leaked password alone enrols nothing)', async () => {
      const noCode = await createUser({ role: UserRole.ADMIN });
      const res = await enrolStart(await challengeFor(noCode), 'AAAA-BBBB-CCCC-DDDD');
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ENROLMENT_NOT_OPEN');
    });

    it('refuses a wrong enrolment code and counts it toward the lockout', async () => {
      const res = await enrolStart(await challengeFor(target), 'AAAA-BBBB-CCCC-DDDD');
      expect(res.status).toBe(401);
      const row = await prisma.adminTwoFactor.findUniqueOrThrow({ where: { userId: target.id } });
      expect(row.failedAttempts).toBeGreaterThanOrEqual(1);
      expect(row.status).toBe('AWAITING_ENROLMENT');
    });

    it('refuses an expired enrolment code', async () => {
      const stale = await createUser({ role: UserRole.ADMIN });
      const { enrolmentCode: code } = await prisma.$transaction((tx) =>
        TwoFactorService.openEnrolment(tx, stale.id),
      );
      await prisma.adminTwoFactor.update({
        where: { userId: stale.id },
        data: { enrolmentCodeExpiresAt: new Date(Date.now() - 1000) },
      });
      expect((await enrolStart(await challengeFor(stale), code)).status).toBe(401);
    });

    it('completes: secret and QR URI, encrypted at rest, confirmed by the first code, then session and ten one-time recovery codes', async () => {
      const challenge = await challengeFor(target);
      const started = await enrolStart(challenge, enrolmentCode.toLowerCase().replace(/-/g, ' '));
      expect(started.status).toBe(200);
      const { secret: newSecret, otpauthUri } = started.body.data;
      expect(newSecret).toMatch(/^[A-Z2-7]{32}$/);
      expect(otpauthUri).toContain(`secret=${newSecret}`);
      expect(otpauthUri).toContain(encodeURIComponent(target.email));

      const row = await prisma.adminTwoFactor.findUniqueOrThrow({ where: { userId: target.id } });
      expect(row.status).toBe('PENDING_CONFIRMATION');
      expect(row.secretCiphertext).not.toContain(newSecret);
      expect(decryptSecret(target.id, row.secretCiphertext!)).toBe(newSecret);

      // not signed in yet, and a wrong confirmation code does not activate anything
      expect((await enrolConfirm(challenge, '000000')).status).toBe(401);
      expect(
        (await prisma.adminTwoFactor.findUniqueOrThrow({ where: { userId: target.id } })).status,
      ).toBe('PENDING_CONFIRMATION');

      const confirmed = await enrolConfirm(challenge, codeNow(newSecret));
      expect(confirmed.status).toBe(200);
      expect(confirmed.body.data.accessToken).toEqual(expect.any(String));
      expect(confirmed.body.data.recoveryCodes).toHaveLength(10);
      for (const code of confirmed.body.data.recoveryCodes)
        expect(code).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
      expect((confirmed.headers['set-cookie'] as unknown as string[]).join(';')).toMatch(
        /journal_refresh_token=/,
      );

      const after = await prisma.adminTwoFactor.findUniqueOrThrow({ where: { userId: target.id } });
      expect(after).toMatchObject({ status: 'ACTIVE', enrolmentCodeHash: null, failedAttempts: 0 });
      // recovery codes exist only as hashes: nothing in the database equals a plaintext code
      const stored = await prisma.adminRecoveryCode.findMany({ where: { userId: target.id } });
      expect(stored).toHaveLength(10);
      for (const code of confirmed.body.data.recoveryCodes as string[]) {
        expect(
          stored.some((s) => s.codeHash === code || s.codeHash === code.replace('-', '')),
        ).toBe(false);
      }
      expect(
        await prisma.auditLog.count({ where: { userId: target.id, action: 'ADMIN_2FA_ENROLLED' } }),
      ).toBe(1);

      // the enrolment code is spent: it cannot be used to enrol again
      const again = await enrolStart(await challengeFor(target), enrolmentCode);
      expect(again.status).toBe(409);
    });
  });

  describe('recovery codes', () => {
    it('sign an administrator in once each, in any case or grouping, and say how many remain', async () => {
      const [first, second] = recoveryCodes;
      const res = await verify(await challengeFor(admin), {
        recoveryCode: first.toLowerCase().replace('-', ' '),
      });
      expect(res.status).toBe(200);
      expect(res.body.data.recoveryCodesRemaining).toBe(9);
      expect(
        (
          await prisma.auditLog.findFirstOrThrow({
            where: { action: 'ADMIN_2FA_RECOVERY_CODE_USED', userId: admin.id },
          })
        ).details,
      ).toMatchObject({ recoveryCodesRemaining: 9 });

      const reuse = await verify(await challengeFor(admin), { recoveryCode: first });
      expect(reuse.status).toBe(401);
      expect(
        (await verify(await challengeFor(admin), { recoveryCode: second })).body.data
          .recoveryCodesRemaining,
      ).toBe(8);
    });

    it('can be regenerated only with a current authenticator code, and the old set stops working', async () => {
      const token = await signedIn(admin, secret);
      await freshStep(admin);
      await stepUpWithToken(token, secret); // the session itself must be stepped up before the body-level code check below
      await freshStep(admin);
      const wrong = await post('/admin/2fa/recovery-codes', { code: '000000' }, withAuth(token));
      expect(wrong.status).toBe(401);

      await freshStep(admin);
      const fresh = await post(
        '/admin/2fa/recovery-codes',
        { code: codeNow(secret) },
        withAuth(token),
      );
      expect(fresh.status).toBe(200);
      expect(fresh.body.data.recoveryCodes).toHaveLength(10);
      const old = recoveryCodes[2];
      expect((await verify(await challengeFor(admin), { recoveryCode: old })).status).toBe(401);
      expect(
        (
          await verify(await challengeFor(admin), {
            recoveryCode: fresh.body.data.recoveryCodes[0],
          })
        ).status,
      ).toBe(200);
      expect(
        await prisma.auditLog.count({
          where: { action: 'ADMIN_2FA_RECOVERY_CODES_REGENERATED', userId: admin.id },
        }),
      ).toBe(1);
    });

    it('show the administrator their own status and nobody else access to it', async () => {
      const token = await signedIn(admin, secret);
      const status = await request(app)
        .get('/api/v1/admin/2fa')
        .set('Authorization', `Bearer ${token}`);
      expect(status.body.data).toMatchObject({
        status: 'ACTIVE',
        recoveryCodesRemaining: expect.any(Number),
      });
      expect(JSON.stringify(status.body)).not.toMatch(/secret|ciphertext|hash/i);
      for (const who of [author, evaluator]) {
        expect(
          (await request(app).get('/api/v1/admin/2fa').set('Authorization', who.auth)).status,
        ).toBe(403);
      }
    });
  });

  describe('lost device and lost recovery codes: reset by another administrator', () => {
    let lost: TestUser;
    let lostSecret: string;
    const reset = (
      token: string,
      userId: string,
      reason = 'Lost phone and printed recovery codes',
    ) => post(`/admin/users/${userId}/2fa/reset`, { reason }, withAuth(token));

    beforeAll(async () => {
      lost = await createUser({ role: UserRole.ADMIN });
      ({ secret: lostSecret } = await enrolAdmin(lost.id));
    });

    it('works for another administrator: old sessions and factors die, a one-time code is handed back, everything audited', async () => {
      const lostToken = await signedIn(lost, lostSecret);
      expect(
        (await request(app).get('/api/v1/admin/2fa').set('Authorization', `Bearer ${lostToken}`))
          .status,
      ).toBe(200);

      const colleagueToken = await signedIn(colleague, colleagueSecret);
      await freshStep(colleague);
      await stepUpWithToken(colleagueToken, colleagueSecret);
      const res = await reset(colleagueToken, lost.id);
      expect(res.status).toBe(200);
      expect(res.body.data.enrolmentCode).toMatch(/^([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}$/);
      expect(res.body.data.sessionsRevoked).toBeGreaterThanOrEqual(1);

      // the locked-out administrator's session is gone and their old authenticator no longer works
      expect(
        (await request(app).get('/api/v1/admin/2fa').set('Authorization', `Bearer ${lostToken}`))
          .status,
      ).toBe(401);
      const step = await passwordStep(lost.email);
      expect(step.body.data.status).toBe('ENROLLMENT_REQUIRED');
      expect(
        (await verify(step.body.data.challengeToken, { code: codeNow(lostSecret) })).status,
      ).toBe(401);

      const entry = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'ADMIN_2FA_RESET', entityId: lost.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(entry).toMatchObject({ userId: colleague.id, userRole: 'ADMIN' });
      expect(entry.details).toMatchObject({
        reason: 'Lost phone and printed recovery codes',
        via: 'ADMIN',
      });
      expect(JSON.stringify(entry.details)).not.toContain(res.body.data.enrolmentCode);

      // the target enrols again with their password and the handed-over code
      const challenge = step.body.data.challengeToken as string;
      const started = await enrolStart(challenge, res.body.data.enrolmentCode);
      expect(started.status).toBe(200);
      const confirmed = await enrolConfirm(challenge, codeNow(started.body.data.secret));
      expect(confirmed.status).toBe(200);
      expect(confirmed.body.data.recoveryCodes).toHaveLength(10);
    });

    it('also frees an administrator whose account is locked out', async () => {
      const locked = await createUser({ role: UserRole.ADMIN });
      const { secret: lockedSecret } = await enrolAdmin(locked.id);
      const challenge = await challengeFor(locked);
      for (let i = 0; i < MAX_FAILED_CODES; i += 1) await verify(challenge, { code: '000000' });
      expect((await verify(challenge, { code: codeNow(lockedSecret) })).status).toBe(429);

      const colleagueToken = await signedIn(colleague, colleagueSecret);
      await freshStep(colleague);
      await stepUpWithToken(colleagueToken, colleagueSecret);
      const result = await reset(colleagueToken, locked.id);
      expect(result.status).toBe(200);
      const row = await prisma.adminTwoFactor.findUniqueOrThrow({ where: { userId: locked.id } });
      expect(row).toMatchObject({
        status: 'AWAITING_ENROLMENT',
        lockedUntil: null,
        failedAttempts: 0,
        secretCiphertext: null,
      });
    });

    it('is never available for yourself, to other roles, or without a proper reason', async () => {
      const token = await signedIn(colleague, colleagueSecret);
      await freshStep(colleague);
      await stepUpWithToken(token, colleagueSecret);
      const self = await reset(token, colleague.id);
      expect(self.status).toBe(403);
      expect(self.body.error.code).toBe('CANNOT_RESET_OWN_TWO_FACTOR');
      expect(
        (await prisma.adminTwoFactor.findUniqueOrThrow({ where: { userId: colleague.id } })).status,
      ).toBe('ACTIVE');

      for (const who of [author, evaluator]) {
        expect(
          (
            await post(
              `/admin/users/${lost.id}/2fa/reset`,
              { reason: 'Some long enough reason' },
              { Authorization: who.auth, ...csrf },
            )
          ).status,
        ).toBe(403);
      }
      expect((await reset(token, author.id)).status).toBe(404); // only administrators have a second factor to reset
      expect((await reset(token, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
      expect((await reset(token, lost.id, 'short')).status).toBe(400);
      const crossOrigin = await request(app)
        .post(`/api/v1/admin/users/${lost.id}/2fa/reset`)
        .set('Authorization', `Bearer ${token}`)
        .set('Origin', 'https://evil.example')
        .set('Content-Type', 'text/plain')
        .send('{"reason":"A perfectly fine reason"}');
      expect([400, 403]).toContain(crossOrigin.status);
    });
  });

  describe('lost everything and no other administrator: the server-side command', () => {
    it('resets the sole administrator, who then enrols again; audited as the system', async () => {
      await resetDatabase();
      const sole = await createUser({
        role: UserRole.ADMIN,
        email: 'sole.editor@journal.example.test',
      });
      const { secret: soleSecret } = await enrolAdmin(sole.id);
      const challenge = await challengeFor(sole);
      for (let i = 0; i < MAX_FAILED_CODES; i += 1) await verify(challenge, { code: '000000' });
      expect((await verify(challenge, { code: codeNow(soleSecret) })).status).toBe(429); // locked out, nobody else to ask

      const result = await resetAdminTwoFactor('Sole.Editor@journal.example.test');
      expect(result.enrolmentCode).toMatch(/^([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}$/);

      const step = await passwordStep(sole.email);
      expect(step.body.data.status).toBe('ENROLLMENT_REQUIRED');
      const started = await enrolStart(step.body.data.challengeToken, result.enrolmentCode);
      expect(started.status).toBe(200);
      expect(
        (await enrolConfirm(step.body.data.challengeToken, codeNow(started.body.data.secret)))
          .status,
      ).toBe(200);

      const entry = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'ADMIN_2FA_RESET' },
      });
      expect(entry).toMatchObject({ userId: null, userRole: 'SYSTEM' });
      expect(entry.details).toMatchObject({ via: 'SERVER_COMMAND' });
    });

    it('refuses unknown addresses and accounts that are not administrators', async () => {
      const someAuthor = await createUser({
        role: UserRole.AUTHOR,
        email: 'just.an.author@journal.example.test',
      });
      await expect(resetAdminTwoFactor('nobody@journal.example.test')).rejects.toThrow(
        /No administrator/,
      );
      await expect(resetAdminTwoFactor(someAuthor.email)).rejects.toThrow(/No administrator/);
    });
  });

  describe('database guards', () => {
    it('only administrators can own two-factor data, and an ACTIVE setup must have a secret', async () => {
      const notAdmin = await createUser({ role: UserRole.EVALUATOR });
      await expect(prisma.adminTwoFactor.create({ data: { userId: notAdmin.id } })).rejects.toThrow(
        /only belong to an administrator/i,
      );
      await expect(
        prisma.adminRecoveryCode.create({
          data: { userId: notAdmin.id, codeHash: 'x'.repeat(64) },
        }),
      ).rejects.toThrow(/only belong to an administrator/i);

      const adminUser = await createUser({ role: UserRole.ADMIN });
      await expect(
        prisma.adminTwoFactor.create({ data: { userId: adminUser.id, status: 'ACTIVE' } }),
      ).rejects.toThrow();
      await expect(
        prisma.adminTwoFactor.create({ data: { userId: adminUser.id, failedAttempts: -1 } }),
      ).rejects.toThrow();
    });
  });
});
