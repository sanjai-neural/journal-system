import { AppError } from '../../middlewares/error.middleware.js';
import crypto from 'node:crypto';
import { AuthToken, AuthTokenType, InvitationToken, Prisma, User, UserRole } from '@prisma/client';
import { prisma } from '../../db/client.js';

export class TokenRepository {
  /**
   * Generates a 256-bit cryptographically secure token (64 hex characters)
   * and its SHA-256 hash.
   */
  public static generateSecureToken(): { rawToken: string; tokenHash: string } {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    return { rawToken, tokenHash };
  }

  /**
   * Hashes a raw token string using SHA-256.
   */
  public static hashToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }

  /**
   * Invalidates all existing, unconsumed tokens of a given type for a user
   * by expiring them immediately.
   */
  public static async invalidateUnusedTokens(
    userId: string,
    type: AuthTokenType,
    tx: Prisma.TransactionClient = prisma,
  ): Promise<number> {
    const result = await tx.authToken.updateMany({
      where: {
        userId,
        type,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: {
        expiresAt: new Date(),
      },
    });
    return result.count;
  }

  /**
   * Creates an AuthToken record.
   */
  public static async createToken(
    data: {
      userId: string;
      type: AuthTokenType;
      tokenHash: string;
      expiresAt: Date;
    },
    tx: Prisma.TransactionClient = prisma,
  ): Promise<AuthToken> {
    return tx.authToken.create({
      data: {
        userId: data.userId,
        type: data.type,
        tokenHash: data.tokenHash,
        expiresAt: data.expiresAt,
        usedAt: null,
      },
    });
  }

  /**
   * Finds a token by its SHA-256 hash, including the associated user.
   */
  public static async findTokenByHash(
    tokenHash: string,
  ): Promise<(AuthToken & { user: User }) | null> {
    return prisma.authToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
  }

  /**
   * Atomically consumes a verification token in a strict database transaction.
   * Enforces:
   * 1. Token must be unconsumed (usedAt IS NULL).
   * 2. Token must be unexpired (expiresAt > now()).
   * 3. Exactly one row must be updated in AuthToken.
   * 4. User.isEmailVerified is set to true and User.emailVerifiedAt is set to now().
   * 5. EMAIL_VERIFIED audit log is recorded.
   */
  public static async consumeVerificationToken(
    tokenId: string,
    userId: string,
    metadata: { ipAddress?: string; userAgent?: string },
  ): Promise<User> {
    const consumptionTimestamp = new Date();

    return prisma.$transaction(async (tx) => {
      // 1. Conditional atomic update on AuthToken
      const updateCount = await tx.$executeRawUnsafe(
        `UPDATE "AuthToken"
         SET "usedAt" = $1
         WHERE id = $2 AND "usedAt" IS NULL AND "expiresAt" > $1`,
        consumptionTimestamp,
        tokenId,
      );

      if (updateCount !== 1) {
        throw new Error('TOKEN_CONSUMPTION_FAILED');
      }

      // 2. Update User email verification fields
      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          isEmailVerified: true,
          emailVerifiedAt: consumptionTimestamp,
        },
      });

      // 3. Append immutable audit trail entry
      await tx.auditLog.create({
        data: {
          userId: updatedUser.id,
          userRole: updatedUser.role,
          action: 'EMAIL_VERIFIED',
          entityType: 'User',
          entityId: updatedUser.id,
          details: {
            email: updatedUser.email,
            verifiedAt: consumptionTimestamp.toISOString(),
          },
          ipAddress: metadata.ipAddress || null,
          userAgent: metadata.userAgent || null,
        },
      });

      return updatedUser;
    });
  }

  /**
   * Atomically consumes a password reset token in a strict database transaction.
   * Enforces:
   * 1. Mutex: Exclusive PostgreSQL row lock on parent User record.
   * 2. Token must be unconsumed (usedAt IS NULL).
   * 3. Token must be unexpired (expiresAt > now()).
   * 4. Updates User passwordHash without modifying isEmailVerified.
   * 5. Atomically revokes all active UserSession records for this user.
   * 6. Appends immutable PASSWORD_RESET_SUCCESS audit log.
   */
  public static async consumePasswordResetToken(
    tokenId: string,
    userId: string,
    newPasswordHash: string,
    metadata: { ipAddress?: string; userAgent?: string },
  ): Promise<User> {
    const consumptionTimestamp = new Date();

    return prisma.$transaction(async (tx) => {
      // 1. User-Level Row Lock Mutex: serialize against concurrent logins and session operations
      await tx.$executeRawUnsafe(`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`, userId);

      // 2. Conditional atomic update on AuthToken
      const updateCount = await tx.$executeRawUnsafe(
        `UPDATE "AuthToken"
         SET "usedAt" = $1
         WHERE id = $2 AND "usedAt" IS NULL AND "expiresAt" > $1`,
        consumptionTimestamp,
        tokenId,
      );

      if (updateCount !== 1) {
        throw new Error('TOKEN_CONSUMPTION_FAILED');
      }

      // 3. Update User password hash (strictly preserve isEmailVerified without alteration)
      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash: newPasswordHash,
        },
      });

      // 4. Atomically invalidate all active sessions for this user
      await tx.userSession.updateMany({
        where: {
          userId,
          isRevoked: false,
        },
        data: {
          isRevoked: true,
        },
      });

      // 5. Append immutable audit trail entry
      await tx.auditLog.create({
        data: {
          userId: updatedUser.id,
          userRole: updatedUser.role,
          action: 'PASSWORD_RESET_SUCCESS',
          entityType: 'User',
          entityId: updatedUser.id,
          details: {
            email: updatedUser.email,
            resetAt: consumptionTimestamp.toISOString(),
          },
          ipAddress: metadata.ipAddress || null,
          userAgent: metadata.userAgent || null,
        },
      });

      return updatedUser;
    });
  }

  /**
   * Creates a pending EMAIL_CHANGE token, invalidating any prior unconsumed one for this user
   * (polish batch 1, item 2 — change-email for a signed-in user).
   */
  public static async createEmailChangeToken(
    data: { userId: string; tokenHash: string; newEmail: string; expiresAt: Date },
    tx: Prisma.TransactionClient = prisma,
  ): Promise<AuthToken> {
    await TokenRepository.invalidateUnusedTokens(data.userId, 'EMAIL_CHANGE', tx);
    return tx.authToken.create({
      data: {
        userId: data.userId,
        type: 'EMAIL_CHANGE',
        tokenHash: data.tokenHash,
        newEmail: data.newEmail,
        expiresAt: data.expiresAt,
        usedAt: null,
      },
    });
  }

  /**
   * Atomically consumes an EMAIL_CHANGE token: re-checks the requested address is still free (another
   * user could have registered it in the meantime), updates User.email, keeps it verified (the link
   * itself IS the new address's verification), revokes every session so every device must sign in again,
   * and appends the audit entry. Throws 'TOKEN_CONSUMPTION_FAILED' or 'EMAIL_ALREADY_IN_USE'.
   */
  public static async consumeEmailChangeToken(
    tokenId: string,
    userId: string,
    newEmail: string,
    metadata: { ipAddress?: string; userAgent?: string },
  ): Promise<{ user: User; oldEmail: string }> {
    const consumptionTimestamp = new Date();

    return prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`, userId);

      const existing = await tx.user.findUnique({ where: { email: newEmail } });
      if (existing && existing.id !== userId) {
        throw new Error('EMAIL_ALREADY_IN_USE');
      }

      const updateCount = await tx.$executeRawUnsafe(
        `UPDATE "AuthToken"
         SET "usedAt" = $1
         WHERE id = $2 AND "usedAt" IS NULL AND "expiresAt" > $1`,
        consumptionTimestamp,
        tokenId,
      );
      if (updateCount !== 1) {
        throw new Error('TOKEN_CONSUMPTION_FAILED');
      }

      const before = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const oldEmail = before.email;

      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: { email: newEmail, isEmailVerified: true, emailVerifiedAt: consumptionTimestamp },
      });

      await tx.userSession.updateMany({
        where: { userId, isRevoked: false },
        data: { isRevoked: true },
      });

      await tx.auditLog.create({
        data: {
          userId: updatedUser.id,
          userRole: updatedUser.role,
          action: 'EMAIL_CHANGED',
          entityType: 'User',
          entityId: updatedUser.id,
          details: { oldEmail, newEmail, changedAt: consumptionTimestamp.toISOString() },
          ipAddress: metadata.ipAddress || null,
          userAgent: metadata.userAgent || null,
        },
      });

      return { user: updatedUser, oldEmail };
    });
  }

  /**
   * Transactionally creates an evaluator invitation token record.
   * Invalidates any prior active invitation tokens for the target email.
   */
  public static async createEvaluatorInvitation(
    data: {
      email: string;
      tokenHash: string;
      expiresAt: Date;
      discipline?: string | null;
    },
    tx: Prisma.TransactionClient = prisma,
  ): Promise<InvitationToken> {
    const normalizedEmail = data.email.toLowerCase().trim();

    // Expire previous unconsumed invitations for this email
    await tx.invitationToken.updateMany({
      where: {
        email: normalizedEmail,
        purpose: 'EVALUATOR_REGISTRATION',
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: {
        expiresAt: new Date(),
      },
    });

    return tx.invitationToken.create({
      data: {
        email: normalizedEmail,
        tokenHash: data.tokenHash,
        purpose: 'EVALUATOR_REGISTRATION',
        discipline: data.discipline ?? null,
        expiresAt: data.expiresAt,
        usedAt: null,
      },
    });
  }

  /**
   * Finds an invitation token by its unique SHA-256 hash.
   */
  public static async findInvitationByTokenHash(
    tokenHash: string,
  ): Promise<InvitationToken | null> {
    return prisma.invitationToken.findUnique({
      where: { tokenHash },
    });
  }

  /**
   * Finds an invitation token by primary key ID.
   */
  public static async findInvitationById(id: string): Promise<InvitationToken | null> {
    return prisma.invitationToken.findUnique({
      where: { id },
    });
  }

  /**
   * Revokes an invitation immediately (used on administrative revocation or SMTP dispatch failure rollback).
   */
  public static async revokeInvitation(
    invitationId: string,
    adminUserId: string,
    reason?: string,
    metadata?: { ipAddress?: string; userAgent?: string },
  ): Promise<InvitationToken> {
    return prisma.$transaction(async (tx) => {
      const invitation = await tx.invitationToken.findUnique({
        where: { id: invitationId },
      });

      if (!invitation) {
        throw new AppError('Invitation not found.', 404, 'NOT_FOUND');
      }

      if (invitation.usedAt !== null) {
        throw new AppError(
          'Invitation has already been accepted and cannot be revoked.',
          400,
          'INVITATION_ALREADY_USED',
        );
      }

      const updated = await tx.invitationToken.update({
        where: { id: invitationId },
        data: { expiresAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          userId: adminUserId,
          userRole: 'ADMIN',
          action: 'EVALUATOR_INVITATION_REVOKED',
          entityType: 'InvitationToken',
          entityId: invitationId,
          details: {
            email: invitation.email,
            reason: reason || 'Revoked by administrator',
            revokedAt: new Date().toISOString(),
          },
          ipAddress: metadata?.ipAddress || null,
          userAgent: metadata?.userAgent || null,
        },
      });

      return updated;
    });
  }

  /**
   * Atomically consumes an evaluator invitation and creates the EVALUATOR user and profile.
   */
  public static async consumeEvaluatorInvitation(params: {
    tokenId: string;
    email: string;
    passwordHash: string;
    profile: {
      salutation?: string;
      firstName: string;
      lastName: string;
      affiliation: string;
      department?: string;
      country: string;
      orcid?: string;
    };
    photoFileKey: string;
    expertise?: {
      discipline?: string;
      specializations?: string[];
    };
    metadata: { ipAddress?: string; userAgent?: string };
  }): Promise<{ user: User }> {
    const consumptionTimestamp = new Date();
    const normalizedEmail = params.email.toLowerCase().trim();

    return prisma.$transaction(async (tx) => {
      // 1. Conditional atomic update on InvitationToken to guarantee single-use consumption
      const updateCount = await tx.$executeRawUnsafe(
        `UPDATE "InvitationToken"
         SET "usedAt" = $1
         WHERE id = $2 AND "usedAt" IS NULL AND "expiresAt" > $1`,
        consumptionTimestamp,
        params.tokenId,
      );

      if (updateCount !== 1) {
        throw new Error('INVITATION_CONSUMPTION_FAILED');
      }

      // 2. Prevent account collisions
      const existingUser = await tx.user.findUnique({
        where: { email: normalizedEmail },
      });

      if (existingUser) {
        throw new AppError(
          'An account with this email address already exists.',
          409,
          'ACCOUNT_ALREADY_EXISTS',
        );
      }

      // 3. Create EVALUATOR User record
      const user = await tx.user.create({
        data: {
          email: normalizedEmail,
          passwordHash: params.passwordHash,
          role: UserRole.EVALUATOR,
          isEmailVerified: true,
          emailVerifiedAt: consumptionTimestamp,
          isActive: true,
        },
      });

      // 4. Create AuthorProfile for personal identity
      await tx.authorProfile.create({
        data: {
          userId: user.id,
          salutation: params.profile.salutation || null,
          firstName: params.profile.firstName.trim(),
          lastName: params.profile.lastName.trim(),
          affiliation: params.profile.affiliation.trim(),
          department: params.profile.department ? params.profile.department.trim() : null,
          country: params.profile.country.trim(),
          orcid: params.profile.orcid ?? null,
        },
      });

      // 5. Create EvaluatorExpertise
      await tx.evaluatorExpertise.create({
        data: {
          userId: user.id,
          discipline: params.expertise?.discipline || 'General Science',
          specializations: params.expertise?.specializations || [],
          maxActiveReviews: 3,
          isAvailable: true,
          photoFileKey: params.photoFileKey,
        },
      });

      // 6. Record audit log
      await tx.auditLog.create({
        data: {
          userId: user.id,
          userRole: UserRole.EVALUATOR,
          action: 'EVALUATOR_REGISTERED',
          entityType: 'User',
          entityId: user.id,
          details: {
            email: user.email,
            affiliation: params.profile.affiliation,
            discipline: params.expertise?.discipline || 'General Science',
            acceptedAt: consumptionTimestamp.toISOString(),
          },
          ipAddress: params.metadata.ipAddress || null,
          userAgent: params.metadata.userAgent || null,
        },
      });

      return { user };
    });
  }
}
