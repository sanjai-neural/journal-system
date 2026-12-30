import crypto from 'crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { prisma } from '../src/db/client.js';
import { REFRESH_TOKEN_COOKIE_NAME } from '../src/utils/cookie.util.js';

describe('Phase 3F Concurrency, B-3 Recovery & Cookie-Based Logout Integration Tests', () => {
  const userEmail = 'recovery.test@university.edu';
  const userPassword = 'TestPassword123!#';
  let userId: string;

  beforeAll(async () => {
    await prisma.$connect();

    // Clean test tables in dependency order
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE 
        "AuditLog", 
        "Notification", 
        "ConflictOfInterest", 
        "Publication", 
        "EditorialDecision", 
        "ReviewScore", 
        "Review", 
        "ReviewAssignment", 
        "ReviewRound", 
        "PaperAuthor", 
        "PaperVersion", 
        "Paper", 
        "InvitationToken", 
        "AuthToken", 
        "UserSession", 
        "EvaluatorExpertise", 
        "AuthorProfile", 
        "User" 
      CASCADE;
    `);

    // Create test user
    const userRes = await request(app).post('/api/v1/auth/register').send({
      email: userEmail,
      password: userPassword,
      salutation: 'Dr.',
      firstName: 'Alan',
      lastName: 'Turing',
      affiliation: 'Cambridge',
      department: 'Computer Science',
      country: 'United Kingdom',
    });
    userId = userRes.body.data.user.id;

    // Verify email directly in DB
    await prisma.user.update({
      where: { id: userId },
      data: { isEmailVerified: true, emailVerifiedAt: new Date() },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ============================================================================
  // 1. Normal Refresh with Recovery Proof Hash
  // ============================================================================

  it('1. should accept recoveryProofHash during refresh and store recovery envelope on successor', async () => {
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: userEmail, password: userPassword });
    expect(loginRes.status).toBe(200);

    const initialCookie = loginRes.headers['set-cookie'];
    expect(initialCookie).toBeDefined();

    // Client generates preimage R and its SHA-256 hash
    const preimageR = crypto.randomBytes(32).toString('hex');
    const recoveryProofHash = crypto.createHash('sha256').update(preimageR).digest('hex');

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', initialCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ recoveryProofHash });

    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.success).toBe(true);
    expect(refreshRes.body.data.accessToken).toBeDefined();
    expect(refreshRes.headers['set-cookie']).toBeDefined();

    // Verify DB has recoveryEnvelope and recoveryExpiresAt set on predecessor session
    const predecessorSession = await prisma.userSession.findFirst({
      where: { userId, isRevoked: true, replacedBySessionId: { not: null } },
      orderBy: { createdAt: 'desc' },
    });
    expect(predecessorSession).toBeDefined();
    expect(predecessorSession?.recoveryEnvelope).not.toBeNull();
    expect(predecessorSession?.recoveryExpiresAt).not.toBeNull();
  });

  // ============================================================================
  // 2. Refresh Recovery Protocol (B-3)
  // ============================================================================

  it('2. should recover session using preimage R when response was lost, returning zero Set-Cookie', async () => {
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: userEmail, password: userPassword });
    const cookieA = loginRes.headers['set-cookie'];

    // Rotate A -> B with recoveryProofHash
    const preimageR = crypto.randomBytes(32).toString('hex');
    const recoveryProofHash = crypto.createHash('sha256').update(preimageR).digest('hex');

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieA)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ recoveryProofHash });

    expect(refreshRes.status).toBe(200);
    const originalSuccessorToken = refreshRes.body.data.accessToken;

    // Simulate lost response: client still holds Cookie A and proof R.
    // Client invokes /refresh-recovery presenting Cookie A and preimage R.
    const recoveryRes = await request(app)
      .post('/api/v1/auth/refresh-recovery')
      .set('Cookie', cookieA)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ recoveryProof: preimageR });

    expect(recoveryRes.status).toBe(200);
    expect(recoveryRes.body.success).toBe(true);
    expect(recoveryRes.body.data.accessToken).toBeDefined();
    expect(recoveryRes.body.data.reconciliationToken).toBeDefined();
    expect(recoveryRes.body.data.user.email).toBe(userEmail);

    // CRITICAL: Must NOT set any Set-Cookie header on recovery response!
    const setCookie = recoveryRes.headers['set-cookie'];
    if (setCookie) {
      const hasRefreshCookie = Array.isArray(setCookie)
        ? setCookie.some((c: string) => c.includes(REFRESH_TOKEN_COOKIE_NAME))
        : (setCookie as string).includes(REFRESH_TOKEN_COOKIE_NAME);
      expect(hasRefreshCookie).toBe(false);
    }
  });

  it('3. should treat invalid recoveryProof as stolen token replay and revoke session family', async () => {
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: userEmail, password: userPassword });
    const cookieA = loginRes.headers['set-cookie'];

    const preimageR = crypto.randomBytes(32).toString('hex');
    const recoveryProofHash = crypto.createHash('sha256').update(preimageR).digest('hex');

    // Rotate A -> B
    await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieA)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ recoveryProofHash });

    // Attacker or corrupted client presents invalid proof
    const fakeProof = crypto.randomBytes(32).toString('hex');
    const badRecoveryRes = await request(app)
      .post('/api/v1/auth/refresh-recovery')
      .set('Cookie', cookieA)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ recoveryProof: fakeProof });

    expect(badRecoveryRes.status).toBe(401);
    expect(badRecoveryRes.body.error.code).toBe('TOKEN_REPLAY_DETECTED');

    // Verify session family is revoked
    const predecessor = await prisma.userSession.findFirst({
      where: { userId, replacedBySessionId: { not: null } },
      orderBy: { createdAt: 'desc' },
    });
    expect(predecessor).toBeDefined();
    const activeSessions = await prisma.userSession.findMany({
      where: { familyId: predecessor!.familyId, isRevoked: false },
    });
    expect(activeSessions.length).toBe(0);
  });

  it('4. should reject recovery with 409 LINEAGE_ALREADY_ADVANCED if successor was already rotated', async () => {
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: userEmail, password: userPassword });
    const cookieA = loginRes.headers['set-cookie'];

    // Rotate A -> B
    const preimageR = crypto.randomBytes(32).toString('hex');
    const recoveryProofHash = crypto.createHash('sha256').update(preimageR).digest('hex');

    const refreshAB = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieA)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ recoveryProofHash });
    const cookieB = refreshAB.headers['set-cookie'];

    // Rotate B -> C (advancing lineage beyond B)
    const refreshBC = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieB)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({});
    expect(refreshBC.status).toBe(200);

    // Now delayed recovery request arrives for A + proof R
    const lateRecoveryRes = await request(app)
      .post('/api/v1/auth/refresh-recovery')
      .set('Cookie', cookieA)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ recoveryProof: preimageR });

    expect(lateRecoveryRes.status).toBe(409);
    expect(lateRecoveryRes.body.error.code).toBe('LINEAGE_ALREADY_ADVANCED');
    // ZERO Set-Cookie header
    expect(lateRecoveryRes.headers['set-cookie']).toBeUndefined();
  });

  // ============================================================================
  // 3. Cookie Reconciliation Protocol (B-3)
  // ============================================================================

  it('5. should reconcile cookie if successor is still active head, but reject with 409 if lineage advanced', async () => {
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: userEmail, password: userPassword });
    const cookieA = loginRes.headers['set-cookie'];

    const preimageR = crypto.randomBytes(32).toString('hex');
    const recoveryProofHash = crypto.createHash('sha256').update(preimageR).digest('hex');

    await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieA)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ recoveryProofHash });

    // Recover B
    const recoveryRes = await request(app)
      .post('/api/v1/auth/refresh-recovery')
      .set('Cookie', cookieA)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ recoveryProof: preimageR });
    const reconciliationToken = recoveryRes.body.data.reconciliationToken;

    // Step A: Reconcile cookie while B is active head -> success + Set-Cookie
    const reconcileRes = await request(app)
      .post('/api/v1/auth/reconcile-cookie')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ reconciliationToken });

    expect(reconcileRes.status).toBe(200);
    expect(reconcileRes.body.success).toBe(true);
    expect(reconcileRes.headers['set-cookie']).toBeDefined();

    // Step B: Now rotate B -> C
    const cookieB = reconcileRes.headers['set-cookie'];
    await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieB)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({});

    // Step C: Attempt to reconcile with the OLD reconciliationToken for B
    const staleReconcileRes = await request(app)
      .post('/api/v1/auth/reconcile-cookie')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ reconciliationToken });

    expect(staleReconcileRes.status).toBe(409);
    expect(staleReconcileRes.body.error.code).toBe('LINEAGE_ALREADY_ADVANCED');
  });

  // ============================================================================
  // 4. Dedicated Cookie-Based Ordinary Logout (B-1, B-2, B-4)
  // ============================================================================

  it('6. should allow ordinary logout with cookie only (no Bearer token) and clear cookie', async () => {
    // Log in Device 1 and Device 2
    const loginDev1 = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: userEmail, password: userPassword });
    const loginDev2 = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: userEmail, password: userPassword });

    const cookieDev1 = loginDev1.headers['set-cookie'];
    const cookieDev2 = loginDev2.headers['set-cookie'];

    // Device 1 logs out presenting only Cookie (no Authorization: Bearer header)
    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookieDev1)
      .set('X-Requested-With', 'XMLHttpRequest');

    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.success).toBe(true);

    // Verify Set-Cookie clears cookie (Max-Age=0)
    const setCookie = logoutRes.headers['set-cookie'];
    expect(setCookie).toBeDefined();
    const setCookieStr = Array.isArray(setCookie) ? setCookie.join(';') : (setCookie as string);
    expect(setCookieStr).toMatch(/(Max-Age=0|Expires=Thu, 01 Jan 1970)/i);

    // Verify Device 2 session is untouched and can still refresh
    const dev2RefreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieDev2)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({});
    expect(dev2RefreshRes.status).toBe(200);
    expect(dev2RefreshRes.body.success).toBe(true);
  });

  it('7. should accept logout presenting an already-rotated predecessor token without replay alert', async () => {
    // Device logs in
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: userEmail, password: userPassword });
    const cookieA = loginRes.headers['set-cookie'];

    // Rotate A -> B
    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieA)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({});
    expect(refreshRes.status).toBe(200);

    // A racing logout request dispatched earlier now arrives with Cookie A
    const racingLogoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookieA)
      .set('X-Requested-With', 'XMLHttpRequest');

    expect(racingLogoutRes.status).toBe(200);
    expect(racingLogoutRes.body.success).toBe(true);

    // Entire family is revoked cleanly
    const predecessorSession = await prisma.userSession.findFirst({
      where: { userId, replacedBySessionId: { not: null } },
      orderBy: { createdAt: 'desc' },
    });
    expect(predecessorSession).toBeDefined();
    const sessions = await prisma.userSession.findMany({
      where: { familyId: predecessorSession!.familyId, isRevoked: false },
    });
    expect(sessions.length).toBe(0);
  });

  it('8. should reject logout with 401 UNAUTHORIZED if neither Bearer token nor refresh cookie is provided', async () => {
    const res = await request(app)
      .post('/api/v1/auth/logout')
      .set('X-Requested-With', 'XMLHttpRequest');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  // ============================================================================
  // 5. Refresh response lost because the page was left or reloaded
  // ============================================================================

  /** Signs in and rotates A -> B; the browser is left holding A. */
  const loseAnswer = async () => {
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: userEmail, password: userPassword });
    const refresh = (userAgent = 'TestBrowser/1.0') =>
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', loginRes.headers['set-cookie'])
        .set('User-Agent', userAgent)
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({});
    const lost = await refresh();
    expect(lost.status).toBe(200);
    const undelivered = await prisma.userSession.findFirstOrThrow({
      where: { userId, isRevoked: false },
      orderBy: { createdAt: 'desc' },
    });
    const live = () =>
      prisma.userSession.count({ where: { familyId: undelivered.familyId, isRevoked: false } });
    const alerts = () =>
      prisma.auditLog.count({
        where: {
          action: 'SECURITY_ALERT',
          details: { path: ['familyId'], equals: undelivered.familyId },
        },
      });
    const expectReplay = async (res: request.Response) => {
      expect([res.status, res.body.error?.code]).toEqual([401, 'TOKEN_REPLAY_DETECTED']);
      expect(await live()).toBe(0);
      expect(await alerts()).toBe(1);
    };
    return { refresh, lost, undelivered, live, alerts, expectReplay };
  };

  it('9. should keep the user signed in when a refresh response never reached the browser, once', async () => {
    const { refresh, undelivered, live, alerts, expectReplay } = await loseAnswer();

    const retry = await refresh();
    expect(retry.status).toBe(200);
    expect(retry.headers['set-cookie']).toBeDefined();
    expect(await live()).toBe(1); // the undelivered session is gone, only the new one remains
    expect(await alerts()).toBe(0);
    const audit = await prisma.auditLog.findMany({
      where: {
        action: 'SESSION_REFRESH_RETRIED',
        details: { path: ['undeliveredSessionId'], equals: undelivered.id },
      },
    });
    expect(audit).toHaveLength(1);

    await expectReplay(await refresh());
  });

  it('10. should allow the retry for 10 seconds only', async () => {
    const backdate = async (id: string, ms: number) => {
      const longAgo = new Date(Date.now() - 3_600_000); // so only the age of the session decides
      await prisma.user.update({ where: { id: userId }, data: { updatedAt: longAgo } });
      await prisma.userSession.update({
        where: { id },
        data: { createdAt: new Date(Date.now() - ms) },
      });
    };
    const inTime = await loseAnswer();
    await backdate(inTime.undelivered.id, 8_000);
    expect((await inTime.refresh()).status).toBe(200);

    const late = await loseAnswer();
    await backdate(late.undelivered.id, 10_001);
    await late.expectReplay(await late.refresh());
  });

  it('11. should treat a retry from another browser or another address as a replay', async () => {
    const browser = await loseAnswer();
    await browser.expectReplay(await browser.refresh('OtherBrowser/2.0'));

    const address = await loseAnswer();
    await prisma.userSession.update({
      where: { id: address.undelivered.id },
      data: { ipAddress: '203.0.113.9' },
    });
    await address.expectReplay(await address.refresh());
  });

  it('12. should refuse the retry after a logout', async () => {
    const { refresh, lost, live, expectReplay } = await loseAnswer();
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', lost.headers['set-cookie'])
      .set('X-Requested-With', 'XMLHttpRequest')
      .expect(200);
    expect(await live()).toBe(0);
    await expectReplay(await refresh());
  });

  it('13. should refuse the retry after a password change, which keeps the current session', async () => {
    const { refresh, lost, live, expectReplay } = await loseAnswer();
    await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${lost.body.data.accessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ currentPassword: userPassword, newPassword: 'ChangedPassword456!#' })
      .expect(200);
    expect(await live()).toBe(1); // still signed in, so only the retry rule can refuse the old token
    await expectReplay(await refresh());
  });
});
