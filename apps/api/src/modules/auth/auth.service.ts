import crypto from 'node:crypto';
import { FileStorageService } from '../papers/file-storage.service.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { errorMessage } from '../../utils/error-message.js';
import { Prisma, UserRole } from '@prisma/client';
import { AuthRepository } from './auth.repository.js';
import { PasswordService } from './password.service.js';
import { TokenService } from './token.service.js';
import { TokenRepository } from './token.repository.js';
import { SessionMetadata, SessionService } from './session.service.js';
import {
  RegisterInput,
  LoginInput,
  AdminLoginInput,
  VerifyEmailInput,
  ResendVerificationInput,
  InviteEvaluatorInput,
  AcceptEvaluatorInvitationInput,
  ForgotPasswordInput,
  ResetPasswordInput,
  ChangePasswordInput,
  ChangeEmailInput,
  ConfirmEmailChangeInput,
} from './auth.validation.js';
import { emailService } from '../../services/email/email.service.js';
import { notificationEmails } from '../../services/email/notification-emails.js';
import { env } from '../../config/env.js';
import { prisma } from '../../db/client.js';
import { TwoFactorService, type SignInStage } from './two-factor/two-factor.service.js';
import { hasRecentStepUp } from '../../middlewares/require-recent-step-up.js';

export interface EvaluatorInvitationSummary {
  id: string;
  email: string;
  purpose: string;
  discipline: string | null;
  isAccepted: boolean;
  isExpired: boolean;
  expiresAt: Date;
  createdAt: Date;
  usedAt: Date | null;
}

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
      // Anti-enumeration (security review, area B): never reveal that the address is already
      // registered. Respond with the exact shape a fresh registration would return, notify the
      // REAL owner (never the prober) by e-mail, and create nothing.
      try {
        await notificationEmails.registrationAttemptedExistingAccount(
          existing.email,
          existing.authorProfile?.firstName ?? 'there',
        );
      } catch {
        // Best-effort notice; never let a delivery failure reveal anything to the caller.
      }
      const jitterMs = Math.floor(Math.random() * 150) + 100;
      await new Promise((resolve) => setTimeout(resolve, jitterMs));
      return {
        id: crypto.randomUUID(),
        email: input.email,
        role: UserRole.AUTHOR,
        isEmailVerified: false,
        emailVerifiedAt: null,
        isActive: true,
        createdAt: new Date(),
        profile: {
          id: crypto.randomUUID(),
          salutation: input.salutation ?? null,
          firstName: input.firstName,
          lastName: input.lastName,
          affiliation: input.affiliation,
          department: input.department ?? null,
          country: input.country,
          orcid: input.orcid ?? null,
        },
      };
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
    } catch (dispatchErr: unknown) {
      await AuthRepository.createAuditLog({
        userId: user.id,
        userRole: user.role,
        action: 'VERIFICATION_EMAIL_DELIVERY_FAILED',
        entityType: 'User',
        entityId: user.id,
        details: {
          reason: errorMessage(dispatchErr, 'Email service exception'),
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
  /** Author / evaluator sign-in: the account must hold exactly the role of the portal it signs in to. */
  public static async login(
    input: LoginInput,
    metadata: SessionMetadata,
  ): Promise<{ accessToken: string; refreshToken: string; user: SanitizedUser }> {
    const outcome = await this.signInToPortal(input.email, input.password, input.portal, metadata);
    if (outcome.kind !== 'session') {
      // Only the administrator portal can end in a challenge; refuse rather than hand a session to anyone else.
      throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    }
    return outcome;
  }

  /** Administrator sign-in: separate endpoint, every attempt (success or failure) is audited. */
  public static async adminLogin(
    input: AdminLoginInput,
    metadata: SessionMetadata,
  ): Promise<{ status: SignInStage; challengeToken: string }> {
    const outcome = await this.signInToPortal(
      input.email,
      input.password,
      UserRole.ADMIN,
      metadata,
    );
    if (outcome.kind !== 'challenge') {
      throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    }
    return { status: outcome.status, challengeToken: outcome.challengeToken };
  }

  /** Second step with an authenticator code or a recovery code. Issues the session only now. */
  public static async adminVerifyTwoFactor(
    challengeToken: string,
    input: { code?: string; recoveryCode?: string },
    metadata: SessionMetadata,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    user: SanitizedUser;
    recoveryCodesRemaining: number;
  }> {
    const verified = await TwoFactorService.verifySignIn(challengeToken, input, metadata);
    const session = await this.sessionForAdmin(verified.userId, metadata, verified.method);
    return { ...session, recoveryCodesRemaining: verified.recoveryCodesRemaining };
  }

  public static async adminStartEnrolment(
    challengeToken: string,
    enrolmentCode: string,
    metadata: SessionMetadata,
  ) {
    return TwoFactorService.startEnrolment(challengeToken, enrolmentCode, metadata);
  }

  /** Confirms the authenticator with its first code; issues the session and the one-time recovery codes. */
  public static async adminConfirmEnrolment(
    challengeToken: string,
    code: string,
    metadata: SessionMetadata,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    user: SanitizedUser;
    recoveryCodes: string[];
  }> {
    const confirmed = await TwoFactorService.confirmEnrolment(challengeToken, code, metadata);
    const session = await this.sessionForAdmin(confirmed.userId, metadata, 'ENROLMENT');
    return { ...session, recoveryCodes: confirmed.recoveryCodes };
  }

  private static async sessionForAdmin(
    userId: string,
    metadata: SessionMetadata,
    secondFactor: 'TOTP' | 'RECOVERY_CODE' | 'ENROLMENT',
  ): Promise<{ accessToken: string; refreshToken: string; user: SanitizedUser }> {
    const user = await AuthRepository.findUserById(userId);
    if (!user || user.role !== UserRole.ADMIN || !user.isActive) {
      throw new AppError('User account has been deactivated or disabled.', 403, 'ACCOUNT_DISABLED');
    }
    return this.issueSession(user, UserRole.ADMIN, metadata, { secondFactor });
  }

  /**
   * Shared sign-in. Every way of failing — unknown e-mail, wrong password, or a VALID account of the wrong role —
   * produces the identical 401 so a caller cannot learn which accounts exist or what role they hold. The password is
   * always verified before the role is considered, so response time does not reveal the difference either.
   */
  private static async signInToPortal(
    email: string,
    password: string,
    portal: UserRole,
    metadata: SessionMetadata,
  ): Promise<
    | { kind: 'session'; accessToken: string; refreshToken: string; user: SanitizedUser }
    | { kind: 'challenge'; status: SignInStage; challengeToken: string }
  > {
    const isAdminPortal = portal === UserRole.ADMIN;
    const reject = (): AppError =>
      new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    const auditFailure = async (
      reason: 'UNKNOWN_ACCOUNT' | 'BAD_PASSWORD' | 'PORTAL_MISMATCH',
      account?: { id: string; role: UserRole },
    ): Promise<void> => {
      // Administrator attempts are always recorded. For the other portals only a PORTAL_MISMATCH is recorded
      // (valid credentials used on the wrong portal is a security signal); routine typos are not, so unauthenticated
      // traffic cannot flood the audit trail.
      if (!isAdminPortal && reason !== 'PORTAL_MISMATCH') return;
      await AuthRepository.createAuditLog({
        userId: account?.id,
        userRole: account?.role ?? 'ANONYMOUS',
        action: isAdminPortal ? 'ADMIN_LOGIN_FAILED' : 'LOGIN_PORTAL_MISMATCH',
        entityType: 'User',
        entityId: account?.id ?? 'unknown',
        details: { portal, reason, ...(isAdminPortal ? { emailAttempted: email } : {}) },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });
    };

    const user = await AuthRepository.findUserByEmail(email);

    if (!user) {
      // Execute dummy verification with equal Argon2id parameters
      await PasswordService.dummyVerify(password);
      await auditFailure('UNKNOWN_ACCOUNT');
      throw reject();
    }

    const isMatch = await PasswordService.verifyPassword(user.passwordHash, password);
    if (!isMatch) {
      await auditFailure('BAD_PASSWORD', user);
      throw reject();
    }

    if (user.role !== portal) {
      await auditFailure('PORTAL_MISMATCH', user);
      throw reject();
    }

    // Only a caller who proved the right credentials AND the right portal learns the account state.
    if (!user.isActive) {
      throw new AppError('User account has been deactivated or disabled.', 403, 'ACCOUNT_DISABLED');
    }

    // An administrator's password only earns a second step; the session comes after it (see adminVerifyTwoFactor).
    if (isAdminPortal) {
      return { kind: 'challenge', ...(await TwoFactorService.beginSignIn(user.id)) };
    }
    return { kind: 'session', ...(await this.issueSession(user, portal, metadata)) };
  }

  /** Provisions a session family and its refresh token, signs the access token and records the sign-in. */
  private static async issueSession(
    user: NonNullable<Awaited<ReturnType<typeof AuthRepository.findUserByEmail>>>,
    portal: UserRole,
    metadata: SessionMetadata,
    extra: Record<string, string> = {},
  ): Promise<{ accessToken: string; refreshToken: string; user: SanitizedUser }> {
    const isAdminPortal = portal === UserRole.ADMIN;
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
      action: isAdminPortal ? 'ADMIN_LOGIN_SUCCEEDED' : 'USER_LOGIN',
      entityType: 'User',
      entityId: user.id,
      details: {
        email: user.email,
        sessionId: session.id,
        portal,
        ...extra,
      },
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
    });

    return {
      accessToken,
      refreshToken,
      user: toSanitizedUser(user),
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
      throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
    }

    if (!user.isActive) {
      throw new AppError('User account has been deactivated or disabled.', 403, 'ACCOUNT_DISABLED');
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
      throw new AppError(
        'The verification token is invalid, expired, or has already been used. Please request a new verification link.',
        400,
        'INVALID_OR_EXPIRED_TOKEN',
      );
    }

    if (new Date() > token.expiresAt) {
      throw new AppError(
        'The verification token is invalid, expired, or has already been used. Please request a new verification link.',
        400,
        'INVALID_OR_EXPIRED_TOKEN',
      );
    }

    if (!token.user.isActive) {
      throw new AppError('User account has been deactivated or disabled.', 403, 'ACCOUNT_DISABLED');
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
      throw new AppError(
        'The verification token is invalid, expired, or has already been used. Please request a new verification link.',
        400,
        'INVALID_OR_EXPIRED_TOKEN',
      );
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
    } catch (err: unknown) {
      await AuthRepository.createAuditLog({
        userId: user.id,
        userRole: user.role,
        action: 'VERIFICATION_EMAIL_DELIVERY_FAILED',
        entityType: 'User',
        entityId: user.id,
        details: {
          reason: errorMessage(err, 'Email service exception on resend'),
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
    options: { recipientName?: string } = {},
  ): Promise<{ invitationId: string; email: string; expiresAt: Date }> {
    const normalizedEmail = input.email.toLowerCase().trim();

    // Check for existing account conflicts
    const existing = await AuthRepository.findUserByEmail(normalizedEmail);
    if (existing) {
      if (existing.role === UserRole.AUTHOR) {
        throw new AppError(
          'This email address is already registered as an Author. Reviewers must use a separate academic email address.',
          409,
          'EMAIL_ALREADY_REGISTERED_AS_AUTHOR',
        );
      }
      if (existing.role === UserRole.EVALUATOR) {
        throw new AppError(
          'An active Reviewer account already exists for this email address.',
          409,
          'USER_ALREADY_EVALUATOR',
        );
      }
      if (existing.role === UserRole.ADMIN) {
        throw new AppError(
          'Cannot invite an existing Administrator account as a Reviewer.',
          409,
          'CANNOT_INVITE_ADMIN',
        );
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
    const evaluatorName = options.recipientName ?? normalizedEmail.split('@')[0];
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

      throw new AppError(
        `Failed to deliver invitation email: ${sendResult.error || 'Email provider rejected message.'}`,
        502,
        'EMAIL_DELIVERY_FAILED',
      );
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
    photo: Buffer,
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
      throw new AppError(
        'The invitation token is invalid, expired, or has already been used.',
        400,
        'INVALID_OR_EXPIRED_INVITATION',
      );
    }

    if (new Date() > invitation.expiresAt) {
      throw new AppError(
        'The invitation token is invalid, expired, or has already been used.',
        400,
        'INVALID_OR_EXPIRED_INVITATION',
      );
    }

    // Verify target email is not already taken
    const existing = await AuthRepository.findUserByEmail(invitation.email);
    if (existing) {
      throw new AppError(
        'An account with this email address already exists.',
        409,
        'ACCOUNT_ALREADY_EXISTS',
      );
    }

    const passwordHash = await PasswordService.hashPassword(input.password);
    // Rejects a bad image before the single-use token is spent, so the reviewer can try again.
    const photoFileKey = await FileStorageService.saveReviewerPhoto(photo);

    try {
      const { user } = await TokenRepository.consumeEvaluatorInvitation({
        tokenId: invitation.id,
        photoFileKey,
        email: invitation.email,
        passwordHash,
        profile: {
          salutation: input.salutation,
          firstName: input.firstName,
          lastName: input.lastName,
          affiliation: input.affiliation,
          department: input.department,
          country: input.country,
          orcid: input.orcid ?? undefined,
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
    } catch (err: unknown) {
      await FileStorageService.cleanupFiles(photoFileKey);
      if (err instanceof AppError) throw err;
      throw new AppError(
        'The invitation token is invalid, expired, or has already been used.',
        400,
        'INVALID_OR_EXPIRED_INVITATION',
      );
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
    return { message: 'Reviewer invitation successfully revoked.' };
  }

  /**
   * Lists evaluator invitations with status filtering. Admin-only.
   */
  public static async listEvaluatorInvitations(query: {
    status?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    invitations: EvaluatorInvitationSummary[];
    pagination: { page: number; limit: number; total: number };
  }> {
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 20));
    const skip = (page - 1) * limit;
    const now = new Date();

    const where: Prisma.InvitationTokenWhereInput = {
      purpose: { in: ['EVALUATOR_REGISTRATION', 'EVALUATOR_INVITATION'] },
    };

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
    } catch (err: unknown) {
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
          reason: errorMessage(err, 'Exception in password reset dispatch'),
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
      throw new AppError(
        'The password reset link is invalid, expired, or has already been used. Please request a new link.',
        400,
        'INVALID_OR_EXPIRED_TOKEN',
      );
    }

    if (new Date() > token.expiresAt) {
      throw new AppError(
        'The password reset link is invalid, expired, or has already been used. Please request a new link.',
        400,
        'INVALID_OR_EXPIRED_TOKEN',
      );
    }

    if (!token.user.isActive) {
      throw new AppError('User account has been deactivated or disabled.', 403, 'ACCOUNT_DISABLED');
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
      throw new AppError(
        'The password reset link is invalid, expired, or has already been used. Please request a new link.',
        400,
        'INVALID_OR_EXPIRED_TOKEN',
      );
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

  /**
   * Checks whether `userId` has 2FA enrolled, and if so, that `sessionId` has a fresh step-up — mirrors
   * `requireRecentStepUp` but as a conditional, callable check (only admins can ever have 2FA, so the
   * shared change-password/change-email routes cannot mount that middleware unconditionally).
   */
  private static async assertStepUpIfEnrolled(userId: string, sessionId: string): Promise<void> {
    const twoFactor = await prisma.adminTwoFactor.findUnique({ where: { userId } });
    if (!twoFactor) return;
    if (!(await hasRecentStepUp(sessionId))) {
      throw new AppError(
        'Please confirm your authenticator code to continue.',
        403,
        'STEP_UP_REQUIRED',
      );
    }
  }

  /**
   * Change password for an already signed-in user (polish batch 1, item 2). Requires the current
   * password, enforces the same policy as registration, rejects reuse of the current password, revokes
   * every OTHER session (this one stays signed in), audits, and e-mails the account address.
   */
  public static async changePassword(
    userId: string,
    sessionId: string,
    userRole: string,
    input: ChangePasswordInput,
    metadata: SessionMetadata,
  ): Promise<{ message: string }> {
    await AuthService.assertStepUpIfEnrolled(userId, sessionId);

    const user = await AuthRepository.findUserById(userId);
    if (!user) {
      throw new AppError('Current password is incorrect.', 401, 'INVALID_CURRENT_PASSWORD');
    }

    const currentOk = await PasswordService.verifyPassword(
      user.passwordHash,
      input.currentPassword,
    );
    if (!currentOk) {
      throw new AppError('Current password is incorrect.', 401, 'INVALID_CURRENT_PASSWORD');
    }

    const isReuse = await PasswordService.verifyPassword(user.passwordHash, input.newPassword);
    if (isReuse) {
      throw new AppError(
        'The new password must be different from your current password.',
        400,
        'PASSWORD_REUSE_NOT_ALLOWED',
      );
    }

    const newPasswordHash = await PasswordService.hashPassword(input.newPassword);
    const changedAt = new Date();

    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash: newPasswordHash } });
      const revokedCount = await AuthRepository.revokeAllUserSessions(userId, tx, sessionId);
      await tx.auditLog.create({
        data: {
          userId,
          userRole,
          action: 'PASSWORD_CHANGED',
          entityType: 'User',
          entityId: userId,
          details: { changedAt: changedAt.toISOString(), otherSessionsRevoked: revokedCount },
          ipAddress: metadata.ipAddress || null,
          userAgent: metadata.userAgent || null,
        },
      });
    });

    const recipientName = user.authorProfile
      ? `${user.authorProfile.firstName} ${user.authorProfile.lastName}`.trim()
      : user.email.split('@')[0];
    await notificationEmails.passwordChanged(user.email, recipientName).catch((err: unknown) => {
      console.error('Failed to send password-changed notice:', errorMessage(err, String(err)));
    });

    return {
      message: 'Your password has been changed. You have been signed out of all other sessions.',
    };
  }

  /**
   * Requests a change of the signed-in user's own e-mail address (polish batch 1, item 2). Always
   * returns the same generic message, whether or not `newEmail` is already taken — the only observable
   * difference is server-side (a token is created and a verification link sent only when it is free).
   */
  public static async requestEmailChange(
    userId: string,
    sessionId: string,
    userRole: string,
    input: ChangeEmailInput,
    metadata: SessionMetadata,
  ): Promise<{ message: string }> {
    await AuthService.assertStepUpIfEnrolled(userId, sessionId);

    const genericMessage = 'If this address can be used, a verification link has been sent to it.';

    const user = await AuthRepository.findUserById(userId);
    if (!user) {
      throw new AppError('Current password is incorrect.', 401, 'INVALID_CURRENT_PASSWORD');
    }

    const currentOk = await PasswordService.verifyPassword(
      user.passwordHash,
      input.currentPassword,
    );
    if (!currentOk) {
      throw new AppError('Current password is incorrect.', 401, 'INVALID_CURRENT_PASSWORD');
    }

    const newEmail = input.newEmail.toLowerCase().trim();
    if (newEmail === user.email) {
      return { message: genericMessage };
    }

    const recipientName = user.authorProfile
      ? `${user.authorProfile.firstName} ${user.authorProfile.lastName}`.trim()
      : user.email.split('@')[0];

    // Tell the account's OWN current address a change was requested, regardless of outcome below.
    await AuthRepository.createAuditLog({
      userId,
      userRole,
      action: 'EMAIL_CHANGE_REQUESTED',
      entityType: 'User',
      entityId: userId,
      details: { requestedNewEmail: newEmail, requestedAt: new Date().toISOString() },
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
    });
    await notificationEmails
      .emailChangeRequestedOldAddress(user.email, recipientName, newEmail)
      .catch((err: unknown) => {
        console.error(
          'Failed to send email-change-requested notice:',
          errorMessage(err, String(err)),
        );
      });

    const existing = await AuthRepository.findUserByEmail(newEmail);
    if (existing && existing.id !== userId) {
      // Anti-enumeration: identical response and timing jitter as forgotPassword's nonexistent-account path.
      const jitterMs = Math.floor(Math.random() * 150) + 100;
      await new Promise((resolve) => setTimeout(resolve, jitterMs));
      return { message: genericMessage };
    }

    const { rawToken, tokenHash } = TokenRepository.generateSecureToken();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await TokenRepository.createEmailChangeToken({ userId, tokenHash, newEmail, expiresAt });

    const verifyUrl = `${env.FRONTEND_URL}/confirm-email-change?token=${encodeURIComponent(rawToken)}`;
    await notificationEmails
      .emailChangeVerifyNewAddress(newEmail, recipientName, verifyUrl)
      .catch((err: unknown) => {
        console.error(
          'Failed to send email-change verification link:',
          errorMessage(err, String(err)),
        );
      });

    return { message: genericMessage };
  }

  /**
   * Completes an e-mail change: the single-use link sent to the NEW address. Public (token-based), like
   * verify-email/reset-password. Revokes every session (there is no "current" session to preserve here —
   * the link may be opened on any device), audits, and notifies the OLD address of the completed change.
   */
  public static async confirmEmailChange(
    input: ConfirmEmailChangeInput,
    metadata: SessionMetadata,
  ): Promise<{ message: string }> {
    const genericError = () =>
      new AppError(
        'This email change link is invalid, expired, or has already been used. Please request a new one.',
        400,
        'INVALID_OR_EXPIRED_TOKEN',
      );

    const presentedHash = TokenRepository.hashToken(input.token);
    const token = await TokenRepository.findTokenByHash(presentedHash);
    if (!token || token.type !== 'EMAIL_CHANGE' || token.usedAt !== null) {
      throw genericError();
    }
    if (new Date() > token.expiresAt) {
      throw genericError();
    }
    if (!token.newEmail) {
      throw genericError();
    }
    if (!token.user.isActive) {
      throw new AppError('User account has been deactivated or disabled.', 403, 'ACCOUNT_DISABLED');
    }

    let result;
    try {
      result = await TokenRepository.consumeEmailChangeToken(
        token.id,
        token.userId,
        token.newEmail,
        metadata,
      );
    } catch (err: unknown) {
      if (errorMessage(err, '') === 'EMAIL_ALREADY_IN_USE') {
        throw new AppError(
          'This email address can no longer be used. Please request the change again.',
          409,
          'EMAIL_ALREADY_IN_USE',
        );
      }
      throw genericError();
    }

    const recipientName = token.user.email.split('@')[0];
    await notificationEmails
      .emailChangeCompletedOldAddress(result.oldEmail, recipientName, result.user.email)
      .catch((err: unknown) => {
        console.error(
          'Failed to send email-change-completed notice:',
          errorMessage(err, String(err)),
        );
      });

    return {
      message: 'Your email address has been changed. Please log in again with your new address.',
    };
  }
}
