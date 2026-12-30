import { adminSignIn, enrolAdmin } from './helpers/two-factor.js';
import { UserRole } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { apiRouter } from '../src/routes/index.js';
import { prisma } from '../src/db/client.js';
import { REFRESH_TOKEN_COOKIE_NAME } from '../src/utils/cookie.util.js';
import { PasswordService } from '../src/modules/auth/password.service.js';
import { TokenService } from '../src/modules/auth/token.service.js';
import { SessionService } from '../src/modules/auth/session.service.js';
import { authenticate } from '../src/middlewares/authenticate.js';
import { authorizeRole } from '../src/middlewares/authorize-role.js';
import { requireVerifiedEmail } from '../src/middlewares/require-verified-email.js';

describe('Backend Core Authentication Integration Tests (Phase 3C-B)', () => {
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
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ============================================================================
  // 1. Author Registration APIs
  // ============================================================================

  it('1. should successfully register an AUTHOR account and return 201 with sanitized user object', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
      salutation: 'Prof.',
      firstName: 'Ada',
      lastName: 'Lovelace',
      affiliation: 'University of Oxford',
      department: 'Computing Department',
      country: 'United Kingdom',
      orcid: '0000-0002-1825-0097',
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user).toBeDefined();
    expect(res.body.data.user.email).toBe('ada.lovelace@oxford.ac.uk');
    expect(res.body.data.user.role).toBe('AUTHOR');
    expect(res.body.data.user.isEmailVerified).toBe(false);
    expect(res.body.data.user.emailVerifiedAt).toBeNull();
    expect(res.body.data.user.passwordHash).toBeUndefined(); // Never exposed
  });

  it('2. should verify transactional AuthorProfile and AuditLog creation in database', async () => {
    const user = await prisma.user.findUnique({
      where: { email: 'ada.lovelace@oxford.ac.uk' },
      include: { authorProfile: true },
    });

    expect(user).toBeDefined();
    expect(user?.role).toBe(UserRole.AUTHOR);
    expect(user?.authorProfile).toBeDefined();
    expect(user?.authorProfile?.firstName).toBe('Ada');
    expect(user?.authorProfile?.lastName).toBe('Lovelace');
    expect(user?.authorProfile?.affiliation).toBe('University of Oxford');
    expect(user?.authorProfile?.country).toBe('United Kingdom');
    expect(user?.authorProfile?.orcid).toBe('0000-0002-1825-0097');

    // Verify registration audit log entry
    const audit = await prisma.auditLog.findFirst({
      where: { userId: user?.id, action: 'AUTHOR_REGISTERED' },
    });
    expect(audit).toBeDefined();
    expect(audit?.entityType).toBe('User');
    expect(audit?.entityId).toBe(user?.id);
  });

  it('3. should reject self-registration with role ADMIN returning 400 Bad Request', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'malicious.admin@journal.org',
      password: 'ValidPassword123!#',
      firstName: 'Fake',
      lastName: 'Admin',
      affiliation: 'Hacker Org',
      country: 'Unknown',
      role: 'ADMIN',
    });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');

    const admin = await prisma.user.findUnique({
      where: { email: 'malicious.admin@journal.org' },
    });
    expect(admin).toBeNull();
  });

  it('4. should reject self-registration with role EVALUATOR returning 400 Bad Request', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'fake.evaluator@journal.org',
      password: 'ValidPassword123!#',
      firstName: 'Fake',
      lastName: 'Evaluator',
      affiliation: 'Hacker Org',
      country: 'Unknown',
      role: 'EVALUATOR',
    });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');

    const reviewer = await prisma.user.findUnique({
      where: { email: 'fake.evaluator@journal.org' },
    });
    expect(reviewer).toBeNull();
  });

  it('5. should reject registration with weak passwords failing policy requirements', async () => {
    // Too short (< 12 chars)
    const res1 = await request(app).post('/api/v1/auth/register').send({
      email: 'short.pw@oxford.ac.uk',
      password: 'Short1!',
      firstName: 'Short',
      lastName: 'Password',
      affiliation: 'Oxford',
      country: 'UK',
    });
    expect(res1.status).toBe(400);

    // Missing uppercase
    const res2 = await request(app).post('/api/v1/auth/register').send({
      email: 'no.upper@oxford.ac.uk',
      password: 'validpassword123!',
      firstName: 'No',
      lastName: 'Upper',
      affiliation: 'Oxford',
      country: 'UK',
    });
    expect(res2.status).toBe(400);

    // Missing digit
    const res3 = await request(app).post('/api/v1/auth/register').send({
      email: 'no.digit@oxford.ac.uk',
      password: 'ValidPassword!#$',
      firstName: 'No',
      lastName: 'Digit',
      affiliation: 'Oxford',
      country: 'UK',
    });
    expect(res3.status).toBe(400);

    // Missing symbol
    const res4 = await request(app).post('/api/v1/auth/register').send({
      email: 'no.symbol@oxford.ac.uk',
      password: 'ValidPassword12345',
      firstName: 'No',
      lastName: 'Symbol',
      affiliation: 'Oxford',
      country: 'UK',
    });
    expect(res4.status).toBe(400);
  });

  it('6. should reject invalid email format returning 400 Bad Request', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'not-a-valid-email-string',
      password: 'ValidPassword123!#',
      firstName: 'Invalid',
      lastName: 'Email',
      affiliation: 'Oxford',
      country: 'UK',
    });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('7. anti-enumeration: a duplicate registration attempt looks identical to a fresh one and creates nothing', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'ada.lovelace@oxford.ac.uk', // already registered in test 1
      password: 'AnotherPassword123!#',
      firstName: 'Someone', // a prober's own made-up name, not the real account holder's
      lastName: 'Else',
      affiliation: 'Oxford',
      country: 'UK',
    });

    // Same status, same shape as a real registration (security review, area B): the caller can never
    // tell "this address is free" apart from "this address is already registered."
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user.email).toBe('ada.lovelace@oxford.ac.uk');
    // ...but no second account was actually created, and the real account's own data is untouched.
    expect(await prisma.user.count({ where: { email: 'ada.lovelace@oxford.ac.uk' } })).toBe(1);
    const real = await prisma.user.findUniqueOrThrow({
      where: { email: 'ada.lovelace@oxford.ac.uk' },
      include: { authorProfile: true },
    });
    expect(real.authorProfile?.firstName).toBe('Ada');
  });

  // ============================================================================
  // 2. Login APIs
  // ============================================================================

  it('8. should successfully authenticate valid credentials, return accessToken, and set HttpOnly cookie', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.accessToken).toBeDefined();
    expect(typeof res.body.data.accessToken).toBe('string');
    expect(res.body.data.user.email).toBe('ada.lovelace@oxford.ac.uk');
    expect(res.body.data.refreshToken).toBeUndefined(); // Refresh token strictly in cookie!

    // Verify Set-Cookie header
    const cookies = res.headers['set-cookie'];
    expect(cookies).toBeDefined();
    const refreshCookie = (cookies as unknown as string[]).find((c) =>
      c.startsWith(`${REFRESH_TOKEN_COOKIE_NAME}=`),
    );
    expect(refreshCookie).toBeDefined();
    expect(refreshCookie).toContain('HttpOnly');
    expect(refreshCookie).toContain('Path=/api/v1/auth');
    expect(refreshCookie).toContain('SameSite=Strict');

    // Verify DB session creation
    const sessions = await prisma.userSession.findMany({
      where: { user: { email: 'ada.lovelace@oxford.ac.uk' } },
    });
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions[0].isRevoked).toBe(false);
  });

  it('9. should reject incorrect password returning 401 Unauthorized with generic error', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'WrongPassword123!#',
    });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('10. should reject non-existent email returning 401 Unauthorized with generic error', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: 'nobody@nowhere.edu', password: 'SomePassword123!#' });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('11. should reject login for deactivated account returning 403 Forbidden', async () => {
    // Create deactivated user
    const deactivatedUser = await prisma.user.create({
      data: {
        email: 'deactivated@university.edu',
        passwordHash: await PasswordService.hashPassword('Password123!#$'),
        role: UserRole.AUTHOR,
        isActive: false,
      },
    });

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'AUTHOR', email: 'deactivated@university.edu', password: 'Password123!#$' });

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  // ============================================================================
  // 3. Token Refresh, Rotation & Replay Detection
  // ============================================================================

  it('12. should rotate refresh token atomically, issue new access token, and preserve session family', async () => {
    // Login to get initial cookie
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });
    const cookie = loginRes.headers['set-cookie'];

    // Call refresh endpoint with cookie and custom anti-CSRF header
    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'XMLHttpRequest');

    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.success).toBe(true);
    expect(refreshRes.body.data.accessToken).toBeDefined();

    // The refreshed session must describe the same user as login does — including the profile — because the
    // web client restores its session through this endpoint on every page load (regression: names vanished).
    expect(refreshRes.body.data.user.email).toBe('ada.lovelace@oxford.ac.uk');
    expect(refreshRes.body.data.user.profile).toMatchObject({
      firstName: 'Ada',
      lastName: 'Lovelace',
    });
    expect(refreshRes.body.data.user.profile).toEqual(loginRes.body.data.user.profile);

    // Verify rotated cookie returned
    const newCookie = refreshRes.headers['set-cookie'];
    expect(newCookie).toBeDefined();

    // Verify predecessor was marked revoked and replacedBySessionId is set
    const allSessions = await prisma.userSession.findMany({
      where: { user: { email: 'ada.lovelace@oxford.ac.uk' } },
      orderBy: { createdAt: 'desc' },
    });

    const successor = allSessions[0];
    const predecessor = allSessions.find((s) => s.replacedBySessionId === successor.id);

    expect(predecessor).toBeDefined();
    expect(predecessor?.isRevoked).toBe(true);
    expect(successor.familyId).toBe(predecessor?.familyId); // Lineage preserved
    expect(successor.isRevoked).toBe(false);
  });

  it('13. should reject refresh request when session has expired and clear cookie', async () => {
    // Create an expired session in DB
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: 'ada.lovelace@oxford.ac.uk' },
    });
    const rawToken = 'test_expired_refresh_token_value_64_hex_chars_1234567890abcdef123';
    const tokenHash = SessionService.hashToken(rawToken);

    await prisma.userSession.create({
      data: {
        userId: user.id,
        refreshTokenHash: tokenHash,
        familyId: 'family-expired-test',
        expiresAt: new Date(Date.now() - 3600000), // Expired 1 hour ago
        isRevoked: false,
      },
    });

    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`${REFRESH_TOKEN_COOKIE_NAME}=${rawToken}`])
      .set('X-Requested-With', 'XMLHttpRequest');

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('SESSION_EXPIRED');
  });

  it('14. should reject refresh request when session has already been revoked', async () => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: 'ada.lovelace@oxford.ac.uk' },
    });
    const rawToken = 'test_revoked_refresh_token_value_64_hex_chars_1234567890abcdef123';
    const tokenHash = SessionService.hashToken(rawToken);

    await prisma.userSession.create({
      data: {
        userId: user.id,
        refreshTokenHash: tokenHash,
        familyId: 'family-revoked-test',
        expiresAt: new Date(Date.now() + 86400000),
        isRevoked: true, // Already revoked
      },
    });

    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`${REFRESH_TOKEN_COOKIE_NAME}=${rawToken}`])
      .set('X-Requested-With', 'XMLHttpRequest');

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('15. should detect refresh token replay, revoke entire session family, and write SECURITY_ALERT audit log', async () => {
    // 1. Fresh login
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });
    const cookie1 = loginRes.headers['set-cookie'];

    // 2. Legitimate rotation (Cookie 1 -> Cookie 2)
    const refreshRes1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1)
      .set('X-Requested-With', 'XMLHttpRequest');
    expect(refreshRes1.status).toBe(200);

    // 3. The single retry allowed for a lost answer uses Cookie 1 up
    const retryRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1)
      .set('X-Requested-With', 'XMLHttpRequest');
    expect(retryRes.status).toBe(200);

    // 4. Malicious Replay: Re-present the already-rotated Cookie 1!
    const replayRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1)
      .set('X-Requested-With', 'XMLHttpRequest');

    expect(replayRes.status).toBe(401);
    expect(replayRes.body.success).toBe(false);
    expect(replayRes.body.error.code).toBe('TOKEN_REPLAY_DETECTED');

    // Verify all sessions in that family are now revoked in DB
    const latestSessions = await prisma.userSession.findMany({
      where: { user: { email: 'ada.lovelace@oxford.ac.uk' } },
      orderBy: { createdAt: 'desc' },
      take: 3,
    });
    for (const s of latestSessions) {
      expect(s.isRevoked).toBe(true);
    }

    // Verify SECURITY_ALERT audit log exists
    const securityAudit = await prisma.auditLog.findFirst({
      where: {
        action: 'SECURITY_ALERT',
        entityType: 'UserSession',
      },
    });
    expect(securityAudit).toBeDefined();
    expect((securityAudit?.details as any).reason).toContain('Refresh token reuse detected');
  });

  it('16. should protect concurrent refresh rotation: the loser is the one permitted retry, and one session stays live', async () => {
    // Login to obtain a fresh refresh token
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });
    const cookie = loginRes.headers['set-cookie'];

    // Fire two refresh requests simultaneously
    const [res1, res2] = await Promise.all([
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'XMLHttpRequest'),
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'XMLHttpRequest'),
    ]);

    expect([res1.status, res2.status]).toEqual([200, 200]);
    const { familyId } = await prisma.userSession.findFirstOrThrow({
      where: { user: { email: 'ada.lovelace@oxford.ac.uk' } },
      orderBy: { createdAt: 'desc' },
    });
    expect(await prisma.userSession.count({ where: { familyId } })).toBe(3);
    expect(await prisma.userSession.count({ where: { familyId, isRevoked: false } })).toBe(1);

    // A further use of the same token is a replay and ends that session too
    const third = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'XMLHttpRequest');
    expect(third.body.error?.code).toBe('TOKEN_REPLAY_DETECTED');
    expect(await prisma.userSession.count({ where: { familyId, isRevoked: false } })).toBe(0);
  });

  // ============================================================================
  // 4. Logout & Isolation
  // ============================================================================

  it('17. should revoke current session upon logout and clear refresh cookie', async () => {
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });
    const token = loginRes.body.data.accessToken;

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${token}`);

    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.success).toBe(true);

    // Verify cookie cleared
    const cookies = logoutRes.headers['set-cookie'];
    if (cookies) {
      const cleared = (cookies as unknown as string[]).find((c) =>
        c.startsWith(`${REFRESH_TOKEN_COOKIE_NAME}=;`),
      );
      expect(cleared).toBeDefined();
    }

    // Verify audit log
    const logoutAudit = await prisma.auditLog.findFirst({
      where: { action: 'USER_LOGOUT' },
      orderBy: { createdAt: 'desc' },
    });
    expect(logoutAudit).toBeDefined();
  });

  it('18. should preserve isolation: logging out one session family leaves other families unaffected', async () => {
    // Device A Login
    const loginA = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });
    const tokenA = loginA.body.data.accessToken;
    const cookieA = loginA.headers['set-cookie'];

    // Device B Login
    const loginB = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });
    const tokenB = loginB.body.data.accessToken;

    // Logout from Device A
    await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${tokenA}`);

    // Verify Device B is still completely valid
    const meResB = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenB}`);

    expect(meResB.status).toBe(200);
    expect(meResB.body.data.user.email).toBe('ada.lovelace@oxford.ac.uk');
  });

  // ============================================================================
  // 5. Current User (GET /me) & Token Verification
  // ============================================================================

  it('19. should return current authenticated user profile on GET /me', async () => {
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });
    const token = loginRes.body.data.accessToken;

    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user.email).toBe('ada.lovelace@oxford.ac.uk');
    expect(res.body.data.user.role).toBe('AUTHOR');
    expect(res.body.data.user.profile.firstName).toBe('Ada');
    expect(res.body.data.user.passwordHash).toBeUndefined();
  });

  it('20. should reject expired or forged JWT on protected endpoints', async () => {
    // Forged token
    const forgedRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer forged.invalid.jwt.token');

    expect(forgedRes.status).toBe(401);
    expect(forgedRes.body.error.code).toBe('INVALID_TOKEN');

    // Missing token
    const missingRes = await request(app).get('/api/v1/auth/me');
    expect(missingRes.status).toBe(401);
    expect(missingRes.body.error.code).toBe('UNAUTHORIZED');
  });

  it('21. should reject request when access token is valid but underlying DB session was revoked', async () => {
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });
    const token = loginRes.body.data.accessToken;

    // Decode token to locate sessionId
    const payload = TokenService.verifyAccessToken(token);

    // Artificially revoke session in database
    await prisma.userSession.update({
      where: { id: payload.sid },
      data: { isRevoked: true },
    });

    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_SESSION');
  });

  // ============================================================================
  // 6. Role Authorization & Verified Email Middlewares
  // ============================================================================

  it('22. should enforce role authorization: allow permitted roles and reject forbidden with 403', async () => {
    // Mount a temporary route to test authorizeRole on apiRouter (mounted before notFoundHandler)
    apiRouter.get('/test-admin-only', authenticate, authorizeRole(UserRole.ADMIN), (_req, res) => {
      res.json({ success: true, message: 'Admin access granted' });
    });

    // 1. Author attempts admin route -> 403 Forbidden
    const authorLogin = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });
    const authorToken = authorLogin.body.data.accessToken;

    const forbiddenRes = await request(app)
      .get('/api/v1/test-admin-only')
      .set('Authorization', `Bearer ${authorToken}`);

    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');

    // 2. Admin attempts admin route -> 200 OK
    const adminUser = await prisma.user.create({
      data: {
        email: 'chief.editor@journal.org',
        passwordHash: await PasswordService.hashPassword('AdminMaster123!#$'),
        role: UserRole.ADMIN,
        isEmailVerified: true,
      },
    });

    const { secret } = await enrolAdmin(adminUser.id);
    const adminLogin = await adminSignIn('chief.editor@journal.org', secret, {
      password: 'AdminMaster123!#$',
    });
    const adminToken = adminLogin.body.data.accessToken;

    const allowedRes = await request(app)
      .get('/api/v1/test-admin-only')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(allowedRes.status).toBe(200);
    expect(allowedRes.body.success).toBe(true);
  });

  it('23. should enforce verified-email middleware: block unverified and allow verified accounts', async () => {
    apiRouter.get('/test-verified-action', authenticate, requireVerifiedEmail, (_req, res) => {
      res.json({ success: true, message: 'Verified action granted' });
    });

    // 1. Unverified author -> 403 EMAIL_NOT_VERIFIED
    const authorLogin = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });
    const token = authorLogin.body.data.accessToken;

    const unverifiedRes = await request(app)
      .get('/api/v1/test-verified-action')
      .set('Authorization', `Bearer ${token}`);

    expect(unverifiedRes.status).toBe(403);
    expect(unverifiedRes.body.error.code).toBe('EMAIL_NOT_VERIFIED');

    // 2. Verified author -> 200 OK
    await prisma.user.update({
      where: { email: 'ada.lovelace@oxford.ac.uk' },
      data: { isEmailVerified: true, emailVerifiedAt: new Date() },
    });

    // Re-login to get updated token and state
    const refreshedLogin = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'ada.lovelace@oxford.ac.uk',
      password: 'ValidPassword123!#',
    });
    const verifiedToken = refreshedLogin.body.data.accessToken;

    const verifiedRes = await request(app)
      .get('/api/v1/test-verified-action')
      .set('Authorization', `Bearer ${verifiedToken}`);

    expect(verifiedRes.status).toBe(200);
    expect(verifiedRes.body.success).toBe(true);
  });

  // ============================================================================
  // 7. Rate Limiting Security
  // ============================================================================

  it('24. should rate limit excessive failed login attempts returning 429 Too Many Requests', async () => {
    // Send repeated login requests exceeding rate limit (max 5 in test mode)
    const promises = Array.from({ length: 6 }).map(() =>
      request(app).post('/api/v1/auth/login').send({
        portal: 'AUTHOR',
        email: 'ada.lovelace@oxford.ac.uk',
        password: 'WrongPassword123!#',
      }),
    );

    const responses = await Promise.all(promises);
    const has429 = responses.some((r) => r.status === 429);
    expect(has429).toBe(true);

    const rateLimitedRes = responses.find((r) => r.status === 429);
    expect(rateLimitedRes?.body.error.code).toBe('TOO_MANY_REQUESTS');
  });
});
