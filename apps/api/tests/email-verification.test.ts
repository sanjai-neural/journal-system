import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { apiRouter } from '../src/routes/index.js';
import { prisma } from '../src/db/client.js';
import { emailService } from '../src/services/email/email.service.js';
import { MemoryEmailAdapter } from '../src/services/email/adapters/memory.adapter.js';
import { TokenRepository } from '../src/modules/auth/token.repository.js';
import { authenticate } from '../src/middlewares/authenticate.js';
import { requireVerifiedEmail } from '../src/middlewares/require-verified-email.js';

describe('Email Verification & Token Consumption Integration Tests (Phase 3D-B)', () => {
  let memoryAdapter: MemoryEmailAdapter;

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
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // Helper function to extract 64-char hex token from verification link in email
  const extractTokenFromEmail = (body: string): string => {
    const match = body.match(/token=([a-f0-9]{64})/i);
    if (!match || !match[1]) {
      throw new Error(`Verification token not found in email body:\n${body}`);
    }
    return match[1];
  };

  // ============================================================================
  // 1. Token Generation & Hash Creation
  // ============================================================================
  it('1. should generate a 256-bit AuthToken record with SHA-256 hash upon author registration', async () => {
    const regRes = await request(app).post('/api/v1/auth/register').send({
      email: 'emmy.noether@gottingen.de',
      password: 'StrongPassword123!#',
      salutation: 'Prof.',
      firstName: 'Emmy',
      lastName: 'Noether',
      affiliation: 'University of Göttingen',
      country: 'Germany',
    });

    expect(regRes.status).toBe(201);
    expect(regRes.body.success).toBe(true);

    const tokenRecord = await prisma.authToken.findFirst({
      where: {
        user: { email: 'emmy.noether@gottingen.de' },
        type: 'EMAIL_VERIFICATION',
      },
    });

    expect(tokenRecord).toBeDefined();
    expect(tokenRecord?.tokenHash).toHaveLength(64);
    expect(tokenRecord?.usedAt).toBeNull();
    // Expiry must be roughly 24 hours into the future
    const expectedMinExpiry = Date.now() + 23 * 60 * 60 * 1000;
    const expectedMaxExpiry = Date.now() + 25 * 60 * 60 * 1000;
    expect(tokenRecord?.expiresAt.getTime()).toBeGreaterThan(expectedMinExpiry);
    expect(tokenRecord?.expiresAt.getTime()).toBeLessThan(expectedMaxExpiry);
  });

  // ============================================================================
  // 2. Zero Plaintext Persistence
  // ============================================================================
  it('2. should verify zero plaintext token persistence in database', async () => {
    const lastEmail = memoryAdapter.getLastMessage();
    expect(lastEmail).toBeDefined();

    const rawToken = extractTokenFromEmail(lastEmail!.html);
    expect(rawToken).toHaveLength(64);

    const tokenRecord = await prisma.authToken.findFirst({
      where: {
        user: { email: 'emmy.noether@gottingen.de' },
        type: 'EMAIL_VERIFICATION',
      },
    });

    // The database must NOT store the raw token string
    expect(tokenRecord?.tokenHash).not.toBe(rawToken);
    // The database must store the SHA-256 hash of the raw token
    const calculatedHash = TokenRepository.hashToken(rawToken);
    expect(tokenRecord?.tokenHash).toBe(calculatedHash);
  });

  // ============================================================================
  // 3. Email Dispatch via Memory Adapter
  // ============================================================================
  it('3. should dispatch verification email via adapter with recipient, subject, and valid link', async () => {
    const sentEmails = memoryAdapter.getSentMessages();
    expect(sentEmails.length).toBeGreaterThanOrEqual(1);

    const email = memoryAdapter.getLastMessage();
    expect(email?.to).toBe('emmy.noether@gottingen.de');
    expect(email?.subject).toContain('Verify Your Author Account');
    expect(email?.html).toContain('Emmy Noether');
    expect(email?.html).toContain('/verify-email?token=');
    expect(email?.text).toContain('/verify-email?token=');
  });

  // ============================================================================
  // 4. Successful Email Verification
  // ============================================================================
  it('4. should verify email with valid token returning 200 OK and updating User state', async () => {
    const lastEmail = memoryAdapter.getLastMessage();
    const rawToken = extractTokenFromEmail(lastEmail!.html);

    const verifyRes = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: rawToken });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.success).toBe(true);
    expect(verifyRes.body.data.isEmailVerified).toBe(true);
    expect(verifyRes.body.data.emailVerifiedAt).toBeDefined();

    const verifiedUser = await prisma.user.findUnique({
      where: { email: 'emmy.noether@gottingen.de' },
    });

    expect(verifiedUser?.isEmailVerified).toBe(true);
    expect(verifiedUser?.emailVerifiedAt).not.toBeNull();
  });

  // ============================================================================
  // 5. Database Consistency Verification
  // ============================================================================
  it('5. should enforce email verification consistency constraint on User table', async () => {
    // Attempting to set emailVerifiedAt while isEmailVerified = false violates chk_user_email_verified_consistency
    await expect(
      prisma.$executeRawUnsafe(`
        UPDATE "User"
        SET "isEmailVerified" = false, "emailVerifiedAt" = NOW()
        WHERE email = 'emmy.noether@gottingen.de'
      `),
    ).rejects.toThrow();

    // Verify verified state remains intact
    const user = await prisma.user.findUnique({
      where: { email: 'emmy.noether@gottingen.de' },
    });
    expect(user?.isEmailVerified).toBe(true);
    expect(user?.emailVerifiedAt).not.toBeNull();
  });

  // ============================================================================
  // 6. Single-Use Token Consumption
  // ============================================================================
  it('6. should enforce single-use token consumption (re-verification attempt returns 400)', async () => {
    const tokenRecord = await prisma.authToken.findFirst({
      where: {
        user: { email: 'emmy.noether@gottingen.de' },
        type: 'EMAIL_VERIFICATION',
      },
    });
    expect(tokenRecord?.usedAt).not.toBeNull();

    // Present the same already-consumed token
    const lastEmail = memoryAdapter.getLastMessage();
    const rawToken = extractTokenFromEmail(lastEmail!.html);

    const replayRes = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: rawToken });

    expect(replayRes.status).toBe(400);
    expect(replayRes.body.success).toBe(false);
    expect(replayRes.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  // ============================================================================
  // 7. Expired Token Rejection
  // ============================================================================
  it('7. should reject expired verification token returning 400 Bad Request', async () => {
    // Register author
    await request(app).post('/api/v1/auth/register').send({
      email: 'katherine.johnson@nasa.gov',
      password: 'ValidPassword123!#',
      salutation: 'Dr.',
      firstName: 'Katherine',
      lastName: 'Johnson',
      affiliation: 'NASA Langley',
      country: 'United States',
    });

    const email = memoryAdapter.getLastMessage();
    const rawToken = extractTokenFromEmail(email!.html);

    // Manually backdate the token expiration to 2 hours ago
    await prisma.authToken.updateMany({
      where: { user: { email: 'katherine.johnson@nasa.gov' } },
      data: { expiresAt: new Date(Date.now() - 2 * 60 * 60 * 1000) },
    });

    const verifyRes = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: rawToken });

    expect(verifyRes.status).toBe(400);
    expect(verifyRes.body.success).toBe(false);
    expect(verifyRes.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');

    const user = await prisma.user.findUnique({
      where: { email: 'katherine.johnson@nasa.gov' },
    });
    expect(user?.isEmailVerified).toBe(false);
    expect(user?.emailVerifiedAt).toBeNull();
  });

  // ============================================================================
  // 8. Invalid / Tampered Token Rejection
  // ============================================================================
  it('8. should reject invalid or tampered tokens returning appropriate 400 error codes', async () => {
    // Random 64-char hex token not present in DB
    const nonExistentHexToken = 'a'.repeat(64);
    const nonExistentRes = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: nonExistentHexToken });

    expect(nonExistentRes.status).toBe(400);
    expect(nonExistentRes.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');

    // Invalid format (not a 64-char hex string)
    const malformedRes = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: 'malformed-short-token' });

    expect(malformedRes.status).toBe(400);
    expect(malformedRes.body.error.code).toBe('VALIDATION_ERROR');
  });

  // ============================================================================
  // 9. Wrong Purpose Token Rejection
  // ============================================================================
  it('9. should reject tokens created for different purposes (e.g., PASSWORD_RESET)', async () => {
    const user = await prisma.user.findUnique({
      where: { email: 'katherine.johnson@nasa.gov' },
    });

    const { rawToken: resetToken, tokenHash: resetHash } = TokenRepository.generateSecureToken();
    await prisma.authToken.create({
      data: {
        userId: user!.id,
        type: 'PASSWORD_RESET',
        tokenHash: resetHash,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const verifyRes = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: resetToken });

    expect(verifyRes.status).toBe(400);
    expect(verifyRes.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  // ============================================================================
  // 10. Concurrent Token Consumption Protection
  // ============================================================================
  it('10. should protect concurrent token consumption: exactly one succeeds and one fails', async () => {
    await request(app).post('/api/v1/auth/register').send({
      email: 'hypatia@alexandria.edu',
      password: 'ValidPassword123!#',
      salutation: 'Prof.',
      firstName: 'Hypatia',
      lastName: 'Alexandria',
      affiliation: 'Museum of Alexandria',
      country: 'Egypt',
    });

    const email = memoryAdapter.getLastMessage();
    const rawToken = extractTokenFromEmail(email!.html);

    // Launch simultaneous verification requests with the same token
    const [res1, res2] = await Promise.all([
      request(app).post('/api/v1/auth/verify-email').send({ token: rawToken }),
      request(app).post('/api/v1/auth/verify-email').send({ token: rawToken }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 400]);

    const successRes = res1.status === 200 ? res1 : res2;
    const failRes = res1.status === 400 ? res1 : res2;

    expect(successRes.body.success).toBe(true);
    expect(failRes.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  // ============================================================================
  // 11. Resend Verification Success
  // ============================================================================
  it('11. should successfully resend verification email for unverified author account', async () => {
    await request(app).post('/api/v1/auth/register').send({
      email: 'chien-shiung.wu@columbia.edu',
      password: 'ValidPassword123!#',
      salutation: 'Prof.',
      firstName: 'Chien-Shiung',
      lastName: 'Wu',
      affiliation: 'Columbia University',
      country: 'United States',
    });

    memoryAdapter.clear();

    const resendRes = await request(app)
      .post('/api/v1/auth/resend-verification')
      .send({ email: 'chien-shiung.wu@columbia.edu' });

    expect(resendRes.status).toBe(200);
    expect(resendRes.body.success).toBe(true);
    expect(resendRes.body.message).toContain('If an unverified account exists');

    const sentEmails = memoryAdapter.getSentMessages();
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toBe('chien-shiung.wu@columbia.edu');
  });

  // ============================================================================
  // 12. Previous Token Invalidation on Resend
  // ============================================================================
  it('12. should invalidate previous verification tokens when a new verification link is requested', async () => {
    // Register author
    await request(app).post('/api/v1/auth/register').send({
      email: 'vera.rubin@carnegie.edu',
      password: 'ValidPassword123!#',
      salutation: 'Dr.',
      firstName: 'Vera',
      lastName: 'Rubin',
      affiliation: 'Carnegie Institution',
      country: 'United States',
    });

    const firstEmail = memoryAdapter.getLastMessage();
    const token1 = extractTokenFromEmail(firstEmail!.html);

    // Request verification resend
    await request(app)
      .post('/api/v1/auth/resend-verification')
      .send({ email: 'vera.rubin@carnegie.edu' });

    const secondEmail = memoryAdapter.getLastMessage();
    const token2 = extractTokenFromEmail(secondEmail!.html);

    expect(token1).not.toBe(token2);

    // Attempting to consume token1 must now be rejected
    const verifyOldRes = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: token1 });

    expect(verifyOldRes.status).toBe(400);
    expect(verifyOldRes.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');

    // Consuming token2 must succeed
    const verifyNewRes = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: token2 });

    expect(verifyNewRes.status).toBe(200);
    expect(verifyNewRes.body.data.isEmailVerified).toBe(true);
  });

  // ============================================================================
  // 13. Anti-Enumeration on Resend (Non-Existent Email)
  // ============================================================================
  it('13. should return identical generic 200 response for non-existent email without dispatching', async () => {
    memoryAdapter.clear();

    const res = await request(app)
      .post('/api/v1/auth/resend-verification')
      .send({ email: 'nonexistent.astronomer@oxford.ac.uk' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toContain('If an unverified account exists');
    expect(memoryAdapter.getSentMessages()).toHaveLength(0);
  });

  // ============================================================================
  // 14. Anti-Enumeration on Resend (Already Verified User)
  // ============================================================================
  it('14. should return identical generic 200 response for already-verified email without dispatching', async () => {
    // Emmy Noether is already verified from test 4
    memoryAdapter.clear();

    const res = await request(app)
      .post('/api/v1/auth/resend-verification')
      .send({ email: 'emmy.noether@gottingen.de' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toContain('If an unverified account exists');
    expect(memoryAdapter.getSentMessages()).toHaveLength(0);
  });

  // ============================================================================
  // 15. Rate Limiting on Resend
  // ============================================================================
  it('15. should rate limit verification resend requests returning 429 after 3 attempts', async () => {
    await request(app).post('/api/v1/auth/register').send({
      email: 'maryam.mirzakhani@stanford.edu',
      password: 'ValidPassword123!#',
      salutation: 'Prof.',
      firstName: 'Maryam',
      lastName: 'Mirzakhani',
      affiliation: 'Stanford University',
      country: 'United States',
    });

    // Send 3 requests (allowed by max: 3)
    for (let i = 0; i < 3; i++) {
      const res = await request(app)
        .post('/api/v1/auth/resend-verification')
        .send({ email: 'maryam.mirzakhani@stanford.edu' });
      expect(res.status).toBe(200);
    }

    // 4th request must be rejected with 429 Too Many Requests
    const res4 = await request(app)
      .post('/api/v1/auth/resend-verification')
      .send({ email: 'maryam.mirzakhani@stanford.edu' });

    expect(res4.status).toBe(429);
    expect(res4.body.error.code).toBe('TOO_MANY_REQUESTS');
  });

  // ============================================================================
  // 16. Audit Trail Completeness
  // ============================================================================
  it('16. should record immutable audit log entries for email verification and resend events', async () => {
    const verifiedLog = await prisma.auditLog.findFirst({
      where: {
        action: 'EMAIL_VERIFIED',
        user: { email: 'emmy.noether@gottingen.de' },
      },
    });

    expect(verifiedLog).toBeDefined();
    expect(verifiedLog?.entityType).toBe('User');
    expect(verifiedLog?.details).toMatchObject({
      email: 'emmy.noether@gottingen.de',
    });

    const resentLog = await prisma.auditLog.findFirst({
      where: {
        action: 'VERIFICATION_EMAIL_RESENT',
        user: { email: 'chien-shiung.wu@columbia.edu' },
      },
    });

    expect(resentLog).toBeDefined();
    expect(resentLog?.entityType).toBe('User');
    expect(resentLog?.details).toMatchObject({
      email: 'chien-shiung.wu@columbia.edu',
    });
  });

  // ============================================================================
  // 17. Middleware Unlocking
  // ============================================================================
  it('17. should unlock protected endpoints with requireVerifiedEmail middleware after verification', async () => {
    apiRouter.get(
      '/test-author-manuscript-submission',
      authenticate,
      requireVerifiedEmail,
      (_req, res) => {
        res.json({ success: true, message: 'Manuscript submission portal accessible' });
      },
    );

    // Register author
    await request(app).post('/api/v1/auth/register').send({
      email: 'dorothy.vaughan@nasa.gov',
      password: 'ValidPassword123!#',
      salutation: 'Ms.',
      firstName: 'Dorothy',
      lastName: 'Vaughan',
      affiliation: 'NASA Langley',
      country: 'United States',
    });

    // Login while unverified
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({
        portal: 'AUTHOR',
        email: 'dorothy.vaughan@nasa.gov',
        password: 'ValidPassword123!#',
      });
    const unverifiedToken = loginRes.body.data.accessToken;

    // Access blocked with 403 EMAIL_NOT_VERIFIED
    const blockedRes = await request(app)
      .get('/api/v1/test-author-manuscript-submission')
      .set('Authorization', `Bearer ${unverifiedToken}`);

    expect(blockedRes.status).toBe(403);
    expect(blockedRes.body.error.code).toBe('EMAIL_NOT_VERIFIED');

    // Complete verification
    const email = memoryAdapter.getLastMessage();
    const rawToken = extractTokenFromEmail(email!.html);
    await request(app).post('/api/v1/auth/verify-email').send({ token: rawToken });

    // Login with verified account
    const refreshedLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({
        portal: 'AUTHOR',
        email: 'dorothy.vaughan@nasa.gov',
        password: 'ValidPassword123!#',
      });
    const verifiedToken = refreshedLogin.body.data.accessToken;

    // Access granted with 200 OK
    const allowedRes = await request(app)
      .get('/api/v1/test-author-manuscript-submission')
      .set('Authorization', `Bearer ${verifiedToken}`);

    expect(allowedRes.status).toBe(200);
    expect(allowedRes.body.success).toBe(true);
  });

  // ============================================================================
  // 18. Email Delivery Failure Resiliency
  // ============================================================================
  it('18. should gracefully handle email transport failure without failing author registration', async () => {
    memoryAdapter.setFailNext(true);

    const regRes = await request(app).post('/api/v1/auth/register').send({
      email: 'lise.meitner@berlin.de',
      password: 'ValidPassword123!#',
      salutation: 'Prof.',
      firstName: 'Lise',
      lastName: 'Meitner',
      affiliation: 'Kaiser Wilhelm Institute',
      country: 'Germany',
    });

    // Registration must succeed even though email transport failed
    expect(regRes.status).toBe(201);
    expect(regRes.body.success).toBe(true);

    // Verify token was still created in DB
    const token = await prisma.authToken.findFirst({
      where: { user: { email: 'lise.meitner@berlin.de' } },
    });
    expect(token).toBeDefined();

    // Verify audit log captured the delivery failure
    const failureLog = await prisma.auditLog.findFirst({
      where: {
        action: 'VERIFICATION_EMAIL_DELIVERY_FAILED',
        user: { email: 'lise.meitner@berlin.de' },
      },
    });

    expect(failureLog).toBeDefined();
    expect(failureLog?.details).toMatchObject({
      email: 'lise.meitner@berlin.de',
    });
  });
});
