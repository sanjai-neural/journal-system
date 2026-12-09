import {
  AuthorProfile,
  EvaluatorExpertise,
  Prisma,
  User,
  UserRole,
  UserSession,
} from '@prisma/client';
import { prisma } from '../../db/client.js';

export interface CreateAuthorParams {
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
  verificationToken?: {
    tokenHash: string;
    expiresAt: Date;
  };
}

export interface CreateSessionParams {
  id?: string;
  userId: string;
  refreshTokenHash: string;
  familyId: string;
  ipAddress?: string;
  userAgent?: string;
  expiresAt: Date;
}

export class AuthRepository {
  /**
   * Finds a user by email (case-insensitive lookup with normalized email).
   */
  public static async findUserByEmail(
    email: string,
  ): Promise<(User & { authorProfile: AuthorProfile | null }) | null> {
    return prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
      include: { authorProfile: true },
    });
  }

  /**
   * Finds a user by ID with associated profiles.
   */
  public static async findUserById(id: string): Promise<
    | (User & {
        authorProfile: AuthorProfile | null;
        evaluatorExpertise: EvaluatorExpertise | null;
      })
    | null
  > {
    return prisma.user.findUnique({
      where: { id },
      include: {
        authorProfile: true,
        evaluatorExpertise: true,
      },
    });
  }

  /**
   * Transactionally creates an AUTHOR account and corresponding AuthorProfile.
   */
  public static async createAuthorWithProfile(
    params: CreateAuthorParams,
  ): Promise<{ user: User; profile: AuthorProfile }> {
    return prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: params.email.toLowerCase().trim(),
          passwordHash: params.passwordHash,
          role: UserRole.AUTHOR,
          isEmailVerified: false,
          emailVerifiedAt: null,
          isActive: true,
        },
      });

      const profile = await tx.authorProfile.create({
        data: {
          userId: user.id,
          salutation: params.profile.salutation || null,
          firstName: params.profile.firstName.trim(),
          lastName: params.profile.lastName.trim(),
          affiliation: params.profile.affiliation.trim(),
          department: params.profile.department ? params.profile.department.trim() : null,
          country: params.profile.country.trim(),
          orcid: params.profile.orcid ? params.profile.orcid.trim() : null,
        },
      });

      // Create email verification token if provided
      if (params.verificationToken) {
        await tx.authToken.create({
          data: {
            userId: user.id,
            type: 'EMAIL_VERIFICATION',
            tokenHash: params.verificationToken.tokenHash,
            expiresAt: params.verificationToken.expiresAt,
            usedAt: null,
          },
        });
      }

      // Audit log entry for account registration
      await tx.auditLog.create({
        data: {
          userId: user.id,
          userRole: user.role,
          action: 'AUTHOR_REGISTERED',
          entityType: 'User',
          entityId: user.id,
          details: {
            email: user.email,
            affiliation: profile.affiliation,
            country: profile.country,
          },
        },
      });

      return { user, profile };
    });
  }

  /**
   * Creates a new user session record.
   */
  public static async createSession(params: CreateSessionParams): Promise<UserSession> {
    return prisma.userSession.create({
      data: {
        ...(params.id ? { id: params.id } : {}),
        userId: params.userId,
        refreshTokenHash: params.refreshTokenHash,
        familyId: params.familyId,
        ipAddress: params.ipAddress || null,
        userAgent: params.userAgent || null,
        expiresAt: params.expiresAt,
        isRevoked: false,
      },
    });
  }

  /**
   * Finds a session by its unique refresh token SHA-256 hash.
   */
  public static async findSessionByTokenHash(
    refreshTokenHash: string,
  ): Promise<(UserSession & { user: User }) | null> {
    return prisma.userSession.findUnique({
      where: { refreshTokenHash },
      include: { user: true },
    });
  }

  /**
   * Finds a session by its primary key ID.
   */
  public static async findSessionById(id: string): Promise<UserSession | null> {
    return prisma.userSession.findUnique({
      where: { id },
    });
  }

  /**
   * Atomically revokes a single session.
   */
  public static async revokeSession(id: string): Promise<void> {
    await prisma.userSession.update({
      where: { id },
      data: { isRevoked: true },
    });
  }

  /**
   * Atomically revokes all active sessions belonging to a session family lineage.
   */
  public static async revokeSessionFamily(familyId: string): Promise<number> {
    const result = await prisma.userSession.updateMany({
      where: {
        familyId,
        isRevoked: false,
      },
      data: { isRevoked: true },
    });
    return result.count;
  }

  /**
   * Atomically revokes all active sessions for a user using User-Level Row Lock Mutex.
   * `exceptSessionId`, when given, keeps that one session live (session-family revocation
   * that preserves the caller's own current session, e.g. change-password/change-email).
   */
  public static async revokeAllUserSessions(
    userId: string,
    txClient?: Prisma.TransactionClient,
    exceptSessionId?: string,
  ): Promise<number> {
    const execute = async (tx: Prisma.TransactionClient) => {
      // 1. Serialize concurrent session operations on the parent User row
      await tx.$executeRawUnsafe(`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`, userId);

      // 2. Revoke all active sessions (except the one named, if any)
      const result = await tx.userSession.updateMany({
        where: {
          userId,
          isRevoked: false,
          ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
        },
        data: {
          isRevoked: true,
        },
      });

      return result.count;
    };

    if (txClient) {
      return execute(txClient);
    }

    return prisma.$transaction(async (tx) => execute(tx));
  }

  /**
   * Records an audit log event in the database.
   */
  public static async createAuditLog(params: {
    userId?: string;
    userRole: string;
    action: string;
    entityType: string;
    entityId: string;
    details: Prisma.InputJsonValue;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<void> {
    await prisma.auditLog.create({
      data: {
        userId: params.userId || null,
        userRole: params.userRole,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        details: params.details,
        ipAddress: params.ipAddress || null,
        userAgent: params.userAgent || null,
      },
    });
  }
}
