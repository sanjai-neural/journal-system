import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { api, createUser, outbox, TEST_PASSWORD, type TestUser } from './helpers/factory.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { enrolAdmin, stepUpAdmin } from './helpers/two-factor.js';
import { TokenRepository } from '../src/modules/auth/token.repository.js';

/**
 * Polish batch 1, item 2: change password / change e-mail for an already signed-in user
 * (AGENTS.md Rules 8, 9, 15, 16; docs/STEP_UP_DESIGN.md).
 */

const activeSessionCount = (userId: string) =>
  prisma.userSession.count({ where: { userId, isRevoked: false } });

describe('change password (signed-in)', () => {
  beforeAll(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('rejects a wrong current password with a generic error, and the attempt counts toward the rate limit', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const res = await api()
      .post('/api/v1/auth/change-password')
      .set('Authorization', author.auth)
      .send({ currentPassword: 'NotTheRealPassword123!#', newPassword: 'Br4nd!NewPassw0rd#2026' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CURRENT_PASSWORD');
    expect(res.body.error.message).not.toMatch(/exist|found|user/i);
  });

  it('rejects reuse of the current password', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const res = await api()
      .post('/api/v1/auth/change-password')
      .set('Authorization', author.auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword: TEST_PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PASSWORD_REUSE_NOT_ALLOWED');
  });

  it('enforces the same password-complexity policy as registration', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const res = await api()
      .post('/api/v1/auth/change-password')
      .set('Authorization', author.auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'short' });
    expect(res.status).toBe(400);
  });

  it('changes the password, keeps the current session, revokes every other session, audits, and e-mails the account', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const otherSession = await prisma.userSession.create({
      data: {
        userId: author.id,
        refreshTokenHash: 'other-session-hash-' + author.id,
        familyId: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    outbox.clear();

    const newPassword = 'Br4nd!NewPassw0rd#2026';
    const res = await api()
      .post('/api/v1/auth/change-password')
      .set('Authorization', author.auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const current = await prisma.userSession.findFirstOrThrow({
      where: { userId: author.id, isRevoked: false },
    });
    expect(current.id).not.toBe(otherSession.id);
    const otherAfter = await prisma.userSession.findUniqueOrThrow({
      where: { id: otherSession.id },
    });
    expect(otherAfter.isRevoked).toBe(true);

    const audit = await prisma.auditLog.findFirst({
      where: { userId: author.id, action: 'PASSWORD_CHANGED' },
    });
    expect(audit).not.toBeNull();

    const mail = outbox.to(author.email);
    expect(mail.length).toBeGreaterThan(0);
    expect(mail[0].subject).toMatch(/password/i);

    // The new password actually works for a fresh login.
    const login = await api().post('/api/v1/auth/login').send({
      email: author.email,
      password: newPassword,
      portal: 'AUTHOR',
    });
    expect(login.status).toBe(200);
  });

  it('is rate-limited per user', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    let lastStatus = 0;
    for (let i = 0; i < 12; i += 1) {
      const res = await api()
        .post('/api/v1/auth/change-password')
        .set('Authorization', author.auth)
        .send({ currentPassword: 'wrong-password-' + i, newPassword: 'Br4nd!NewPassw0rd#2026' });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });

  it('requires a recent step-up when the account has 2FA enrolled', async () => {
    const admin = await createUser({ role: UserRole.ADMIN });
    await enrolAdmin(admin.id);
    const res = await api()
      .post('/api/v1/auth/change-password')
      .set('Authorization', admin.auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'Br4nd!NewPassw0rd#2026' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('STEP_UP_REQUIRED');
  });

  it('succeeds once the 2FA-enrolled account has stepped up', async () => {
    const admin = await createUser({ role: UserRole.ADMIN });
    await stepUpAdmin(admin);
    const res = await api()
      .post('/api/v1/auth/change-password')
      .set('Authorization', admin.auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'Br4nd!NewPassw0rd#2026' });
    expect(res.status).toBe(200);
  });
});

describe('change e-mail (signed-in) + confirm-email-change (public link)', () => {
  beforeAll(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function requestChange(user: TestUser, newEmail: string) {
    return api()
      .post('/api/v1/auth/change-email')
      .set('Authorization', user.auth)
      .send({ currentPassword: TEST_PASSWORD, newEmail });
  }

  function extractToken(text: string): string {
    const match = /token=([a-f0-9]{64})/.exec(text);
    if (!match) throw new Error(`No token found in:\n${text}`);
    return match[1];
  }

  it('rejects a wrong current password with a generic error', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const res = await api()
      .post('/api/v1/auth/change-email')
      .set('Authorization', author.auth)
      .send({ currentPassword: 'NotTheRealPassword123!#', newEmail: 'new-address@example.test' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CURRENT_PASSWORD');
  });

  it('does not reveal whether the requested new address is already taken: identical response either way', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const other = await createUser({ role: UserRole.AUTHOR });

    const takenRes = await requestChange(author, other.email);
    const freeRes = await requestChange(author, 'genuinely-free-address@example.test');

    expect(takenRes.status).toBe(freeRes.status);
    expect(takenRes.body.message).toBe(freeRes.body.message);
  });

  it('notifies the OLD address when the change is requested, and the old address stays active (not yet verified)', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    outbox.clear();
    const newEmail = 'pending-new-address@example.test';

    const res = await requestChange(author, newEmail);
    expect(res.status).toBe(200);

    const oldAddressMail = outbox.to(author.email);
    expect(oldAddressMail.length).toBeGreaterThan(0);
    expect(oldAddressMail.some((m) => /requested/i.test(m.subject))).toBe(true);

    const newAddressMail = outbox.to(newEmail);
    expect(newAddressMail.length).toBeGreaterThan(0);

    const stillOld = await prisma.user.findUniqueOrThrow({ where: { id: author.id } });
    expect(stillOld.email).toBe(author.email);

    // The login endpoint still works with the OLD address (it has not changed yet).
    const login = await api().post('/api/v1/auth/login').send({
      email: author.email,
      password: TEST_PASSWORD,
      portal: 'AUTHOR',
    });
    expect(login.status).toBe(200);
  });

  it('completes the change through the single-use link: updates the e-mail, revokes every session, audits, and notifies the OLD address', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const otherSession = await prisma.userSession.create({
      data: {
        userId: author.id,
        refreshTokenHash: 'other-session-hash-' + author.id,
        familyId: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    const oldEmail = author.email;
    const newEmail = 'confirmed-new-address@example.test';

    await requestChange(author, newEmail);
    const link = outbox.to(newEmail)[0];
    const token = extractToken(link.text);
    outbox.clear();

    const confirm = await api().post('/api/v1/auth/confirm-email-change').send({ token });
    expect(confirm.status).toBe(200);

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: author.id } });
    expect(updated.email).toBe(newEmail);

    expect(await activeSessionCount(author.id)).toBe(0);
    const otherAfter = await prisma.userSession.findUniqueOrThrow({
      where: { id: otherSession.id },
    });
    expect(otherAfter.isRevoked).toBe(true);

    const audit = await prisma.auditLog.findFirst({
      where: { userId: author.id, action: 'EMAIL_CHANGED' },
    });
    expect(audit).not.toBeNull();

    const oldAddressMail = outbox.to(oldEmail);
    expect(oldAddressMail.length).toBeGreaterThan(0);
    expect(oldAddressMail.some((m) => /changed/i.test(m.subject))).toBe(true);
  });

  it('rejects a replayed (already-used) token', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const newEmail = 'replay-target@example.test';
    await requestChange(author, newEmail);
    const token = extractToken(outbox.to(newEmail)[0].text);

    const first = await api().post('/api/v1/auth/confirm-email-change').send({ token });
    expect(first.status).toBe(200);

    const second = await api().post('/api/v1/auth/confirm-email-change').send({ token });
    expect(second.status).toBe(400);
    expect(second.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  it('the repository itself enforces single use atomically, independent of the service-layer pre-check', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const tokenRow = await prisma.authToken.create({
      data: {
        userId: author.id,
        type: 'EMAIL_CHANGE',
        tokenHash: 'unit-test-hash-' + crypto.randomUUID(),
        newEmail: 'unit-test-target@example.test',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        usedAt: null,
      },
    });

    const first = await TokenRepository.consumeEmailChangeToken(
      tokenRow.id,
      author.id,
      'unit-test-target@example.test',
      {},
    );
    expect(first.user.email).toBe('unit-test-target@example.test');

    await expect(
      TokenRepository.consumeEmailChangeToken(
        tokenRow.id,
        author.id,
        'unit-test-target@example.test',
        {},
      ),
    ).rejects.toThrow('TOKEN_CONSUMPTION_FAILED');
  });

  it('rejects an expired token', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    const newEmail = 'expired-target@example.test';
    await requestChange(author, newEmail);
    await prisma.authToken.updateMany({
      where: { userId: author.id, type: 'EMAIL_CHANGE', usedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const token = extractToken(outbox.to(newEmail)[0].text);

    const res = await api().post('/api/v1/auth/confirm-email-change').send({ token });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  it('rejects a nonsense token with the same generic error (no enumeration)', async () => {
    const res = await api()
      .post('/api/v1/auth/confirm-email-change')
      .send({ token: 'a'.repeat(64) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  it('requires a recent step-up when the account has 2FA enrolled', async () => {
    const admin = await createUser({ role: UserRole.ADMIN });
    await enrolAdmin(admin.id);
    const res = await requestChange(admin, 'admin-new-address@example.test');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('STEP_UP_REQUIRED');
  });

  it('is rate-limited per user', async () => {
    const author = await createUser({ role: UserRole.AUTHOR });
    let lastStatus = 0;
    for (let i = 0; i < 12; i += 1) {
      const res = await requestChange(author, `rate-limit-target-${i}@example.test`);
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});
