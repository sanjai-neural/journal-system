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
  public static decryptRecoveryEnvelope(envelopeStr: string, proofHash: string, aad: string): any {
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
    return JSON.parse(decrypted.toString('utf8'));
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
    }) as any;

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
      const error: any = new Error('Invalid or unrecognized refresh session.');
      error.statusCode = 401;
      error.code = 'UNAUTHORIZED';
      throw error;
    }

    const successorSessionId = crypto.randomUUID();
    const newRefreshToken = this.generateSecureToken();
    const newHash = this.hashToken(newRefreshToken);
    const newExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

    let isReplay = false;
    let replaySession: any = null;

    // 2. Transactional Conditional Rotation under Parent User-Row Lock
    const result = await prisma.$transaction(async (tx) => {
      // Step A: Acquire parent User-row lock (total order mutex)
      await tx.$executeRawUnsafe(
        `SELECT id FROM "User" WHERE id = $1 FOR UPDATE`,
        preliminarySession.userId,
      );

      // Step B: Re-read authoritative session state inside locked transaction boundary
      const session = await tx.userSession.findUnique({
        where: { id: preliminarySession.id },
        include: { user: true },
      });

      if (!session) {
        const error: any = new Error('Invalid or unrecognized refresh session.');
        error.statusCode = 401;
        error.code = 'UNAUTHORIZED';
        throw error;
      }

      // Step C: Replay Detection
      if (session.isRevoked || session.replacedBySessionId !== null) {
        isReplay = true;
        replaySession = session;
        return null;
      }

      // Step D: Expiration Check
      if (new Date() > session.expiresAt) {
        await tx.userSession.update({
          where: { id: session.id },
          data: { isRevoked: true },
        });
        const error: any = new Error('Session has expired. Please log in again.');
        error.statusCode = 401;
        error.code = 'SESSION_EXPIRED';
        throw error;
      }

      // Step E: Account Active Check
      if (!session.user.isActive) {
        await tx.userSession.update({
          where: { id: session.id },
          data: { isRevoked: true },
        });
        const error: any = new Error('User account has been deactivated or disabled.');
        error.statusCode = 403;
        error.code = 'ACCOUNT_DISABLED';
        throw error;
      }

      // Step F: Create successor session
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

      const error: any = new Error(
        'Session compromise or token reuse detected. All sessions in this family have been revoked.',
      );
      error.statusCode = 401;
      error.code = 'TOKEN_REPLAY_DETECTED';
      throw error;
    }

    if (!result) {
      const error: any = new Error('Session rotation failed.');
      error.statusCode = 401;
      error.code = 'UNAUTHORIZED';
      throw error;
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
      const error: any = new Error('Invalid or unrecognized refresh session.');
      error.statusCode = 401;
      error.code = 'UNAUTHORIZED';
      throw error;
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
        const error: any = new Error('Invalid or unrecognized refresh session.');
        error.statusCode = 401;
        error.code = 'UNAUTHORIZED';
        throw error;
      }

      // If predecessor was not rotated yet, recovery is invalid
      if (!session.replacedBySessionId) {
        const error: any = new Error('Session has not undergone rotation.');
        error.statusCode = 400;
        error.code = 'BAD_REQUEST';
        throw error;
      }

      // 3. Inspect successor session
      const successor = await tx.userSession.findUnique({
        where: { id: session.replacedBySessionId },
        include: { user: true },
      });

      if (!successor) {
        const error: any = new Error('Successor session not found.');
        error.statusCode = 401;
        error.code = 'UNAUTHORIZED';
        throw error;
      }

      // Check if successor has ALREADY been rotated (B -> C)
      if (successor.replacedBySessionId !== null) {
        const error: any = new Error(
          'Session lineage has already advanced. Re-authentication required if credentials lost.',
        );
        error.statusCode = 409;
        error.code = 'LINEAGE_ALREADY_ADVANCED';
        throw error;
      }

      // 4. Validate recovery proof and envelope
      if (!session.recoveryEnvelope || !session.recoveryExpiresAt) {
        // No recovery envelope stored -> genuine replay
        isReplay = true;
        replayReason = 'No recovery envelope stored on predecessor; token reuse detected.';
        return null;
      }

      if (new Date() > session.recoveryExpiresAt) {
        const error: any = new Error('Recovery window has expired. Please log in again.');
        error.statusCode = 401;
        error.code = 'SESSION_EXPIRED';
        throw error;
      }

      let payload: any;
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

      const error: any = new Error(
        'Session compromise or invalid recovery proof detected. All sessions in this family have been revoked.',
      );
      error.statusCode = 401;
      error.code = 'TOKEN_REPLAY_DETECTED';
      throw error;
    }

    if (!result) {
      const error: any = new Error('Recovery failed.');
      error.statusCode = 401;
      error.code = 'UNAUTHORIZED';
      throw error;
    }

    return result;
  }

  /**
   * Proposed Prerequisite B-3: Explicit Cookie Reconciliation
   */
  public static async reconcileCookie(reconciliationToken: string): Promise<ReconciledCookieResult> {
    let decoded: {
      userId: string;
      successorSessionId: string;
      familyId: string;
      successorRefreshToken: string;
    };

    try {
      decoded = this.decodeReconciliationToken(reconciliationToken);
    } catch {
      const error: any = new Error('Invalid or expired reconciliation token.');
      error.statusCode = 400;
      error.code = 'INVALID_OR_EXPIRED_TOKEN';
      throw error;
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
        const error: any = new Error('Session not found.');
        error.statusCode = 401;
        error.code = 'INVALID_SESSION';
        throw error;
      }

      // Check if successor has already advanced in lineage (B -> C)
      if (successor.replacedBySessionId !== null) {
        const error: any = new Error('Lineage has already advanced. Cookie update dropped.');
        error.statusCode = 409;
        error.code = 'LINEAGE_ALREADY_ADVANCED';
        throw error;
      }

      // Check if session was revoked without replacement (e.g. logout)
      if (successor.isRevoked) {
        const error: any = new Error('Session is no longer valid.');
        error.statusCode = 401;
        error.code = 'INVALID_SESSION';
        throw error;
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
