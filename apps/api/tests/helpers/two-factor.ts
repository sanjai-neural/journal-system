import type { Response } from 'supertest';
import { TwoFactorService } from '../../src/modules/auth/two-factor/two-factor.service.js';
import { generateSecret, totpCode } from '../../src/modules/auth/two-factor/totp.js';
import { env } from '../../src/config/env.js';
import { prisma } from './db.js';
import { api, TEST_PASSWORD, type TestUser } from './factory.js';

/** Enrols a test administrator directly (the way the bootstrap command does) and returns the authenticator secret. */
export async function enrolAdmin(
  userId: string,
): Promise<{ secret: string; recoveryCodes: string[] }> {
  const secret = generateSecret();
  const recoveryCodes = await prisma.$transaction((tx) =>
    TwoFactorService.enrolWithSecret(tx, userId, secret),
  );
  return { secret, recoveryCodes };
}

/** The code an authenticator app would show now (or `offsetSteps` time steps away). */
export const codeNow = (secret: string, offsetSteps = 0): string =>
  totpCode(secret, Date.now() + offsetSteps * env.TOTP_STEP_SECONDS * 1000, env.TOTP_STEP_SECONDS);

/**
 * For existing admin tests that call a route behind `requireRecentStepUp`: enrols a real authenticator
 * secret for this admin (unless one is already known, from an earlier `enrolAdmin`/`stepUpAdmin` call —
 * pass it as `secret` to reuse it) and genuinely verifies a fresh code through the real
 * `POST /auth/admin/step-up` endpoint. The guard is never bypassed or disabled, only satisfied the way a
 * real admin would. Returns the secret, so a caller that needs further codes later (expiry, replay) can
 * keep using the same enrolment instead of creating a new one each time.
 */
async function stepUpWithAuthHeader(authHeader: string, secret: string): Promise<void> {
  const res = await api()
    .post('/api/v1/auth/admin/step-up')
    .set('Authorization', authHeader)
    .send({ code: codeNow(secret) });
  if (res.status !== 200) {
    throw new Error(`stepUp: step-up failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
}

export async function stepUpAdmin(admin: TestUser, secret?: string): Promise<string> {
  let activeSecret = secret;
  if (!activeSecret) {
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: admin.email.toLowerCase() },
      select: { id: true },
    });
    activeSecret = (await enrolAdmin(user.id)).secret;
  }

  await stepUpWithAuthHeader(admin.auth, activeSecret);
  return activeSecret;
}

/**
 * Like `stepUpAdmin`, but for a test that already holds a raw bearer token from its own sign-in
 * flow (not a `TestUser`'s stored `.auth`), such as a fresh login obtained mid-test.
 */
export async function stepUpWithToken(token: string, secret: string): Promise<void> {
  await stepUpWithAuthHeader(`Bearer ${token}`, secret);
}

/**
 * Full administrator sign-in through the real HTTP endpoints: password step, then the authenticator code. Most tests are
 * about something else, so this clears the replay guard first (a code may only be used once per time step); tests of the
 * replay guard itself call the endpoints directly.
 */
export async function adminSignIn(
  email: string,
  secret: string,
  options: { password?: string; headers?: Record<string, string> } = {},
): Promise<Response> {
  const headers = options.headers ?? {};
  const first = await api()
    .post('/api/v1/auth/admin/login')
    .set(headers)
    .send({ email, password: options.password ?? TEST_PASSWORD });
  if (first.status !== 200 || first.body.data?.status !== 'TWO_FACTOR_REQUIRED') return first;
  const user = await prisma.user.findUniqueOrThrow({
    where: { email: email.toLowerCase() },
    select: { id: true },
  });
  await prisma.adminTwoFactor.update({
    where: { userId: user.id },
    data: { lastUsedStep: null, failedAttempts: 0, lockedUntil: null },
  });
  return api()
    .post('/api/v1/auth/admin/login/verify')
    .set(headers)
    .send({ challengeToken: first.body.data.challengeToken, code: codeNow(secret) });
}
