import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Prisma, TwoFactorStatus, UserRole } from '@prisma/client';
import type { AdminTwoFactorStatusDTO } from '@journal/shared-types';
import { env } from '../../../config/env.js';
import { prisma } from '../../../db/client.js';
import { AppError } from '../../../middlewares/error.middleware.js';
import type { RequestMeta } from '../../../utils/request-meta.js';
import { AuditService } from '../../audit/audit.service.js';
import { AuthRepository } from '../auth.repository.js';
import {
  decryptSecret,
  encryptSecret,
  hashCode,
  newEnrolmentCode,
  newRecoveryCode,
  normaliseCode,
} from './secret-box.js';
import { generateSecret, otpauthUri, verifyTotp } from './totp.js';

export const MAX_FAILED_CODES = 5;
export const LOCK_MINUTES = 15;
export const RECOVERY_CODE_COUNT = 10;
export const ENROLMENT_CODE_DAYS = 7;
const CHALLENGE_MINUTES = 5;
const CHALLENGE_AUDIENCE = 'admin-2fa-challenge';

type Client = Prisma.TransactionClient | typeof prisma;
export type SignInStage = 'TWO_FACTOR_REQUIRED' | 'ENROLLMENT_REQUIRED';

const unauthorised = (message: string, code: string) => new AppError(message, 401, code);
const BAD_CODE = () => unauthorised('That code is not valid.', 'INVALID_TWO_FACTOR_CODE');

/**
 * Administrator two-factor authentication (TOTP) and its recovery paths. Everything here runs after the password has been
 * proven and before any session exists; the challenge token that links the two steps is signed with a key derived for
 * this purpose and has its own audience, so it can never be presented as an access token.
 */
export class TwoFactorService {
  // ---------------------------------------------------------------------------------------------------------------
  // Challenge token (links "password proven" to the second step)
  // ---------------------------------------------------------------------------------------------------------------
  private static challengeKey(): string {
    return crypto
      .createHmac('sha256', env.JWT_ACCESS_SECRET)
      .update('admin-2fa-challenge')
      .digest('hex');
  }

  private static issueChallenge(userId: string): string {
    return jwt.sign({ sub: userId, purpose: 'admin-2fa' }, this.challengeKey(), {
      algorithm: 'HS256',
      expiresIn: `${CHALLENGE_MINUTES}m`,
      issuer: env.JWT_ISSUER,
      audience: CHALLENGE_AUDIENCE,
      jwtid: crypto.randomUUID(),
    });
  }

  private static readChallenge(token: string): string {
    try {
      const payload = jwt.verify(token, this.challengeKey(), {
        algorithms: ['HS256'],
        issuer: env.JWT_ISSUER,
        audience: CHALLENGE_AUDIENCE,
      }) as { sub?: string; purpose?: string };
      if (!payload.sub || payload.purpose !== 'admin-2fa') throw new Error('wrong purpose');
      return payload.sub;
    } catch {
      throw unauthorised(
        'This sign-in step has expired. Please sign in again.',
        'INVALID_CHALLENGE',
      );
    }
  }

  /** After a correct password: which second step is needed. Never issues a session. */
  public static async beginSignIn(
    userId: string,
  ): Promise<{ status: SignInStage; challengeToken: string }> {
    const row = await prisma.adminTwoFactor.findUnique({ where: { userId } });
    const status: SignInStage =
      row?.status === TwoFactorStatus.ACTIVE ? 'TWO_FACTOR_REQUIRED' : 'ENROLLMENT_REQUIRED';
    return { status, challengeToken: this.issueChallenge(userId) };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Failure accounting (shared by every kind of code)
  // ---------------------------------------------------------------------------------------------------------------
  private static assertNotLocked(row: { lockedUntil: Date | null } | null): void {
    if (row?.lockedUntil && row.lockedUntil > new Date()) {
      throw new AppError(
        'Too many incorrect codes. Try again in a few minutes, or ask another administrator to reset your two-factor setup.',
        429,
        'TWO_FACTOR_LOCKED',
      );
    }
  }

  private static async registerFailure(
    userId: string,
    reason: string,
    meta: RequestMeta,
    actions: { failed: string; locked: string } = {
      failed: 'ADMIN_2FA_FAILED',
      locked: 'ADMIN_2FA_LOCKED',
    },
  ): Promise<never> {
    const updated = await prisma.adminTwoFactor.update({
      where: { userId },
      data: { failedAttempts: { increment: 1 } },
    });
    const locked = updated.failedAttempts >= MAX_FAILED_CODES;
    if (locked) {
      await prisma.adminTwoFactor.update({
        where: { userId },
        data: { failedAttempts: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) },
      });
    }
    await AuditService.record(prisma, {
      userId,
      userRole: UserRole.ADMIN,
      action: locked ? actions.locked : actions.failed,
      entityType: 'User',
      entityId: userId,
      details: { reason, failedAttempts: locked ? MAX_FAILED_CODES : updated.failedAttempts },
      ...meta,
    });
    throw BAD_CODE();
  }

  private static async rowFor(userId: string) {
    const row = await prisma.adminTwoFactor.findUnique({ where: { userId } });
    return row;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Sign-in with an authenticator code or a recovery code
  // ---------------------------------------------------------------------------------------------------------------
  public static async verifySignIn(
    challengeToken: string,
    input: { code?: string; recoveryCode?: string },
    meta: RequestMeta,
  ): Promise<{ userId: string; method: 'TOTP' | 'RECOVERY_CODE'; recoveryCodesRemaining: number }> {
    const userId = this.readChallenge(challengeToken);
    const row = await this.rowFor(userId);
    if (!row || row.status !== TwoFactorStatus.ACTIVE || !row.secretCiphertext) {
      throw unauthorised(
        'Two-factor authentication is not set up for this account.',
        'TWO_FACTOR_NOT_ENROLLED',
      );
    }
    this.assertNotLocked(row);

    if (input.recoveryCode) {
      const hash = hashCode(normaliseCode(input.recoveryCode));
      const found = await prisma.adminRecoveryCode.findFirst({
        where: { userId, codeHash: hash, usedAt: null },
      });
      const consumed = found
        ? await prisma.adminRecoveryCode.updateMany({
            where: { id: found.id, usedAt: null },
            data: { usedAt: new Date() },
          })
        : { count: 0 };
      if (consumed.count !== 1) return this.registerFailure(userId, 'BAD_RECOVERY_CODE', meta);
      await prisma.adminTwoFactor.update({
        where: { userId },
        data: { failedAttempts: 0, lockedUntil: null },
      });
      const remaining = await prisma.adminRecoveryCode.count({ where: { userId, usedAt: null } });
      await AuditService.record(prisma, {
        userId,
        userRole: UserRole.ADMIN,
        action: 'ADMIN_2FA_RECOVERY_CODE_USED',
        entityType: 'User',
        entityId: userId,
        details: { recoveryCodesRemaining: remaining },
        ...meta,
      });
      return { userId, method: 'RECOVERY_CODE', recoveryCodesRemaining: remaining };
    }

    await this.consumeTotp(userId, row, input.code ?? '', meta);
    const remaining = await prisma.adminRecoveryCode.count({ where: { userId, usedAt: null } });
    return { userId, method: 'TOTP', recoveryCodesRemaining: remaining };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Recent-2FA step-up (an already-signed-in admin re-proving a fresh TOTP code before a sensitive action)
  // ---------------------------------------------------------------------------------------------------------------
  /**
   * Re-verifies a TOTP code for an already-authenticated admin session, reusing the exact same replay guard,
   * lockout and generic failure message as sign-in. On success, marks the CURRENT session recently stepped up;
   * `requireRecentStepUp` reads this to admit a sensitive action. Never accepts a recovery code — that path is
   * for regaining access, not routine re-proof of a session that is already open.
   */
  public static async verifyStepUp(
    userId: string,
    sessionId: string,
    code: string,
    meta: RequestMeta,
  ): Promise<void> {
    const row = await this.rowFor(userId);
    if (!row || row.status !== TwoFactorStatus.ACTIVE || !row.secretCiphertext) {
      throw unauthorised(
        'Two-factor authentication is not set up for this account.',
        'TWO_FACTOR_NOT_ENROLLED',
      );
    }
    this.assertNotLocked(row);
    await this.consumeTotp(userId, row, code, meta, prisma, {
      failed: 'ADMIN_STEP_UP_FAILED',
      locked: 'ADMIN_STEP_UP_LOCKED',
    });

    await prisma.userSession.update({
      where: { id: sessionId },
      data: { stepUpVerifiedAt: new Date() },
    });
    await AuditService.record(prisma, {
      userId,
      userRole: UserRole.ADMIN,
      action: 'ADMIN_STEP_UP_VERIFIED',
      entityType: 'UserSession',
      entityId: sessionId,
      details: {},
      ...meta,
    });
  }

  /** Verifies a TOTP code and records its time step so the same code cannot be used again. */
  private static async consumeTotp(
    userId: string,
    row: { secretCiphertext: string | null; lastUsedStep: bigint | null },
    code: string,
    meta: RequestMeta,
    client: Client = prisma,
    failureActions?: { failed: string; locked: string },
  ): Promise<void> {
    if (!row.secretCiphertext) throw BAD_CODE();
    const result = verifyTotp({
      secretBase32: decryptSecret(userId, row.secretCiphertext),
      code,
      nowMs: Date.now(),
      stepSeconds: env.TOTP_STEP_SECONDS,
      lastUsedStep: row.lastUsedStep === null ? null : Number(row.lastUsedStep),
    });
    if (!result.ok) return this.registerFailure(userId, 'BAD_TOTP_CODE', meta, failureActions);

    // Atomic: two requests carrying the same code race for the step, exactly one wins.
    const claimed = await client.adminTwoFactor.updateMany({
      where: {
        userId,
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: BigInt(result.step) } }],
      },
      data: { lastUsedStep: BigInt(result.step), failedAttempts: 0, lockedUntil: null },
    });
    if (claimed.count !== 1) {
      return this.registerFailure(userId, 'REPLAYED_TOTP_CODE', meta, failureActions);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Enrolment (needs the password AND a one-time enrolment code issued out of band)
  // ---------------------------------------------------------------------------------------------------------------
  public static async startEnrolment(
    challengeToken: string,
    enrolmentCode: string,
    meta: RequestMeta,
  ): Promise<{ secret: string; otpauthUri: string }> {
    const userId = this.readChallenge(challengeToken);
    const row = await this.rowFor(userId);
    if (!row || row.status === TwoFactorStatus.ACTIVE || !row.enrolmentCodeHash) {
      throw new AppError(
        'Two-factor enrolment is not open for this account. Ask another administrator, or run the server-side reset command.',
        409,
        'ENROLMENT_NOT_OPEN',
      );
    }
    this.assertNotLocked(row);
    const expired = !row.enrolmentCodeExpiresAt || row.enrolmentCodeExpiresAt < new Date();
    const given = Buffer.from(hashCode(normaliseCode(enrolmentCode)));
    const stored = Buffer.from(row.enrolmentCodeHash);
    if (expired || given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
      return this.registerFailure(
        userId,
        expired ? 'ENROLMENT_CODE_EXPIRED' : 'BAD_ENROLMENT_CODE',
        meta,
      );
    }

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const secret = generateSecret();
    await prisma.adminTwoFactor.update({
      where: { userId },
      data: {
        status: TwoFactorStatus.PENDING_CONFIRMATION,
        secretCiphertext: encryptSecret(userId, secret),
        failedAttempts: 0,
      },
    });
    return {
      secret,
      otpauthUri: otpauthUri({
        issuer: env.JOURNAL_NAME,
        account: user.email,
        secretBase32: secret,
        stepSeconds: env.TOTP_STEP_SECONDS,
      }),
    };
  }

  public static async confirmEnrolment(
    challengeToken: string,
    code: string,
    meta: RequestMeta,
  ): Promise<{ userId: string; recoveryCodes: string[] }> {
    const userId = this.readChallenge(challengeToken);
    const row = await this.rowFor(userId);
    if (!row || row.status !== TwoFactorStatus.PENDING_CONFIRMATION || !row.secretCiphertext) {
      throw new AppError('Start the enrolment first.', 409, 'ENROLMENT_NOT_STARTED');
    }
    this.assertNotLocked(row);
    const result = verifyTotp({
      secretBase32: decryptSecret(userId, row.secretCiphertext),
      code,
      nowMs: Date.now(),
      stepSeconds: env.TOTP_STEP_SECONDS,
    });
    if (!result.ok) return this.registerFailure(userId, 'BAD_CONFIRMATION_CODE', meta);

    const recoveryCodes = await prisma.$transaction(async (tx) => {
      await tx.adminTwoFactor.update({
        where: { userId },
        data: {
          status: TwoFactorStatus.ACTIVE,
          enrolledAt: new Date(),
          lastUsedStep: BigInt(result.step),
          failedAttempts: 0,
          lockedUntil: null,
          enrolmentCodeHash: null,
          enrolmentCodeExpiresAt: null,
        },
      });
      const codes = await this.replaceRecoveryCodes(tx, userId);
      await AuditService.record(tx, {
        userId,
        userRole: UserRole.ADMIN,
        action: 'ADMIN_2FA_ENROLLED',
        entityType: 'User',
        entityId: userId,
        details: { recoveryCodesIssued: codes.length },
        ...meta,
      });
      return codes;
    });
    return { userId, recoveryCodes };
  }

  /** Replaces every recovery code with a fresh set; returns the plaintext codes, which are never stored. */
  private static async replaceRecoveryCodes(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<string[]> {
    await tx.adminRecoveryCode.deleteMany({ where: { userId } });
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => newRecoveryCode());
    await tx.adminRecoveryCode.createMany({
      data: codes.map((c) => ({ userId, codeHash: hashCode(normaliseCode(c)) })),
    });
    return codes;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Signed-in administrator: status and new recovery codes
  // ---------------------------------------------------------------------------------------------------------------
  public static async status(userId: string): Promise<AdminTwoFactorStatusDTO> {
    const row = await this.rowFor(userId);
    return {
      status: row?.status ?? TwoFactorStatus.AWAITING_ENROLMENT,
      enrolledAt: row?.enrolledAt?.toISOString() ?? null,
      recoveryCodesRemaining: await prisma.adminRecoveryCode.count({
        where: { userId, usedAt: null },
      }),
    };
  }

  /** Needs a current authenticator code, so a stolen session alone cannot mint recovery codes. */
  public static async regenerateRecoveryCodes(
    userId: string,
    code: string,
    meta: RequestMeta,
  ): Promise<string[]> {
    const row = await this.rowFor(userId);
    if (!row || row.status !== TwoFactorStatus.ACTIVE) {
      throw new AppError(
        'Two-factor authentication is not active.',
        409,
        'TWO_FACTOR_NOT_ENROLLED',
      );
    }
    this.assertNotLocked(row);
    await this.consumeTotp(userId, row, code, meta);
    return prisma.$transaction(async (tx) => {
      const codes = await this.replaceRecoveryCodes(tx, userId);
      await AuditService.record(tx, {
        userId,
        userRole: UserRole.ADMIN,
        action: 'ADMIN_2FA_RECOVERY_CODES_REGENERATED',
        entityType: 'User',
        entityId: userId,
        details: { recoveryCodesIssued: codes.length },
        ...meta,
      });
      return codes;
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Issuing enrolment codes (bootstrap, reset by another administrator, reset from the server command line)
  // ---------------------------------------------------------------------------------------------------------------
  /** Puts the account into "awaiting enrolment" with a new one-time code (returned once, stored only as a hash). */
  public static async openEnrolment(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<{ enrolmentCode: string; expiresAt: Date }> {
    const enrolmentCode = newEnrolmentCode();
    const expiresAt = new Date(Date.now() + ENROLMENT_CODE_DAYS * 24 * 3600_000);
    const data = {
      status: TwoFactorStatus.AWAITING_ENROLMENT,
      secretCiphertext: null,
      enrolledAt: null,
      lastUsedStep: null,
      failedAttempts: 0,
      lockedUntil: null,
      enrolmentCodeHash: hashCode(normaliseCode(enrolmentCode)),
      enrolmentCodeExpiresAt: expiresAt,
    };
    await tx.adminTwoFactor.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    await tx.adminRecoveryCode.deleteMany({ where: { userId } });
    return { enrolmentCode, expiresAt };
  }

  /** Enrols an account directly with a secret the operator generated (bootstrap with BOOTSTRAP_ADMIN_TOTP_SECRET). */
  public static async enrolWithSecret(
    tx: Prisma.TransactionClient,
    userId: string,
    secretBase32: string,
  ): Promise<string[]> {
    await tx.adminTwoFactor.upsert({
      where: { userId },
      create: {
        userId,
        status: TwoFactorStatus.ACTIVE,
        secretCiphertext: encryptSecret(userId, secretBase32),
        enrolledAt: new Date(),
      },
      update: {
        status: TwoFactorStatus.ACTIVE,
        secretCiphertext: encryptSecret(userId, secretBase32),
        enrolledAt: new Date(),
        lastUsedStep: null,
        failedAttempts: 0,
        lockedUntil: null,
        enrolmentCodeHash: null,
        enrolmentCodeExpiresAt: null,
      },
    });
    return this.replaceRecoveryCodes(tx, userId);
  }

  /**
   * Resets an administrator's two-factor setup after a lost device and lost recovery codes. Another administrator does this
   * through the API (never for themselves, so a stolen session cannot disable the second factor); with no other
   * administrator, the server-side command does it (`actor` = null). The target's sessions are revoked and a new enrolment
   * code is returned ONCE to whoever performed the reset, to hand over out of band.
   */
  public static async reset(
    targetUserId: string,
    actor: { id: string } | null,
    reason: string,
    meta: RequestMeta,
  ): Promise<{ enrolmentCode: string; expiresAt: Date; sessionsRevoked: number }> {
    if (actor && actor.id === targetUserId) {
      throw new AppError(
        'You cannot reset your own two-factor setup here. Ask another administrator, or use the server-side reset command.',
        403,
        'CANNOT_RESET_OWN_TWO_FACTOR',
      );
    }
    return prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: targetUserId },
        select: { id: true, role: true, email: true },
      });
      if (!target || target.role !== UserRole.ADMIN) {
        throw new AppError('Administrator not found.', 404, 'USER_NOT_FOUND');
      }
      const opened = await this.openEnrolment(tx, targetUserId);
      const sessionsRevoked = await AuthRepository.revokeAllUserSessions(targetUserId, tx);
      await AuditService.record(tx, {
        userId: actor?.id ?? null,
        userRole: actor ? UserRole.ADMIN : 'SYSTEM',
        action: 'ADMIN_2FA_RESET',
        entityType: 'User',
        entityId: targetUserId,
        details: {
          targetEmail: target.email,
          reason,
          via: actor ? 'ADMIN' : 'SERVER_COMMAND',
          sessionsRevoked,
        },
        ...meta,
      });
      return { ...opened, sessionsRevoked };
    });
  }
}
