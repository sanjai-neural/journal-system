import { AppError } from '../../middlewares/error.middleware.js';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { User, UserSession } from '@prisma/client';
import { env } from '../../config/env.js';
import { prisma } from '../../db/client.js';
import { AuthRepository } from './auth.repository.js';
import { TokenService } from './token.service.js';

export interface SessionMetadata {
  ipAddress?: string;
  userAgent?: string;
}

export interface InitialSessionResult {
  refreshToken: string;
  session: UserSession;
}

export interface RotatedSessionResult {
  newRefreshToken: string;
  successorSession: UserSession;
  user: User;
}

export interface RecoveredSessionResult {
  accessToken: string;
  reconciliationToken: string;
  user: User;
}

export interface ReconciledCookieResult {
  successorRefreshToken: string;
  user: User;
}

/** Contents of the encrypted refresh-recovery envelope (only the field the recovery flow reads). */
interface RecoveryEnvelopePayload {
  successorRefreshToken: string;
}

/** Claims of the short-lived cookie-reconciliation JWT. */
interface ReconciliationClaims {
  stk: string;
  sub: string;
  sid: string;
  fid: string;
}

/** How long a just-rotated refresh token may be retried, once, when the answer carrying its successor was lost. */
const LOST_ANSWER_RETRY_MS = 10_000;

export class SessionService {
  /**
   * Hashes a high-entropy plaintext refresh token using SHA-256.
   */
  public static hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /**
   * Generates a cryptographically secure 256-bit token (64 hex characters).
   */
  public static generateSecureToken(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  /**
   * Derives a 256-bit AES key from recovery proof hash and server secret using HKDF-SHA256
   */
  private static deriveEnvelopeKey(proofHash: string): Buffer {
    return Buffer.from(
      crypto.hkdfSync(
        'sha256',
        proofHash,
        env.RECOVERY_ENVELOPE_SECRET,
        'journal-refresh-recovery-envelope',
        32,
      ),
    );
  }

  /**
   * Encrypts recovery payload using AES-256-GCM
   */
  public static encryptRecoveryEnvelope(payload: object, proofHash: string, aad: string): string {
    const key = this.deriveEnvelopeKey(proofHash);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(payload), 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  /**
   * Decrypts recovery payload using AES-256-GCM
   */
  public static decryptRecoveryEnvelope(
    envelopeStr: string,
    proofHash: string,
    aad: string,
  ): RecoveryEnvelopePayload {
    const parts = envelopeStr.split(':');
    if (parts.length !== 3) {
      throw new Error('MALFORMED_ENVELOPE');
    }
    const [ivB64, tagB64, dataB64] = parts;
    const key = this.deriveEnvelopeKey(proofHash);
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const data = Buffer.from(dataB64, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as RecoveryEnvelopePayload;
  }

  /**
   * Generates a signed, single-flight reconciliation token (valid for 60s)
   */
  private static generateReconciliationToken(
    successorSessionId: string,
    successorRefreshToken: string,
    familyId: string,
    userId: string,
  ): string {
    // Encrypt the successor refresh token with a server key so client JS never sees raw token
    const serverKey = crypto.createHash('sha256').update(env.RECOVERY_ENVELOPE_SECRET).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', serverKey, iv);
    const encryptedToken = Buffer.concat([
      cipher.update(successorRefreshToken, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    const sealedToken = `${iv.toString('base64')}:${tag.toString('base64')}:${encryptedToken.toString('base64')}`;

    return jwt.sign(
      {
        sub: userId,
        sid: successorSessionId,
        fid: familyId,
        stk: sealedToken,
      },
      env.RECOVERY_ENVELOPE_SECRET,
      {
        algorithm: 'HS256',
        expiresIn: '60s',
        issuer: env.JWT_ISSUER,
        audience: 'journal-reconcile',
      },
    );
  }

  /**
   * Decodes and validates a reconciliation token
   */
  private static decodeReconciliationToken(token: string): {
    userId: string;
    successorSessionId: string;
    familyId: string;
    successorRefreshToken: string;
  } {
    const decoded = jwt.verify(token, env.RECOVERY_ENVELOPE_SECRET, {
      algorithms: ['HS256'],
      issuer: env.JWT_ISSUER,
      audience: 'journal-reconcile',
    }) as ReconciliationClaims;

    const parts = decoded.stk.split(':');
    if (parts.length !== 3) {
      throw new Error('MALFORMED_SEALED_TOKEN');
    }
    const [ivB64, tagB64, dataB64] = parts;
    const serverKey = crypto.createHash('sha256').update(env.RECOVERY_ENVELOPE_SECRET).digest();
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const data = Buffer.from(dataB64, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', serverKey, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);

    return {
      userId: decoded.sub,
      successorSessionId: decoded.sid,
      familyId: decoded.fid,
      successorRefreshToken: decrypted.toString('utf8'),
    };
  }

  /**
   * Creates an initial session for a newly logged-in user with a fresh familyId.
   */
  public static async createInitialSession(
    userId: string,
    metadata: SessionMetadata,
  ): Promise<InitialSessionResult> {
    const rawRefreshToken = this.generateSecureToken();
    const tokenHash = this.hashToken(rawRefreshToken);
    const familyId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

    const session = await prisma.$transaction(async (tx) => {
      // User-Level Row Lock Mutex: serialize against concurrent universal logout
      await tx.$executeRawUnsafe(`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`, userId);

      return tx.userSession.create({
        data: {
          userId,
          refreshTokenHash: tokenHash,
          familyId,
          ipAddress: metadata.ipAddress || null,
          userAgent: metadata.userAgent || null,
          expiresAt,
          isRevoked: false,
        },
      });
    });

    return {
      refreshToken: rawRefreshToken,
      session,
    };
  }

  /**
   * Whether a rotated token may be retried: the page was left before the answer arrived, so the browser still
   * holds the predecessor. Rotating the successor is what uses the retry up. Every other reuse is a replay.
   */
  private static isLostAnswerRetry(
    successor: UserSession & { user: User },
    metadata: SessionMetadata,
  ): boolean {
    return (
      !successor.isRevoked && // rotation revokes too, so this is also what makes it once only
      Date.now() - successor.createdAt.getTime() <= LOST_ANSWER_RETRY_MS &&
      successor.ipAddress === (metadata.ipAddress || null) &&
      successor.userAgent === (metadata.userAgent || null) &&
      // a password change keeps the caller's own session, so it must close the retry here
      successor.user.updatedAt < successor.createdAt
    );
  }

  /**
   * Performs atomic refresh-token rotation with session lineage tracking, parent row locking,
   * re-reading session state inside the transaction, and optional recovery envelope retention.
   */
  public static async rotateSession(
    rawRefreshToken: string,
    metadata: SessionMetadata,
    recoveryProofHash?: string,
  ): Promise<RotatedSessionResult> {
    const presentedHash = this.hashToken(rawRefreshToken);
    const preliminarySession = await AuthRepository.findSessionByTokenHash(presentedHash);

    // 1. Session not found
    if (!preliminarySession) {
      throw new AppError('Invalid or unrecognized refresh session.', 401, 'UNAUTHORIZED');
    }

    const successorSessionId = crypto.randomUUID();
    const newRefreshToken = this.generateSecureToken();
    const newHash = this.hashToken(newRefreshToken);
    const newExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

    let isReplay = false;
    // assigned inside the transaction callback below; the assertion stops TS narrowing it to `null` here
    let replaySession = null as (UserSession & { user: User }) | null;

    // 2. Transactional Conditional Rotation under Parent User-Row Lock
    const result = await prisma.$transaction(async (tx) => {
      // Step A: Acquire parent User-row lock (total order mutex)
      await tx.$executeRawUnsafe(
        `SELECT id FROM "User" WHERE id = $1 FOR UPDATE`,
        preliminarySession.userId,
      );

      // Step B: Re-read authoritative session state inside locked transaction boundary
      const presented = await tx.userSession.findUnique({
        where: { id: preliminarySession.id },
        include: { user: true, replacedBy: { include: { user: true } } },
      });

      if (!presented) {
        throw new AppError('Invalid or unrecognized refresh session.', 401, 'UNAUTHORIZED');
      }

      // Step C: Replay Detection. A permitted retry continues from the successor the browser never received.
      let session: UserSession & { user: User } = presented;
      const isRotated = presented.isRevoked || presented.replacedBySessionId !== null;
      if (isRotated) {
        if (!presented.replacedBy || !this.isLostAnswerRetry(presented.replacedBy, metadata)) {
          isReplay = true;
          replaySession = presented;
          return null;
        }
        session = presented.replacedBy;
      }

      // Step D: Expiration Check
      if (new Date() > session.expiresAt) {
        await tx.userSession.update({
          where: { id: session.id },
          data: { isRevoked: true },
        });
        throw new AppError('Session has expired. Please log in again.', 401, 'SESSION_EXPIRED');
      }

      // Step E: Account Active Check
      if (!session.user.isActive) {
        await tx.userSession.update({
          where: { id: session.id },
          data: { isRevoked: true },
        });
        throw new AppError(
          'User account has been deactivated or disabled.',
          403,
          'ACCOUNT_DISABLED',
        );
      }

      // Step F: Create successor session. stepUpVerifiedAt carries forward from the predecessor — this is
      // the same continuous sign-in (same familyId), just rotated, so a recent step-up should still count;
      // a brand NEW login (createInitialSession) never sets it, so it is never carried from an unrelated,
      // earlier sign-in. A retry drops it: the relaxed path must not hand over an administrator's step-up.
      const successor = await tx.userSession.create({
        data: {
          id: successorSessionId,
          userId: session.userId,
          refreshTokenHash: newHash,
          familyId: session.familyId,
          ipAddress: metadata.ipAddress || null,
          userAgent: metadata.userAgent || null,
          expiresAt: newExpiresAt,
          isRevoked: false,
          stepUpVerifiedAt: isRotated ? null : session.stepUpVerifiedAt,
        },
      });

      // Step G: Generate recovery envelope if recovery proof hash is provided (Prerequisite B-3)
      let recoveryEnvelope: string | null = null;
      let recoveryExpiresAt: Date | null = null;

      if (recoveryProofHash) {
        const payload = {
          successorRefreshToken: newRefreshToken,
          successorSessionId,
          userId: session.userId,
        };
        const aad = `${session.id}:${successorSessionId}`;
        recoveryEnvelope = this.encryptRecoveryEnvelope(payload, recoveryProofHash, aad);
        recoveryExpiresAt = new Date(Date.now() + 15000); // Bounded 15-second recovery window
      }

      // Step H: Invalidate predecessor session with atomic replacement pointer
      await tx.userSession.update({
        where: { id: session.id },
        data: {
          isRevoked: true,
          replacedBySessionId: successorSessionId,
          recoveryEnvelope,
          recoveryExpiresAt,
        },
      });

      if (isRotated) {
        await tx.auditLog.create({
          data: {
            userId: session.userId,
            userRole: session.user.role,
            action: 'SESSION_REFRESH_RETRIED',
            entityType: 'UserSession',
            entityId: successorSessionId,
            details: {
              reason: 'The previous refresh answer never reached the browser; retried once.',
              familyId: session.familyId,
              retriedSessionId: presented.id,
              undeliveredSessionId: session.id,
            },
            ipAddress: metadata.ipAddress || null,
            userAgent: metadata.userAgent || null,
          },
        });
      }

      return {
        successor,
        user: session.user,
      };
    });

    if (isReplay && replaySession) {
      await AuthRepository.revokeSessionFamily(replaySession.familyId);
      await AuthRepository.createAuditLog({
        userId: replaySession.userId,
        userRole: replaySession.user.role,
        action: 'SECURITY_ALERT',
        entityType: 'UserSession',
        entityId: replaySession.id,
        details: {
          reason: 'Refresh token reuse detected; entire session family revoked.',
          familyId: replaySession.familyId,
          compromisedSessionId: replaySession.id,
        },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });

      throw new AppError(
        'Session compromise or token reuse detected. All sessions in this family have been revoked.',
        401,
        'TOKEN_REPLAY_DETECTED',
      );
    }

    if (!result) {
      throw new AppError('Session rotation failed.', 401, 'UNAUTHORIZED');
    }

    return {
      newRefreshToken,
      successorSession: result.successor,
      user: result.user,
    };
  }

  /**
   * Proposed Prerequisite B-3: Cookie-Free Idempotent Refresh Recovery
   */
  public static async recoverSession(
    rawRefreshToken: string,
    recoveryProofR: string,
    metadata: SessionMetadata,
  ): Promise<RecoveredSessionResult> {
    const presentedHash = this.hashToken(rawRefreshToken);
    const preliminarySession = await AuthRepository.findSessionByTokenHash(presentedHash);

    if (!preliminarySession) {
      throw new AppError('Invalid or unrecognized refresh session.', 401, 'UNAUTHORIZED');
    }

    const proofHash = crypto.createHash('sha256').update(recoveryProofR).digest('hex');
    let isReplay = false;
    let replayReason = '';

    const result = await prisma.$transaction(async (tx) => {
      // 1. Acquire parent User-row lock
      await tx.$executeRawUnsafe(
        `SELECT id FROM "User" WHERE id = $1 FOR UPDATE`,
        preliminarySession.userId,
      );

      // 2. Re-read predecessor session inside transaction
      const session = await tx.userSession.findUnique({
        where: { id: preliminarySession.id },
        include: { user: true },
      });

      if (!session) {
        throw new AppError('Invalid or unrecognized refresh session.', 401, 'UNAUTHORIZED');
      }

      // If predecessor was not rotated yet, recovery is invalid
      if (!session.replacedBySessionId) {
        throw new AppError('Session has not undergone rotation.', 400, 'BAD_REQUEST');
      }

      // 3. Inspect successor session
      const successor = await tx.userSession.findUnique({
        where: { id: session.replacedBySessionId },
        include: { user: true },
      });

      if (!successor) {
        throw new AppError('Successor session not found.', 401, 'UNAUTHORIZED');
      }

      // Check if successor has ALREADY been rotated (B -> C)
      if (successor.replacedBySessionId !== null) {
        throw new AppError(
          'Session lineage has already advanced. Re-authentication required if credentials lost.',
          409,
          'LINEAGE_ALREADY_ADVANCED',
        );
      }

      // 4. Validate recovery proof and envelope
      if (!session.recoveryEnvelope || !session.recoveryExpiresAt) {
        // No recovery envelope stored -> genuine replay
        isReplay = true;
        replayReason = 'No recovery envelope stored on predecessor; token reuse detected.';
        return null;
      }

      if (new Date() > session.recoveryExpiresAt) {
        throw new AppError(
          'Recovery window has expired. Please log in again.',
          401,
          'SESSION_EXPIRED',
        );
      }

      let payload: RecoveryEnvelopePayload;
      try {
        const aad = `${session.id}:${successor.id}`;
        payload = this.decryptRecoveryEnvelope(session.recoveryEnvelope, proofHash, aad);
      } catch {
        // Decryption failed -> invalid proof -> genuine replay
        isReplay = true;
        replayReason = 'Invalid recovery proof; token reuse detected.';
        return null;
      }

      // 5. Generate fresh access token and single-flight reconciliation token
      const accessToken = TokenService.generateAccessToken({
        userId: successor.userId,
        email: successor.user.email,
        role: successor.user.role,
        sessionId: successor.id,
        isEmailVerified: successor.user.isEmailVerified,
      });

      const reconciliationToken = this.generateReconciliationToken(
        successor.id,
        payload.successorRefreshToken,
        successor.familyId,
        successor.userId,
      );

      return {
        accessToken,
        reconciliationToken,
        user: successor.user,
      };
    });

    if (isReplay) {
      await AuthRepository.revokeSessionFamily(preliminarySession.familyId);
      await AuthRepository.createAuditLog({
        userId: preliminarySession.userId,
        userRole: preliminarySession.user.role,
        action: 'SECURITY_ALERT',
        entityType: 'UserSession',
        entityId: preliminarySession.id,
        details: {
          reason: replayReason,
          familyId: preliminarySession.familyId,
        },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });

      throw new AppError(
        'Session compromise or invalid recovery proof detected. All sessions in this family have been revoked.',
        401,
        'TOKEN_REPLAY_DETECTED',
      );
    }

    if (!result) {
      throw new AppError('Recovery failed.', 401, 'UNAUTHORIZED');
    }

    return result;
  }

  /**
   * Proposed Prerequisite B-3: Explicit Cookie Reconciliation
   */
  public static async reconcileCookie(
    reconciliationToken: string,
  ): Promise<ReconciledCookieResult> {
    let decoded: {
      userId: string;
      successorSessionId: string;
      familyId: string;
      successorRefreshToken: string;
    };

    try {
      decoded = this.decodeReconciliationToken(reconciliationToken);
    } catch {
      throw new AppError(
        'Invalid or expired reconciliation token.',
        400,
        'INVALID_OR_EXPIRED_TOKEN',
      );
    }

    return prisma.$transaction(async (tx) => {
      // 1. Acquire parent User-row lock
      await tx.$executeRawUnsafe(`SELECT id FROM "User" WHERE id = $1 FOR UPDATE`, decoded.userId);

      // 2. Re-read successor session
      const successor = await tx.userSession.findUnique({
        where: { id: decoded.successorSessionId },
        include: { user: true },
      });

      if (!successor) {
        throw new AppError('Session not found.', 401, 'INVALID_SESSION');
      }

      // Check if successor has already advanced in lineage (B -> C)
      if (successor.replacedBySessionId !== null) {
        throw new AppError(
          'Lineage has already advanced. Cookie update dropped.',
          409,
          'LINEAGE_ALREADY_ADVANCED',
        );
      }

      // Check if session was revoked without replacement (e.g. logout)
      if (successor.isRevoked) {
        throw new AppError('Session is no longer valid.', 401, 'INVALID_SESSION');
      }

      return {
        successorRefreshToken: decoded.successorRefreshToken,
        user: successor.user,
      };
    });
  }

  /**
   * Proposed Prerequisite B-1, B-2 & B-4: Dedicated Cookie-Authenticated Ordinary Logout
   * Revokes the session family identified by the refresh cookie (including recognized rotated predecessors)
   * while preserving independent device families.
   */
  public static async revokeSessionFamilyByCookie(
    rawRefreshToken?: string,
    metadata?: SessionMetadata,
  ): Promise<{ revoked: boolean; familyId?: string; count?: number }> {
    if (!rawRefreshToken) {
      // Case A: No cookie presented -> generic successful response, zero DB mutations
      return { revoked: false };
    }

    const tokenHash = this.hashToken(rawRefreshToken);
    const preliminarySession = await AuthRepository.findSessionByTokenHash(tokenHash);

    if (!preliminarySession) {
      // Case D: Invalid or unknown token -> zero DB mutations
      return { revoked: false };
    }

    return prisma.$transaction(async (tx) => {
      // Step 1: User-row lock
      await tx.$executeRawUnsafe(
        `SELECT id FROM "User" WHERE id = $1 FOR UPDATE`,
        preliminarySession.userId,
      );

      // Step 2: Check active sessions in this family
      const activeSessions = await tx.userSession.findMany({
        where: { familyId: preliminarySession.familyId, isRevoked: false },
      });

      if (activeSessions.length === 0) {
        // Case C: Already revoked session family -> idempotent no-op
        return { revoked: true, familyId: preliminarySession.familyId, count: 0 };
      }

      // Case B: Recognized active or rotated predecessor -> Revoke all active sessions in this family
      await tx.userSession.updateMany({
        where: { familyId: preliminarySession.familyId, isRevoked: false },
        data: { isRevoked: true },
      });

      // Step 3: Record immutable audit log
      await tx.auditLog.create({
        data: {
          userId: preliminarySession.userId,
          userRole: 'AUTHENTICATED_USER',
          action: 'USER_LOGOUT',
          entityType: 'UserSession',
          entityId: preliminarySession.familyId,
          details: {
            reason: 'User initiated dedicated session logout',
            familyId: preliminarySession.familyId,
            revokedCount: activeSessions.length,
          },
          ipAddress: metadata?.ipAddress || null,
          userAgent: metadata?.userAgent || null,
        },
      });

      return {
        revoked: true,
        familyId: preliminarySession.familyId,
        count: activeSessions.length,
      };
    });
  }

  /**
   * Revokes the current authenticated session during logout (legacy/bearer-token support).
   */
  public static async revokeCurrentSession(
    sessionId: string,
    userId: string,
    metadata: SessionMetadata,
  ): Promise<void> {
    const session = await AuthRepository.findSessionById(sessionId);
    if (!session || session.userId !== userId) {
      return;
    }

    if (!session.isRevoked) {
      await AuthRepository.revokeSession(sessionId);
      await AuthRepository.createAuditLog({
        userId,
        userRole: 'AUTHENTICATED_USER',
        action: 'USER_LOGOUT',
        entityType: 'UserSession',
        entityId: sessionId,
        details: { reason: 'User initiated session logout' },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });
    }
  }

  /**
   * Revokes all active sessions across all devices for an authenticated user.
   */
  public static async revokeAllSessions(
    userId: string,
    userRole: string,
    metadata: SessionMetadata,
  ): Promise<{ revokedCount: number }> {
    return prisma.$transaction(async (tx) => {
      // 1. Serialize and revoke all sessions
      const revokedCount = await AuthRepository.revokeAllUserSessions(userId, tx);

      // 2. Append forensic audit log
      await tx.auditLog.create({
        data: {
          userId,
          userRole,
          action: 'USER_LOGOUT_ALL',
          entityType: 'UserSession',
          entityId: userId,
          details: {
            revokedSessionsCount: revokedCount,
            timestamp: new Date().toISOString(),
          },
          ipAddress: metadata.ipAddress || null,
          userAgent: metadata.userAgent || null,
        },
      });

      return { revokedCount };
    });
  }

  /**
   * Validates whether a database session is active, unexpired, and belongs to the user.
   */
  public static async validateActiveSession(sessionId: string, userId: string): Promise<boolean> {
    const session = await AuthRepository.findSessionById(sessionId);
    if (!session) return false;
    if (session.userId !== userId) return false;
    if (session.isRevoked) return false;
    if (new Date() > session.expiresAt) return false;
    return true;
  }
}
