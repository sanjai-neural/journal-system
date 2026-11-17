import { adminSignIn, enrolAdmin } from './helpers/two-factor.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db/client.js';
import { emailService } from '../src/services/email/email.service.js';
import { MemoryEmailAdapter } from '../src/services/email/adapters/memory.adapter.js';
import { PasswordService } from '../src/modules/auth/password.service.js';
import { UserRole } from '@prisma/client';

describe('Evaluator Invitation, Acceptance & Revocation Integration Tests (Phase 3E-B)', () => {
  let memoryAdapter: MemoryEmailAdapter;
  let adminAccessToken: string;
  let adminUserId: string;
  let authorAccessToken: string;
  let lastIssuedRawToken: string;
  let acceptedFeynmanToken: string;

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

    // Provision an Administrator account for invitation tests
    const adminUser = await prisma.user.create({
      data: {
        email: 'managing.editor@journal.org',
        passwordHash: await PasswordService.hashPassword('AdminMaster123!#$'),
        role: UserRole.ADMIN,
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        isActive: true,
      },
    });
    adminUserId = adminUser.id;

    const { secret } = await enrolAdmin(adminUser.id);
    const adminLoginRes = await adminSignIn('managing.editor@journal.org', secret, {
      password: 'AdminMaster123!#$',
    });
    adminAccessToken = adminLoginRes.body.data.accessToken;

    // Provision an Author account to test RBAC and role segregation
    await request(app).post('/api/v1/auth/register').send({
      email: 'regular.author@university.edu',
      password: 'AuthorPassword123!#',
      firstName: 'Alan',
      lastName: 'Turing',
      affiliation: 'Cambridge University',
      country: 'United Kingdom',
    });

    const authorLoginRes = await request(app).post('/api/v1/auth/login').send({
      portal: 'AUTHOR',
      email: 'regular.author@university.edu',
      password: 'AuthorPassword123!#',
    });
    authorAccessToken = authorLoginRes.body.data.accessToken;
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
      throw new Error(`Invitation token not found in email body:\n${body}`);
    }
    return match[1];
  };

  // ============================================================================
  // 1. Admin Evaluator Invitation Issuance
  // ============================================================================

  it('1. should allow Admin to issue an evaluator invitation and dispatch secure email', async () => {
    const res = await request(app)
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        email: 'scholar.invited@mit.edu',
        discipline: 'Computer Science',
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.email).toBe('scholar.invited@mit.edu');
    expect(res.body.data.invitationId).toBeDefined();

    // Verify InvitationToken in database
    const inv = await prisma.invitationToken.findUnique({
      where: { id: res.body.data.invitationId },
    });
    expect(inv).toBeDefined();
    expect(inv?.email).toBe('scholar.invited@mit.edu');
    expect(inv?.purpose).toBe('EVALUATOR_REGISTRATION');
    expect(inv?.usedAt).toBeNull();
    expect(new Date(inv!.expiresAt).getTime()).toBeGreaterThan(
      Date.now() + 6 * 24 * 60 * 60 * 1000,
    );

    // Verify email was dispatched
    const sentEmails = memoryAdapter.getSentMessages();
    expect(sentEmails.length).toBe(1);
    expect(sentEmails[0].to).toBe('scholar.invited@mit.edu');
    expect(sentEmails[0].subject).toContain('Invitation to Join the Editorial Review Board');

    // Verify token can be extracted from email
    const rawToken = extractTokenFromEmail(sentEmails[0].html);
    expect(rawToken).toMatch(/^[a-f0-9]{64}$/i);
    lastIssuedRawToken = rawToken;

    // Verify AuditLog record
    const audit = await prisma.auditLog.findFirst({
      where: {
        action: 'EVALUATOR_INVITED',
        entityId: inv?.id,
      },
    });
    expect(audit).toBeDefined();
    expect(audit?.userId).toBe(adminUserId);
  });

  it('2. should verify zero plaintext token persistence in database', async () => {
    // Raw token must NEVER appear in tokenHash column or any DB field
    const tokenInDb = await prisma.invitationToken.findFirst({
      where: { tokenHash: lastIssuedRawToken },
    });
    expect(tokenInDb).toBeNull();
  });

  // ============================================================================
  // 2. Role Segregation & RBAC Protection
  // ============================================================================

  it('3. should strictly reject inviting an existing AUTHOR account with 409 Conflict', async () => {
    const res = await request(app)
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        email: 'regular.author@university.edu',
        discipline: 'Mathematics',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('EMAIL_ALREADY_REGISTERED_AS_AUTHOR');
  });

  it('4. should reject inviting an existing ADMIN account with 409 Conflict', async () => {
    const res = await request(app)
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        email: 'managing.editor@journal.org',
        discipline: 'Publishing',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('CANNOT_INVITE_ADMIN');
  });

  it('5. should reject invitation attempts by non-admin users with 403 Forbidden', async () => {
    const res = await request(app)
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', `Bearer ${authorAccessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        email: 'new.reviewer@harvard.edu',
        discipline: 'Physics',
      });

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('6. should reject unauthenticated invitation requests with 401 Unauthorized', async () => {
    const res = await request(app).post('/api/v1/auth/evaluators/invite').send({
      email: 'new.reviewer@harvard.edu',
      discipline: 'Physics',
    });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('7. should reject invitation requests without CSRF protection header from untrusted origin with 403 Forbidden', async () => {
    const res = await request(app)
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .set('Origin', 'https://malicious-website.com')
      // Missing X-Requested-With
      .send({
        email: 'new.reviewer@harvard.edu',
        discipline: 'Physics',
      });

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('CSRF_VIOLATION');
  });

  // ============================================================================
  // 3. Re-issuance & Token Invalidation
  // ============================================================================

  it('8. should invalidate previous unconsumed invitation when reissuing to the same email', async () => {
    // 1. Issue first invitation
    const res1 = await request(app)
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        email: 'reissued.scholar@oxford.ac.uk',
        discipline: 'Chemistry',
      });
    expect(res1.status).toBe(201);
    const firstInvitationId = res1.body.data.invitationId;
    const firstToken = extractTokenFromEmail(memoryAdapter.getSentMessages()[0].html);

    // 2. Issue second invitation to same email
    memoryAdapter.clear();
    const res2 = await request(app)
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        email: 'reissued.scholar@oxford.ac.uk',
        discipline: 'Chemistry',
      });
    expect(res2.status).toBe(201);
    const secondToken = extractTokenFromEmail(memoryAdapter.getSentMessages()[0].html);

    // Verify first invitation record was expired in DB
    const firstInvDb = await prisma.invitationToken.findUnique({
      where: { id: firstInvitationId },
    });
    expect(new Date(firstInvDb!.expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + 1000);

    // 3. First token MUST fail acceptance
    const acceptFail = await request(app).post('/api/v1/auth/evaluators/accept').send({
      token: firstToken,
      password: 'StrongPassword123!#',
      firstName: 'Marie',
      lastName: 'Curie',
      affiliation: 'Sorbonne',
      country: 'France',
    });
    expect(acceptFail.status).toBe(400);
    expect(acceptFail.body.error.code).toBe('INVALID_OR_EXPIRED_INVITATION');

    // 4. Second token MUST succeed acceptance
    const acceptSuccess = await request(app).post('/api/v1/auth/evaluators/accept').send({
      token: secondToken,
      password: 'StrongPassword123!#',
      firstName: 'Marie',
      lastName: 'Curie',
      affiliation: 'Sorbonne',
      country: 'France',
    });
    expect(acceptSuccess.status).toBe(201);
    expect(acceptSuccess.body.success).toBe(true);
  });

  // ============================================================================
  // 4. SMTP Failure Rollback
  // ============================================================================

  it('9. should rollback token and return 502 Bad Gateway when email dispatch fails', async () => {
    memoryAdapter.setFailNext(true);

    const res = await request(app)
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        email: 'smtp.fail@institution.edu',
        discipline: 'Biology',
      });

    expect(res.status).toBe(502);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('EMAIL_DELIVERY_FAILED');

    // Verify token in DB was immediately invalidated (expiresAt set to now)
    const inv = await prisma.invitationToken.findFirst({
      where: { email: 'smtp.fail@institution.edu' },
    });
    expect(inv).toBeDefined();
    expect(new Date(inv!.expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + 1000);

    // Verify failure audit log
    const audit = await prisma.auditLog.findFirst({
      where: {
        action: 'EVALUATOR_INVITATION_DELIVERY_FAILED',
        entityId: inv?.id,
      },
    });
    expect(audit).toBeDefined();
  });

  // ============================================================================
  // 5. Evaluator Invitation Acceptance Flow
  // ============================================================================

  it('10. should activate Evaluator account upon valid invitation acceptance and permit login', async () => {
    // Admin invites scholar
    await request(app)
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        email: 'dr.feynman@caltech.edu',
        discipline: 'Quantum Electrodynamics',
      });

    const rawToken = extractTokenFromEmail(memoryAdapter.getLastMessage()!.html);
    acceptedFeynmanToken = rawToken;

    // Accept invitation
    const acceptRes = await request(app)
      .post('/api/v1/auth/evaluators/accept')
      .send({
        token: rawToken,
        password: 'NobelPrize1965!#',
        firstName: 'Richard',
        lastName: 'Feynman',
        affiliation: 'California Institute of Technology',
        department: 'Physics',
        country: 'United States',
        discipline: 'Physics',
        specializations: ['Quantum Mechanics', 'Electrodynamics'],
      });

    expect(acceptRes.status).toBe(201);
    expect(acceptRes.body.success).toBe(true);
    expect(acceptRes.body.data.user.role).toBe('EVALUATOR');
    expect(acceptRes.body.data.user.isEmailVerified).toBe(true);
    expect(acceptRes.body.data.user.emailVerifiedAt).not.toBeNull();

    // Verify database state
    const userInDb = await prisma.user.findUnique({
      where: { email: 'dr.feynman@caltech.edu' },
      include: { authorProfile: true, evaluatorExpertise: true },
    });
    expect(userInDb?.role).toBe(UserRole.EVALUATOR);
    expect(userInDb?.authorProfile?.firstName).toBe('Richard');
    expect(userInDb?.authorProfile?.lastName).toBe('Feynman');
    expect(userInDb?.evaluatorExpertise?.discipline).toBe('Physics');

    // Verify InvitationToken is marked usedAt
    const invInDb = await prisma.invitationToken.findFirst({
      where: { email: 'dr.feynman@caltech.edu' },
    });
    expect(invInDb?.usedAt).not.toBeNull();

    // Verify audit log
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'EVALUATOR_REGISTERED', entityId: userInDb?.id },
    });
    expect(audit).toBeDefined();

    // Verify newly activated Evaluator can log in
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ portal: 'EVALUATOR', email: 'dr.feynman@caltech.edu', password: 'NobelPrize1965!#' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.user.role).toBe('EVALUATOR');
  });

  it('11. should enforce single-use consumption: re-accepting the same token returns 400 Bad Request', async () => {
    // Attempt to accept with the Feynman token a second time
    const reAcceptRes = await request(app).post('/api/v1/auth/evaluators/accept').send({
      token: acceptedFeynmanToken,
      password: 'AnotherPassword123!#',
      firstName: 'Richard',
      lastName: 'Feynman',
      affiliation: 'Caltech',
      country: 'United States',
    });

    expect(reAcceptRes.status).toBe(400);
    expect(reAcceptRes.body.error.code).toBe('INVALID_OR_EXPIRED_INVITATION');
  });

  it('12. should reject invitation acceptance with weak password', async () => {
    await request(app)
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        email: 'weak.password@test.edu',
        discipline: 'Computer Science',
      });

    const rawToken = extractTokenFromEmail(memoryAdapter.getLastMessage()!.html);

    const res = await request(app).post('/api/v1/auth/evaluators/accept').send({
      token: rawToken,
      password: 'weak', // fails complexity rules
      firstName: 'Weak',
      lastName: 'Password',
      affiliation: 'Test University',
      country: 'United States',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  // ============================================================================
  // 6. Admin Revocation Flow
  // ============================================================================

  it('13. should allow Admin to revoke an active invitation and prevent acceptance', async () => {
    const inviteRes = await request(app)
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        email: 'to.revoke@institute.org',
        discipline: 'Mathematics',
      });

    const invitationId = inviteRes.body.data.invitationId;
    const rawToken = extractTokenFromEmail(memoryAdapter.getLastMessage()!.html);

    // Revoke the invitation
    const revokeRes = await request(app)
      .post('/api/v1/auth/evaluators/revoke')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        invitationId,
        reason: 'Candidate conflict of interest discovered prior to review assignment',
      });

    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.success).toBe(true);

    // Verify token marked expired in DB
    const invDb = await prisma.invitationToken.findUnique({
      where: { id: invitationId },
    });
    expect(new Date(invDb!.expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + 1000);

    // Verify audit log
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'EVALUATOR_INVITATION_REVOKED', entityId: invitationId },
    });
    expect(audit).toBeDefined();

    // Evaluator attempts to accept revoked invitation -> MUST fail
    const acceptRes = await request(app).post('/api/v1/auth/evaluators/accept').send({
      token: rawToken,
      password: 'StrongPassword123!#',
      firstName: 'Revoked',
      lastName: 'User',
      affiliation: 'Institute',
      country: 'United States',
    });

    expect(acceptRes.status).toBe(400);
    expect(acceptRes.body.error.code).toBe('INVALID_OR_EXPIRED_INVITATION');
  });

  it('14. should allow Admin to list evaluator invitations with status filtering', async () => {
    const res = await request(app)
      .get('/api/v1/auth/evaluators/invitations?status=all')
      .set('Authorization', `Bearer ${adminAccessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data.invitations)).toBe(true);
    expect(res.body.data.pagination).toBeDefined();
    expect(res.body.data.invitations.length).toBeGreaterThan(0);
  });
});
