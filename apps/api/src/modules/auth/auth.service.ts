import { UserRole } from '@prisma/client';
import { AuthRepository } from './auth.repository.js';
import { PasswordService } from './password.service.js';
import { TokenService } from './token.service.js';
import { TokenRepository } from './token.repository.js';
import { SessionMetadata, SessionService } from './session.service.js';
import {
  RegisterInput,
  LoginInput,
  VerifyEmailInput,
  ResendVerificationInput,
  InviteEvaluatorInput,
  AcceptEvaluatorInvitationInput,
  ForgotPasswordInput,
  ResetPasswordInput,
} from './auth.validation.js';
import { emailService } from '../../services/email/email.service.js';
import { prisma } from '../../db/client.js';

export interface SanitizedUser {
  id: string;
  email: string;
  role: UserRole;
  isEmailVerified: boolean;
  emailVerifiedAt: Date | null;
  isActive: boolean;
  createdAt: Date;
  profile?: {
    id: string;
    salutation: string | null;
    firstName: string;
    lastName: string;
    affiliation: string;
    department: string | null;
    country: string;
    orcid: string | null;
  } | null;
  expertise?: {
    id: string;
    discipline: string;
    specializations: string[];
    isAvailable: boolean;
  } | null;
}

/** Shape of a user row that may carry its (author/evaluator) profile. */
interface UserWithOptionalProfile {
  id: string;
  email: string;
  role: UserRole;
  isEmailVerified: boolean;
  emailVerifiedAt: Date | null;
  isActive: boolean;
  createdAt: Date;
  authorProfile?: {
    id: string;
    salutation: string | null;
    firstName: string;
    lastName: string;
    affiliation: string;
    department: string | null;
    country: string;
    orcid: string | null;
  } | null;
}

/**
 * The single place that decides what a client may learn about a user. Every authentication response
 * (login, refresh, recovery, /me) goes through it so the client sees the same shape — including the
 * profile — no matter which endpoint produced the session. (Refresh used to omit the profile, so
 * names vanished from the UI after every page reload.)
 */
export function toSanitizedUser(user: UserWithOptionalProfile): SanitizedUser {
  const profile = user.authorProfile;
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    isEmailVerified: user.isEmailVerified,
    emailVerifiedAt: user.emailVerifiedAt,
    isActive: user.isActive,
    createdAt: user.createdAt,
    profile: profile
      ? {
          id: profile.id,
          salutation: profile.salutation,
          firstName: profile.firstName,
          lastName: profile.lastName,
          affiliation: profile.affiliation,
          department: profile.department,
          country: profile.country,
          orcid: profile.orcid,
        }
      : null,
  };
}

/** Re-reads the user with its profile; session rotation returns the bare user row only. */
async function sanitizedUserWithProfile(user: UserWithOptionalProfile): Promise<SanitizedUser> {
  const full = await AuthRepository.findUserById(user.id);
  return toSanitizedUser(full ?? user);
}

export class AuthService {
  /**
   * Public Author self-registration.
   * Transactionally provisions a User and AuthorProfile in unverified email state.
   */
  public static async register(
    input: RegisterInput,
    metadata: SessionMetadata,
  ): Promise<SanitizedUser> {
    const existing = await AuthRepository.findUserByEmail(input.email);
    if (existing) {
      const error: any = new Error('An account with this email address already exists.');
      error.statusCode = 409;
      error.code = 'EMAIL_CONFLICT';
      throw error;
    }

    const passwordHash = await PasswordService.hashPassword(input.password);

    // Generate 256-bit verification token and SHA-256 hash
    const { rawToken, tokenHash } = TokenRepository.generateSecureToken();
    const verificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const { user, profile } = await AuthRepository.createAuthorWithProfile({
      email: input.email,
      passwordHash,
      profile: {
        salutation: input.salutation,
        firstName: input.firstName,
        lastName: input.lastName,
        affiliation: input.affiliation,
        department: input.department,
        country: input.country,
        orcid: input.orcid,
      },
      verificationToken: {
        tokenHash,
        expiresAt: verificationExpiresAt,
      },
    });

    // Dispatch verification email asynchronously after transaction commits
    try {
      const authorFullName = `${profile.firstName} ${profile.lastName}`.trim();
      const sendResult = await emailService.sendVerificationEmail(
        user.email,
        authorFullName,
        rawToken,
      );

      if (!sendResult.success) {
        await AuthRepository.createAuditLog({
          userId: user.id,
          userRole: user.role,
          action: 'VERIFICATION_EMAIL_DELIVERY_FAILED',
          entityType: 'User',
          entityId: user.id,
          details: {
            reason: sendResult.error || 'Email transport rejected message',
            email: user.email,
          },
          ipAddress: metadata.ipAddress,
          userAgent: metadata.userAgent,
        });
      }
    } catch (dispatchErr: any) {
      await AuthRepository.createAuditLog({
        userId: user.id,
        userRole: user.role,
        action: 'VERIFICATION_EMAIL_DELIVERY_FAILED',
        entityType: 'User',
        entityId: user.id,
        details: {
          reason: dispatchErr.message || 'Email service exception',
          email: user.email,
        },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });
    }

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      isEmailVerified: user.isEmailVerified,
      emailVerifiedAt: user.emailVerifiedAt,
      isActive: user.isActive,
      createdAt: user.createdAt,
      profile: {
        id: profile.id,
        salutation: profile.salutation,
        firstName: profile.firstName,
        lastName: profile.lastName,
        affiliation: profile.affiliation,
        department: profile.department,
        country: profile.country,
        orcid: profile.orcid,
      },
    };
  }

  /**
   * Universal Login for AUTHOR, EVALUATOR, and ADMIN accounts.
   * Employs constant-time dummy verification for unknown users to neutralize timing enumeration.
   */
  public static async login(
    input: LoginInput,
    metadata: SessionMetadata,
  ): Promise<{ accessToken: string; refreshToken: string; user: SanitizedUser }> {
    const user = await AuthRepository.findUserByEmail(input.email);

    if (!user) {
      // Execute dummy verification with equal Argon2id parameters
      await PasswordService.dummyVerify(input.password);
      const error: any = new Error('Invalid email or password.');
      error.statusCode = 401;
      error.code = 'INVALID_CREDENTIALS';
      throw error;
    }

    const isMatch = await PasswordService.verifyPassword(user.passwordHash, input.password);
    if (!isMatch) {
      const error: any = new Error('Invalid email or password.');
      error.statusCode = 401;
      error.code = 'INVALID_CREDENTIALS';
      throw error;
    }

    if (!user.isActive) {
      const error: any = new Error('User account has been deactivated or disabled.');
      error.statusCode = 403;
      error.code = 'ACCOUNT_DISABLED';
      throw error;
    }

    // Provision new session family and cryptographically random 256-bit refresh token
    const { refreshToken, session } = await SessionService.createInitialSession(user.id, metadata);

    // Issue signed JWT access token (15m TTL)
    const accessToken = TokenService.generateAccessToken({
      userId: user.id,
      email: user.email,
      role: user.role,
      sessionId: session.id,
      isEmailVerified: user.isEmailVerified,
    });

    // Record login audit event
    await AuthRepository.createAuditLog({
      userId: user.id,
      userRole: user.role,
      action: 'USER_LOGIN',
      entityType: 'User',
      entityId: user.id,
      details: {
        email: user.email,
        sessionId: session.id,
      },
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
    });

    const sanitizedUser = toSanitizedUser(user);

    return {
      accessToken,
      refreshToken,
      user: sanitizedUser,
    };
  }

  /**
   * Refreshes access token and rotates refresh token using atomic lineage tracking.
   */
  public static async refresh(
    rawRefreshToken: string,
    metadata: SessionMetadata,
    recoveryProofHash?: string,
  ): Promise<{ accessToken: string; newRefreshToken: string; user: SanitizedUser }> {
    const { newRefreshToken, successorSession, user } = await SessionService.rotateSession(
      rawRefreshToken,
      metadata,
      recoveryProofHash,
    );

    const accessToken = TokenService.generateAccessToken({
      userId: user.id,
      email: user.email,
      role: user.role,
      sessionId: successorSession.id,
      isEmailVerified: user.isEmailVerified,
    });

    const sanitizedUser = await sanitizedUserWithProfile(user);

    return {
      accessToken,
      newRefreshToken,
      user: sanitizedUser,
    };
  }

  /**
   * Proposed Prerequisite B-3: Cookie-Free Idempotent Refresh Recovery
   */
  public static async refreshRecovery(
    rawRefreshToken: string,
    recoveryProofR: string,
    metadata: SessionMetadata,
  ): Promise<{ accessToken: string; reconciliationToken: string; user: SanitizedUser }> {
    const result = await SessionService.recoverSession(rawRefreshToken, recoveryProofR, metadata);

    const sanitizedUser = await sanitizedUserWithProfile(result.user);

    return {
      accessToken: result.accessToken,
      reconciliationToken: result.reconciliationToken,
      user: sanitizedUser,
    };
  }

  /**
   * Proposed Prerequisite B-3: Explicit Cookie Reconciliation
   */
  public static async reconcileCookie(
    reconciliationToken: string,
  ): Promise<{ successorRefreshToken: string; user: SanitizedUser }> {
    const result = await SessionService.reconcileCookie(reconciliationToken);

    const sanitizedUser = await sanitizedUserWithProfile(result.user);

    return {
      successorRefreshToken: result.successorRefreshToken,
      user: sanitizedUser,
    };
  }

  /**
   * Revokes the current authenticated session or session family by cookie.
   */
  public static async logout(
    sessionIdOrToken: string | undefined,
    userId: string | undefined,
    metadata: SessionMetadata,
    isCookie: boolean = false,
  ): Promise<void> {
    if (isCookie && sessionIdOrToken) {
      await SessionService.revokeSessionFamilyByCookie(sessionIdOrToken, metadata);
    } else if (sessionIdOrToken && userId) {
      await SessionService.revokeCurrentSession(sessionIdOrToken, userId, metadata);
    }
  }

  /**
   * Retrieves sanitized profile of current authenticated user from database.
   */
  public static async getCurrentUser(userId: string): Promise<SanitizedUser> {
    const user = await AuthRepository.findUserById(userId);

    if (!user) {
      const error: any = new Error('User not found.');
      error.statusCode = 404;
      error.code = 'USER_NOT_FOUND';
      throw error;
    }

    if (!user.isActive) {
      const error: any = new Error('User account has been deactivated or disabled.');
      error.statusCode = 403;
      error.code = 'ACCOUNT_DISABLED';
      throw error;
    }

    return toSanitizedUser(user);
  }

  /**
   * Verifies an author account by consuming a valid, unexpired, single-use EMAIL_VERIFICATION token.
   */
  public static async verifyEmail(
    input: VerifyEmailInput,
    metadata: SessionMetadata,
  ): Promise<{ isEmailVerified: boolean; emailVerifiedAt: Date }> {
    const presentedHash = TokenRepository.hashToken(input.token);
    const token = await TokenRepository.findTokenByHash(presentedHash);

    // Validate token existence, type, expiry, and unconsumed state
    if (!token || token.type !== 'EMAIL_VERIFICATION' || token.usedAt !== null) {
      const error: any = new Error(
        'The verification token is invalid, expired, or has already been used. Please request a new verification link.',
      );
      error.statusCode = 400;
      error.code = 'INVALID_OR_EXPIRED_TOKEN';
      throw error;
    }

    if (new Date() > token.expiresAt) {
      const error: any = new Error(
        'The verification token is invalid, expired, or has already been used. Please request a new verification link.',
      );
      error.statusCode = 400;
      error.code = 'INVALID_OR_EXPIRED_TOKEN';
      throw error;
    }

    if (!token.user.isActive) {
      const error: any = new Error('User account has been deactivated or disabled.');
      error.statusCode = 403;
      error.code = 'ACCOUNT_DISABLED';
      throw error;
    }

    try {
      const updatedUser = await TokenRepository.consumeVerificationToken(
        token.id,
        token.userId,
        metadata,
      );

      return {
        isEmailVerified: updatedUser.isEmailVerified,
        emailVerifiedAt: updatedUser.emailVerifiedAt!,
      };
    } catch {
      const error: any = new Error(
        'The verification token is invalid, expired, or has already been used. Please request a new verification link.',
      );
      error.statusCode = 400;
      error.code = 'INVALID_OR_EXPIRED_TOKEN';
      throw error;
    }
  }

  /**
   * Resends verification email for eligible active unverified accounts.
   * Employs bounded timing mitigation and always returns generic response to defend against account enumeration.
   */
  public static async resendVerification(
    input: ResendVerificationInput,
    metadata: SessionMetadata,
  ): Promise<{ message: string }> {
    const genericMessage =
      'If an unverified account exists for this email address, a new verification link has been dispatched.';

    const normalizedEmail = input.email.toLowerCase().trim();
    const user = await AuthRepository.findUserByEmail(normalizedEmail);

    // 1. Account does not exist -> dummy key derivation delay, return generic response
    if (!user) {
      await PasswordService.dummyVerify('DummyPaddingPassword123!#');
      return { message: genericMessage };
    }

    // 2. Account already verified or deactivated -> return generic response without dispatch
    if (user.isEmailVerified || !user.isActive) {
      return { message: genericMessage };
    }

    // 3. User exists, is active, and is unverified:
    // Invalidate previous unconsumed verification tokens
    await TokenRepository.invalidateUnusedTokens(user.id, 'EMAIL_VERIFICATION');

    // Generate new 256-bit token & hash (+24h)
    const { rawToken, tokenHash } = TokenRepository.generateSecureToken();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await TokenRepository.createToken({
      userId: user.id,
      type: 'EMAIL_VERIFICATION',
      tokenHash,
      expiresAt,
    });

    // Record audit trail event
    await AuthRepository.createAuditLog({
      userId: user.id,
      userRole: user.role,
      action: 'VERIFICATION_EMAIL_RESENT',
      entityType: 'User',
      entityId: user.id,
      details: {
        email: user.email,
        dispatchedAt: new Date().toISOString(),
      },
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
    });

    // Dispatch verification email
    const authorName = user.authorProfile
      ? `${user.authorProfile.firstName} ${user.authorProfile.lastName}`.trim()
      : user.email;

    try {
      const sendResult = await emailService.sendVerificationEmail(user.email, authorName, rawToken);
      if (!sendResult.success) {
        await AuthRepository.createAuditLog({
          userId: user.id,
          userRole: user.role,
          action: 'VERIFICATION_EMAIL_DELIVERY_FAILED',
          entityType: 'User',
          entityId: user.id,
          details: {
            reason: sendResult.error || 'Email transport rejected message on resend',
            email: user.email,
          },
          ipAddress: metadata.ipAddress,
          userAgent: metadata.userAgent,
        });
      }
    } catch (err: any) {
      await AuthRepository.createAuditLog({
        userId: user.id,
        userRole: user.role,
        action: 'VERIFICATION_EMAIL_DELIVERY_FAILED',
        entityType: 'User',
        entityId: user.id,
        details: {
          reason: err.message || 'Email service exception on resend',
          email: user.email,
        },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });
    }

    return { message: genericMessage };
  }

  /**
   * Invites an academic scholar to join as an Evaluator.
   * Admin-only operation.
   * Enforces role segregation: existing Author accounts cannot be invited.
   */
  public static async inviteEvaluator(
    input: InviteEvaluatorInput,
    adminUser: { id: string; role: string },
    metadata: SessionMetadata,
  ): Promise<{ invitationId: string; email: string; expiresAt: Date }> {
    const normalizedEmail = input.email.toLowerCase().trim();

    // Check for existing account conflicts
    const existing = await AuthRepository.findUserByEmail(normalizedEmail);
    if (existing) {
      if (existing.role === UserRole.AUTHOR) {
        const error: any = new Error(
          'This email address is already registered as an Author. Evaluators must use a separate academic email address.',
        );
        error.statusCode = 409;
        error.code = 'EMAIL_ALREADY_REGISTERED_AS_AUTHOR';
        throw error;
      }
      if (existing.role === UserRole.EVALUATOR) {
        const error: any = new Error(
          'An active Evaluator account already exists for this email address.',
        );
        error.statusCode = 409;
        error.code = 'USER_ALREADY_EVALUATOR';
        throw error;
      }
      if (existing.role === UserRole.ADMIN) {
        const error: any = new Error(
          'Cannot invite an existing Administrator account as an Evaluator.',
        );
        error.statusCode = 409;
        error.code = 'CANNOT_INVITE_ADMIN';
        throw error;
      }
    }

    // Generate 256-bit cryptographically secure token & hash (+7 days)
    const { rawToken, tokenHash } = TokenRepository.generateSecureToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const invitation = await TokenRepository.createEvaluatorInvitation({
      email: normalizedEmail,
      tokenHash,
      expiresAt,
      discipline: input.discipline,
    });

    // Attempt to dispatch invitation email
    const evaluatorName = normalizedEmail.split('@')[0];
    const sendResult = await emailService.sendEvaluatorInvitationEmail(
      normalizedEmail,
      evaluatorName,
      rawToken,
      input.message,
    );

    if (!sendResult.success) {
      // Rollback: immediately expire the token and record delivery failure
      await prisma.invitationToken.update({
        where: { id: invitation.id },
        data: { expiresAt: new Date() },
      });

      await AuthRepository.createAuditLog({
        userId: adminUser.id,
        userRole: adminUser.role,
        action: 'EVALUATOR_INVITATION_DELIVERY_FAILED',
        entityType: 'InvitationToken',
        entityId: invitation.id,
        details: {
          email: normalizedEmail,
          reason: sendResult.error || 'Email transport rejected message',
        },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });

      const error: any = new Error(
        `Failed to deliver invitation email: ${sendResult.error || 'Email provider rejected message.'}`,
      );
      error.statusCode = 502;
      error.code = 'EMAIL_DELIVERY_FAILED';
      throw error;
    }

    // Successful issuance audit log
    await AuthRepository.createAuditLog({
      userId: adminUser.id,
      userRole: adminUser.role,
      action: 'EVALUATOR_INVITED',
      entityType: 'InvitationToken',
      entityId: invitation.id,
      details: {
        email: normalizedEmail,
        discipline: input.discipline,
        expiresAt: expiresAt.toISOString(),
      },
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
    });

    return {
      invitationId: invitation.id,
      email: invitation.email,
      expiresAt: invitation.expiresAt,
    };
  }

  /**
   * Consumes an invitation token and provisions an activated Evaluator account.
   */
  public static async acceptEvaluatorInvitation(
    input: AcceptEvaluatorInvitationInput,
    metadata: SessionMetadata,
  ): Promise<{ user: SanitizedUser }> {
    const presentedHash = TokenRepository.hashToken(input.token);
    const invitation = await TokenRepository.findInvitationByTokenHash(presentedHash);

    if (
      !invitation ||
      (invitation.purpose !== 'EVALUATOR_REGISTRATION' &&
        invitation.purpose !== 'EVALUATOR_INVITATION') ||
      invitation.usedAt !== null
    ) {
      const error: any = new Error(
        'The invitation token is invalid, expired, or has already been used.',
      );
      error.statusCode = 400;
      error.code = 'INVALID_OR_EXPIRED_INVITATION';
      throw error;
    }

    if (new Date() > invitation.expiresAt) {
      const error: any = new Error(
        'The invitation token is invalid, expired, or has already been used.',
      );
      error.statusCode = 400;
      error.code = 'INVALID_OR_EXPIRED_INVITATION';
      throw error;
    }

    // Verify target email is not already taken
    const existing = await AuthRepository.findUserByEmail(invitation.email);
    if (existing) {
      const error: any = new Error('An account with this email address already exists.');
      error.statusCode = 409;
      error.code = 'ACCOUNT_ALREADY_EXISTS';
      throw error;
    }

    const passwordHash = await PasswordService.hashPassword(input.password);

    try {
      const { user } = await TokenRepository.consumeEvaluatorInvitation({
        tokenId: invitation.id,
        email: invitation.email,
        passwordHash,
        profile: {
          salutation: input.salutation,
          firstName: input.firstName,
          lastName: input.lastName,
          affiliation: input.affiliation,
          department: input.department,
          country: input.country,
        },
        expertise: {
          discipline: input.discipline ?? invitation.discipline ?? 'General Science',
          specializations: input.specializations,
        },
        metadata,
      });

      return {
        user: {
          id: user.id,
          email: user.email,
          role: user.role,
          isEmailVerified: user.isEmailVerified,
          emailVerifiedAt: user.emailVerifiedAt,
          isActive: user.isActive,
          createdAt: user.createdAt,
        },
      };
    } catch (err: any) {
      if (err.statusCode) throw err;
      const error: any = new Error(
        'The invitation token is invalid, expired, or has already been used.',
      );
      error.statusCode = 400;
      error.code = 'INVALID_OR_EXPIRED_INVITATION';
      throw error;
    }
  }

  /**
   * Revokes an active unconsumed evaluator invitation. Admin-only.
   */
  public static async revokeEvaluatorInvitation(
    invitationId: string,
    adminUserId: string,
    reason?: string,
    metadata?: SessionMetadata,
  ): Promise<{ message: string }> {
    await TokenRepository.revokeInvitation(invitationId, adminUserId, reason, metadata);
    return { message: 'Evaluator invitation successfully revoked.' };
  }

  /**
   * Lists evaluator invitations with status filtering. Admin-only.
   */
  public static async listEvaluatorInvitations(query: {
    status?: string;
    page?: number;
    limit?: number;
  }): Promise<{ invitations: any[]; pagination: { page: number; limit: number; total: number } }> {
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 20));
    const skip = (page - 1) * limit;
    const now = new Date();

    const where: any = { purpose: { in: ['EVALUATOR_REGISTRATION', 'EVALUATOR_INVITATION'] } };

    if (query.status === 'pending') {
      where.usedAt = null;
      where.expiresAt = { gt: now };
    } else if (query.status === 'accepted') {
      where.usedAt = { not: null };
    } else if (query.status === 'expired') {
      where.usedAt = null;
      where.expiresAt = { lte: now };
    }

    const [total, records] = await Promise.all([
      prisma.invitationToken.count({ where }),
      prisma.invitationToken.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    const invitations = records.map((inv) => ({
      id: inv.id,
      email: inv.email,
      purpose: inv.purpose,
      discipline: inv.discipline,
      isAccepted: inv.usedAt !== null,
      isExpired: inv.usedAt === null && new Date() > inv.expiresAt,
      expiresAt: inv.expiresAt,
      createdAt: inv.createdAt,
      usedAt: inv.usedAt,
    }));

    return {
      invitations,
      pagination: {
        page,
        limit,
        total,
      },
    };
  }

  /**
   * Public password reset request.
   * Employs bounded timing mitigation and generic anti-enumeration response.
   */
  public static async forgotPassword(
    input: ForgotPasswordInput,
    metadata: SessionMetadata,
  ): Promise<{ message: string }> {
    const genericMessage =
      'If an account exists for this email address, password reset instructions have been sent.';

    const normalizedEmail = input.email.toLowerCase().trim();
    const user = await AuthRepository.findUserByEmail(normalizedEmail);

    // 1. Account does not exist -> dummy Argon2 execution + bounded random delay
    if (!user) {
      await PasswordService.dummyVerify('DummyPaddingPassword123!#');
      const jitterMs = Math.floor(Math.random() * 150) + 100;
      await new Promise((resolve) => setTimeout(resolve, jitterMs));
      return { message: genericMessage };
    }

    // 2. Account exists but is deactivated -> delay and return generic message
    if (!user.isActive) {
      const jitterMs = Math.floor(Math.random() * 150) + 100;
      await new Promise((resolve) => setTimeout(resolve, jitterMs));
      return { message: genericMessage };
    }

    // 3. User exists and is active:
    // Invalidate prior unconsumed PASSWORD_RESET tokens
    await TokenRepository.invalidateUnusedTokens(user.id, 'PASSWORD_RESET');

    // Generate 256-bit token & hash (+1 hour)
    const { rawToken, tokenHash } = TokenRepository.generateSecureToken();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    const authToken = await TokenRepository.createToken({
      userId: user.id,
      type: 'PASSWORD_RESET',
      tokenHash,
      expiresAt,
    });

    // Audit log request
    await AuthRepository.createAuditLog({
      userId: user.id,
      userRole: user.role,
      action: 'PASSWORD_RESET_REQUESTED',
      entityType: 'User',
      entityId: user.id,
      details: {
        email: user.email,
        requestedAt: new Date().toISOString(),
      },
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
    });

    // Dispatch password reset email
    const recipientName = user.authorProfile
      ? `${user.authorProfile.firstName} ${user.authorProfile.lastName}`.trim()
      : user.email.split('@')[0];

    try {
      const sendResult = await emailService.sendPasswordResetEmail(
        user.email,
        recipientName,
        rawToken,
      );

      if (!sendResult.success) {
        // Invalidate token so it cannot be used
        await prisma.authToken.update({
          where: { id: authToken.id },
          data: { expiresAt: new Date() },
        });

        await AuthRepository.createAuditLog({
          userId: user.id,
          userRole: user.role,
          action: 'PASSWORD_RESET_DELIVERY_FAILED',
          entityType: 'User',
          entityId: user.id,
          details: {
            reason: sendResult.error || 'Email transport rejected password reset email',
            email: user.email,
          },
          ipAddress: metadata.ipAddress,
          userAgent: metadata.userAgent,
        });
      }
    } catch (err: any) {
      await prisma.authToken.update({
        where: { id: authToken.id },
        data: { expiresAt: new Date() },
      });

      await AuthRepository.createAuditLog({
        userId: user.id,
        userRole: user.role,
        action: 'PASSWORD_RESET_DELIVERY_FAILED',
        entityType: 'User',
        entityId: user.id,
        details: {
          reason: err.message || 'Exception in password reset dispatch',
          email: user.email,
        },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });
    }

    return { message: genericMessage };
  }

  /**
   * Consumes single-use PASSWORD_RESET token, sets new password, and invalidates all active sessions.
   */
  public static async resetPassword(
    input: ResetPasswordInput,
    metadata: SessionMetadata,
  ): Promise<{ message: string }> {
    const presentedHash = TokenRepository.hashToken(input.token);
    const token = await TokenRepository.findTokenByHash(presentedHash);

    if (!token || token.type !== 'PASSWORD_RESET' || token.usedAt !== null) {
      const error: any = new Error(
        'The password reset link is invalid, expired, or has already been used. Please request a new link.',
      );
      error.statusCode = 400;
      error.code = 'INVALID_OR_EXPIRED_TOKEN';
      throw error;
    }

    if (new Date() > token.expiresAt) {
      const error: any = new Error(
        'The password reset link is invalid, expired, or has already been used. Please request a new link.',
      );
      error.statusCode = 400;
      error.code = 'INVALID_OR_EXPIRED_TOKEN';
      throw error;
    }

    if (!token.user.isActive) {
      const error: any = new Error('User account has been deactivated or disabled.');
      error.statusCode = 403;
      error.code = 'ACCOUNT_DISABLED';
      throw error;
    }

    const newPasswordHash = await PasswordService.hashPassword(input.password);

    try {
      await TokenRepository.consumePasswordResetToken(
        token.id,
        token.userId,
        newPasswordHash,
        metadata,
      );

      return {
        message: 'Password has been reset successfully. Please log in with your new password.',
      };
    } catch {
      const error: any = new Error(
        'The password reset link is invalid, expired, or has already been used. Please request a new link.',
      );
      error.statusCode = 400;
      error.code = 'INVALID_OR_EXPIRED_TOKEN';
      throw error;
    }
  }

  /**
   * Universal Logout across all devices.
   * Atomically invalidates all active sessions for the user and writes USER_LOGOUT_ALL audit log.
   */
  public static async logoutAll(
    userId: string,
    userRole: string,
    metadata: SessionMetadata,
  ): Promise<{ message: string }> {
    await SessionService.revokeAllSessions(userId, userRole, metadata);
    return {
      message: 'Successfully logged out of all active sessions across all devices.',
    };
  }
}
