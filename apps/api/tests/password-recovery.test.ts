import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db/client.js';
import { emailService } from '../src/services/email/email.service.js';
import { MemoryEmailAdapter } from '../src/services/email/adapters/memory.adapter.js';
import { PasswordService } from '../src/modules/auth/password.service.js';
import { UserRole } from '@prisma/client';

describe('Password Recovery & Reset Integration Tests (Phase 3E-B)', () => {
  let memoryAdapter: MemoryEmailAdapter;
  let testAuthorId: string;
  let unverifiedAuthorId: string;
  let lastIssuedRawToken: string;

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

    memoryAdapter = emailService.getProvider() as MemoryEmailAdapter;
    memoryAdapter.clear();

    // 1. Provision an active, verified Author account
    const user = await prisma.user.create({
      data: {
        email: 'hypatia.alexandria@ancient.edu',
        passwordHash: await PasswordService.hashPassword('InitialPassword123!#'),
        role: UserRole.AUTHOR,
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        isActive: true,
        authorProfile: {
          create: {
            firstName: 'Hypatia',
            lastName: 'of Alexandria',
            affiliation: 'Library of Alexandria',
            country: 'Egypt',
          },
        },
      },
    });
    testAuthorId = user.id;

    // 2. Provision an active, UNVERIFIED Author account
    const unverifiedUser = await prisma.user.create({
      data: {
        email: 'unverified.author@modern.edu',
        passwordHash: await PasswordService.hashPassword('InitialPassword123!#'),
        role: UserRole.AUTHOR,
        isEmailVerified: false,
        emailVerifiedAt: null,
        isActive: true,
        authorProfile: {
          create: {
            firstName: 'John',
            lastName: 'Doe',
            affiliation: 'State University',
            country: 'United States',
          },
        },
      },
    });
    unverifiedAuthorId = unverifiedUser.id;
  });

  beforeEach(() => {
    memoryAdapter.clear();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const extractTokenFromEmail = (body: string): string => {
    const match = body.match(/token=([a-f0-9]{64})/i);
    if (!match || !match[1]) {
      throw new Error(`Password reset token not found in email body:\n${body}`);
    }
    return match[1];
  };

  // ============================================================================
  // 1. Forgot Password Request & Anti-Enumeration
  // ============================================================================

  it('1. should return generic 200 OK and dispatch reset email for an existing active user', async () => {
    const res = await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'hypatia.alexandria@ancient.edu',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toContain('If an account exists for this email address');

    // Verify AuthToken in database
    const tokenRecord = await prisma.authToken.findFirst({
      where: { userId: testAuthorId, type: 'PASSWORD_RESET' },
    });
    expect(tokenRecord).toBeDefined();
    expect(tokenRecord?.usedAt).toBeNull();
    expect(new Date(tokenRecord!.expiresAt).getTime()).toBeGreaterThan(Date.now() + 50 * 60 * 1000);

    // Verify email was dispatched
    const messages = memoryAdapter.getSentMessages();
    expect(messages.length).toBe(1);
    expect(messages[0].to).toBe('hypatia.alexandria@ancient.edu');
    expect(messages[0].subject).toContain('Reset Your Password');

    const rawToken = extractTokenFromEmail(messages[0].html);
    expect(rawToken).toMatch(/^[a-f0-9]{64}$/i);
    lastIssuedRawToken = rawToken;

    // Verify audit log
    const audit = await prisma.auditLog.findFirst({
      where: {
        action: 'PASSWORD_RESET_REQUESTED',
        userId: testAuthorId,
      },
    });
    expect(audit).toBeDefined();
  });

  it('2. should return identical generic 200 OK for non-existent email without dispatching email', async () => {
    const res = await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'nonexistent.scholar@nowhere.edu',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toContain('If an account exists for this email address');

    // Must NOT dispatch any email
    expect(memoryAdapter.getSentMessages().length).toBe(0);
  });

  it('3. should return generic 200 OK for deactivated user without dispatching email', async () => {
    // Create deactivated user
    await prisma.user.create({
      data: {
        email: 'deactivated.scholar@banned.org',
        passwordHash: await PasswordService.hashPassword('Password123!#$'),
        role: UserRole.AUTHOR,
        isActive: false,
      },
    });

    const res = await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'deactivated.scholar@banned.org',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(memoryAdapter.getSentMessages().length).toBe(0);
  });

  it('4. should verify zero plaintext reset token persistence in database', async () => {
    // Raw token must NEVER appear in tokenHash column
    const tokenInDb = await prisma.authToken.findFirst({
      where: { tokenHash: lastIssuedRawToken },
    });
    expect(tokenInDb).toBeNull();
  });

  // ============================================================================
  // 2. Token Invalidation on New Request
  // ============================================================================

  it('5. should invalidate previous reset tokens when a new reset link is requested', async () => {
    // 1. First reset request
    await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'hypatia.alexandria@ancient.edu',
    });
    const firstToken = extractTokenFromEmail(memoryAdapter.getLastMessage()!.html);

    // 2. Second reset request
    memoryAdapter.clear();
    await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'hypatia.alexandria@ancient.edu',
    });
    const secondToken = extractTokenFromEmail(memoryAdapter.getLastMessage()!.html);

    // 3. First token MUST fail
    const resetFail = await request(app).post('/api/v1/auth/reset-password').send({
      token: firstToken,
      password: 'BrandNewPassword123!#',
    });
    expect(resetFail.status).toBe(400);
    expect(resetFail.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');

    // 4. Second token MUST succeed
    const resetSuccess = await request(app).post('/api/v1/auth/reset-password').send({
      token: secondToken,
      password: 'BrandNewPassword123!#',
    });
    expect(resetSuccess.status).toBe(200);
    expect(resetSuccess.body.success).toBe(true);
  });

  // ============================================================================
  // 3. Password Reset & Session Invalidation
  // ============================================================================

  it('6. should reset password, update database, and allow login with new password', async () => {
    // Login with current password to get an active session
    const loginBefore = await request(app)
      .post('/api/v1/auth/login')
      .send({
        portal: 'AUTHOR',
        email: 'hypatia.alexandria@ancient.edu',
        password: 'BrandNewPassword123!#',
      });
    expect(loginBefore.status).toBe(200);
    const activeSessionId = loginBefore.body.data.user.id;

    // Request new reset
    await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'hypatia.alexandria@ancient.edu',
    });
    const resetToken = extractTokenFromEmail(memoryAdapter.getLastMessage()!.html);

    // Reset password to a newer password
    const resetRes = await request(app).post('/api/v1/auth/reset-password').send({
      token: resetToken,
      password: 'NewestSecurePassword123!#',
    });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.success).toBe(true);

    // Verify OLD password no longer authenticates
    const oldLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({
        portal: 'AUTHOR',
        email: 'hypatia.alexandria@ancient.edu',
        password: 'BrandNewPassword123!#',
      });
    expect(oldLogin.status).toBe(401);

    // Verify NEW password successfully logs in
    const newLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({
        portal: 'AUTHOR',
        email: 'hypatia.alexandria@ancient.edu',
        password: 'NewestSecurePassword123!#',
      });
    expect(newLogin.status).toBe(200);
    expect(newLogin.body.data.user.email).toBe('hypatia.alexandria@ancient.edu');

    // Verify all prior sessions were revoked in database
    const activeSessions = await prisma.userSession.findMany({
      where: { userId: testAuthorId, isRevoked: false },
    });
    // Only the brand-new login session should be active
    expect(activeSessions.length).toBe(1);
  });

  // ============================================================================
  // 4. Email Verification State Preservation (Anti-Elevation)
  // ============================================================================

  it('7. should strictly preserve unverified email status when resetting password on unverified account', async () => {
    // Verify initial state is unverified
    const beforeUser = await prisma.user.findUnique({ where: { id: unverifiedAuthorId } });
    expect(beforeUser?.isEmailVerified).toBe(false);
    expect(beforeUser?.emailVerifiedAt).toBeNull();

    // Request password reset for unverified user
    await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'unverified.author@modern.edu',
    });
    const resetToken = extractTokenFromEmail(memoryAdapter.getLastMessage()!.html);

    // Perform password reset
    const resetRes = await request(app).post('/api/v1/auth/reset-password').send({
      token: resetToken,
      password: 'UnverifiedReset123!#',
    });
    expect(resetRes.status).toBe(200);

    // Verify state in DB MUST STILL BE UNVERIFIED
    const afterUser = await prisma.user.findUnique({ where: { id: unverifiedAuthorId } });
    expect(afterUser?.isEmailVerified).toBe(false);
    expect(afterUser?.emailVerifiedAt).toBeNull();
  });

  // ============================================================================
  // 5. Token Protection & Replay Rejection
  // ============================================================================

  it('8. should enforce single-use consumption: re-using a consumed reset token returns 400 Bad Request', async () => {
    // Request reset
    await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'hypatia.alexandria@ancient.edu',
    });
    const token = extractTokenFromEmail(memoryAdapter.getLastMessage()!.html);

    // First reset -> succeeds
    const res1 = await request(app).post('/api/v1/auth/reset-password').send({
      token,
      password: 'FreshPassword123!#',
    });
    expect(res1.status).toBe(200);

    // Second reset with SAME token -> fails with 400
    const res2 = await request(app).post('/api/v1/auth/reset-password').send({
      token,
      password: 'AnotherPassword123!#',
    });
    expect(res2.status).toBe(400);
    expect(res2.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  it('9. should reject password reset with weak passwords failing complexity rules', async () => {
    await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'hypatia.alexandria@ancient.edu',
    });
    const token = extractTokenFromEmail(memoryAdapter.getLastMessage()!.html);

    // Weak password
    const res = await request(app).post('/api/v1/auth/reset-password').send({
      token,
      password: 'weak',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
