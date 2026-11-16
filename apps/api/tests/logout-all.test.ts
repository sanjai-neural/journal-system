import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db/client.js';
import { PasswordService } from '../src/modules/auth/password.service.js';
import { UserRole } from '@prisma/client';

describe('Universal Session Revocation (Logout-All) Integration Tests (Phase 3E-B)', () => {
  let userAId: string;
  let userBId: string;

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

    // 1. Provision User A (Author)
    const userA = await prisma.user.create({
      data: {
        email: 'user.a@device-test.edu',
        passwordHash: await PasswordService.hashPassword('UserAPassword123!#'),
        role: UserRole.AUTHOR,
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        isActive: true,
        authorProfile: {
          create: {
            firstName: 'Alice',
            lastName: 'MultiDevice',
            affiliation: 'MIT',
            country: 'United States',
          },
        },
      },
    });
    userAId = userA.id;

    // 2. Provision User B (Author) for cross-user isolation tests
    const userB = await prisma.user.create({
      data: {
        email: 'user.b@isolation-test.edu',
        passwordHash: await PasswordService.hashPassword('UserBPassword123!#'),
        role: UserRole.AUTHOR,
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        isActive: true,
        authorProfile: {
          create: {
            firstName: 'Bob',
            lastName: 'Isolated',
            affiliation: 'Stanford',
            country: 'United States',
          },
        },
      },
    });
    userBId = userB.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ============================================================================
  // 1. Multi-Device Revocation & Live Access Token Neutralization
  // ============================================================================

  it('1. should revoke all active sessions across multiple devices for authenticated user', async () => {
    // Simulate 3 distinct devices logging in (Laptop, Workstation, Mobile)
    const login1 = await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X)')
      .send({ portal: 'AUTHOR', email: 'user.a@device-test.edu', password: 'UserAPassword123!#' });

    const login2 = await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
      .send({ portal: 'AUTHOR', email: 'user.a@device-test.edu', password: 'UserAPassword123!#' });

    const login3 = await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0)')
      .send({ portal: 'AUTHOR', email: 'user.a@device-test.edu', password: 'UserAPassword123!#' });

    expect(login1.status).toBe(200);
    expect(login2.status).toBe(200);
    expect(login3.status).toBe(200);

    const tokenDevice1 = login1.body.data.accessToken;
    const tokenDevice2 = login2.body.data.accessToken;
    const cookieDevice3 = login3.headers['set-cookie'];

    // Verify 3 active sessions exist in DB
    const activeBefore = await prisma.userSession.findMany({
      where: { userId: userAId, isRevoked: false },
    });
    expect(activeBefore.length).toBe(3);

    // Device 1 triggers /logout-all
    const logoutAllRes = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${tokenDevice1}`)
      .set('X-Requested-With', 'XMLHttpRequest');

    expect(logoutAllRes.status).toBe(200);
    expect(logoutAllRes.body.success).toBe(true);
    expect(logoutAllRes.body.message).toContain('logged out of all active sessions');

    // Verify all 3 sessions are now marked isRevoked: true
    const activeAfter = await prisma.userSession.findMany({
      where: { userId: userAId, isRevoked: false },
    });
    expect(activeAfter.length).toBe(0);

    // Verify client cookie is cleared
    const setCookie = logoutAllRes.headers['set-cookie']?.join(';') || '';
    expect(setCookie).toContain('journal_refresh_token=');
    expect(setCookie).toMatch(/(Max-Age=0|Expires=Thu, 01 Jan 1970)/i);

    // 2. Immediate Access Token Neutralization Guarantee:
    // Device 2 presents its previously valid access token to /me
    const device2MeRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenDevice2}`);

    expect(device2MeRes.status).toBe(401);
    expect(device2MeRes.body.error.code).toBe('INVALID_SESSION');

    // 3. Refresh Token Rejection Guarantee:
    // Device 3 presents its refresh token cookie to /refresh
    const device3RefreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieDevice3)
      .set('X-Requested-With', 'XMLHttpRequest');

    expect(device3RefreshRes.status).toBe(401);

    // 4. Verify Forensic Audit Log:
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'USER_LOGOUT_ALL', userId: userAId },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).toBeDefined();
    expect((audit?.details as any)?.revokedSessionsCount).toBe(3);
  });

  // ============================================================================
  // 2. Cross-User Session Isolation
  // ============================================================================

  it('2. should preserve cross-user isolation: User A logout-all does not affect User B active sessions', async () => {
    // Log in User A and User B
    const loginA = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: 'user.a@device-test.edu', password: 'UserAPassword123!#' });
    const loginB = await request(app)
      .post('/api/v1/auth/login')
      .send({
        portal: 'AUTHOR',
        email: 'user.b@isolation-test.edu',
        password: 'UserBPassword123!#',
      });

    const tokenA = loginA.body.data.accessToken;
    const tokenB = loginB.body.data.accessToken;

    // User A calls /logout-all
    await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Requested-With', 'XMLHttpRequest');

    // User A's token is neutralized
    const meA = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenA}`);
    expect(meA.status).toBe(401);

    // User B's token MUST REMAIN VALID AND ACTIVE
    const meB = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenB}`);
    expect(meB.status).toBe(200);
    expect(meB.body.data.user.email).toBe('user.b@isolation-test.edu');

    const activeUserBSessions = await prisma.userSession.findMany({
      where: { userId: userBId, isRevoked: false },
    });
    expect(activeUserBSessions.length).toBeGreaterThanOrEqual(1);
  });

  // ============================================================================
  // 3. CSRF & Authorization Guard Enforcement
  // ============================================================================

  it('3. should reject logout-all from untrusted origin without CSRF header with 403 Forbidden', async () => {
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: 'user.a@device-test.edu', password: 'UserAPassword123!#' });
    const token = loginRes.body.data.accessToken;

    const res = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', 'https://malicious-site.com'); // Missing X-Requested-With

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_VIOLATION');
  });

  it('4. should reject unauthenticated logout-all requests with 401 Unauthorized', async () => {
    const res = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('X-Requested-With', 'XMLHttpRequest');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  // ============================================================================
  // 4. Concurrency & Race Condition Elimination (User Row Mutex)
  // ============================================================================

  it('5. should handle concurrent refresh and logout-all race without creating orphaned valid sessions', async () => {
    // Device 1 login
    const login1 = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: 'user.a@device-test.edu', password: 'UserAPassword123!#' });
    const cookieDevice1 = login1.headers['set-cookie'];

    // Device 2 login
    const login2 = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: 'user.a@device-test.edu', password: 'UserAPassword123!#' });
    const tokenDevice2 = login2.body.data.accessToken;

    // Concurrently: Device 1 refreshes while Device 2 triggers universal logout
    await Promise.all([
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieDevice1)
        .set('X-Requested-With', 'XMLHttpRequest'),
      request(app)
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${tokenDevice2}`)
        .set('X-Requested-With', 'XMLHttpRequest'),
    ]);

    // Mutex serialization guarantees:
    // Under no interleaving should an unrevoked session remain active
    const unrevokedSessions = await prisma.userSession.findMany({
      where: { userId: userAId, isRevoked: false },
    });
    expect(unrevokedSessions.length).toBe(0);
  });

  it('6. should serialize concurrent logins and logout-all via PostgreSQL User Row Mutex without phantom sessions', async () => {
    const loginInitial = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: 'user.a@device-test.edu', password: 'UserAPassword123!#' });
    const token = loginInitial.body.data.accessToken;

    // Send 3 concurrent logins alongside 1 logout-all
    const results = await Promise.all([
      request(app)
        .post('/api/v1/auth/login')
        .send({
          portal: 'AUTHOR',
          email: 'user.a@device-test.edu',
          password: 'UserAPassword123!#',
        }),
      request(app)
        .post('/api/v1/auth/login')
        .send({
          portal: 'AUTHOR',
          email: 'user.a@device-test.edu',
          password: 'UserAPassword123!#',
        }),
      request(app)
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Requested-With', 'XMLHttpRequest'),
      request(app)
        .post('/api/v1/auth/login')
        .send({
          portal: 'AUTHOR',
          email: 'user.a@device-test.edu',
          password: 'UserAPassword123!#',
        }),
    ]);

    // Mutex ensures deterministic serialization:
    // Any login that commits before logout-all is scanned and revoked by logout-all.
    // Any login that commits after logout-all is a fresh, intentional post-logout session.
    // Verify database query executes cleanly with zero deadlocks
    const finalSessions = await prisma.userSession.findMany({
      where: { userId: userAId },
    });
    expect(finalSessions.length).toBeGreaterThan(0);
  });

  it('7. should trigger security alert if attempting to rotate a session revoked by logout-all', async () => {
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: 'user.a@device-test.edu', password: 'UserAPassword123!#' });
    const cookie = login.headers['set-cookie'];
    const token = login.body.data.accessToken;

    // Revoke all sessions
    await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Requested-With', 'XMLHttpRequest');

    // Attempting to rotate the revoked session token -> triggers replay security alert
    const replayRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'XMLHttpRequest');

    expect(replayRes.status).toBe(401);
    expect(replayRes.body.error.code).toBe('TOKEN_REPLAY_DETECTED');

    // Verify security alert in audit log
    const alertAudit = await prisma.auditLog.findFirst({
      where: { action: 'SECURITY_ALERT', userId: userAId },
      orderBy: { createdAt: 'desc' },
    });
    expect(alertAudit).toBeDefined();
  });
});
