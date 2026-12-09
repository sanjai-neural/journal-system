import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { Request, Response } from 'express';
import { env } from '../config/env.js';
import { prisma } from '../db/client.js';
import { AuditService } from '../modules/audit/audit.service.js';

/**
 * In-Memory Rate Limiter Configuration Note:
 * This implementation utilizes express-rate-limit's default in-memory MemoryStore.
 * In production multi-instance / Kubernetes clustered deployments, an external shared
 * store (e.g. Redis via rate-limit-redis) must be configured to prevent counter
 * fragmentation across horizontal container instances.
 */

export const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.LOGIN_MAX_FAILED_ATTEMPTS ?? (env.NODE_ENV === 'test' ? 5 : 10), // 5 failed attempts in test, 10 otherwise
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many authentication attempts. Please try again after 15 minutes.',
      },
    });
  },
});

/**
 * Administrator sign-in is the highest-value target on the system: half the failures of the other portals are
 * tolerated per window, and every time the limiter trips it is written to the immutable audit trail.
 */
export const adminLoginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 failed attempts per IP in production and in test
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req: Request, res: Response) => {
    void AuditService.record(prisma, {
      userRole: 'ANONYMOUS',
      action: 'ADMIN_LOGIN_RATE_LIMITED',
      entityType: 'User',
      entityId: 'unknown',
      details: { windowMinutes: 15, maxFailedAttempts: 5 },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    }).catch(() => undefined);
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many authentication attempts. Please try again after 15 minutes.',
      },
    });
  },
});

/**
 * Second-step endpoints (two-factor code, recovery code, enrolment). Only FAILED attempts count: ADMIN_2FA_MAX_FAILED_PER_IP
 * (default 10) per IP per 15 minutes,
 * on top of the per-account lockout (5 wrong codes lock the account for 15 minutes).
 */
export const adminTwoFactorRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.ADMIN_2FA_MAX_FAILED_PER_IP,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req: Request, res: Response) => {
    void AuditService.record(prisma, {
      userRole: 'ANONYMOUS',
      action: 'ADMIN_2FA_RATE_LIMITED',
      entityType: 'User',
      entityId: 'unknown',
      details: { windowMinutes: 15, maxFailedAttempts: env.ADMIN_2FA_MAX_FAILED_PER_IP },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    }).catch(() => undefined);
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many authentication attempts. Please try again after 15 minutes.',
      },
    });
  },
});

/**
 * Step-up verification (polish batch 1, item 1): the IP limiter above already applies to this route, but an
 * attacker spreading attempts across many source IPs would never trip it while still hammering one admin
 * account. This second limiter is keyed strictly by the authenticated userId (the route always runs after
 * `authenticate`, so `req.user` is always present) and is chained alongside the IP limiter, not instead of it —
 * a request must pass BOTH to proceed. Only failed attempts count, matching the existing 2FA limiters, and the
 * 429 body is byte-for-byte the same shape they already return, so neither limiter reveals which one tripped.
 */
export const adminStepUpUserRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.ADMIN_STEP_UP_MAX_FAILED_PER_USER,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req: Request) => {
    const userId = (req as Request & { user?: { id: string } }).user?.id;
    return userId ? `user:${userId}` : ipKeyGenerator(req.ip || '127.0.0.1');
  },
  handler: (req: Request, res: Response) => {
    const userId = (req as Request & { user?: { id: string } }).user?.id ?? 'unknown';
    void AuditService.record(prisma, {
      userId: userId !== 'unknown' ? userId : undefined,
      userRole: 'ADMIN',
      action: 'ADMIN_STEP_UP_RATE_LIMITED',
      entityType: 'User',
      entityId: userId,
      details: {
        windowMinutes: 15,
        maxFailedAttempts: env.ADMIN_STEP_UP_MAX_FAILED_PER_USER,
        by: 'user',
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    }).catch(() => undefined);
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many authentication attempts. Please try again after 15 minutes.',
      },
    });
  },
});

/**
 * The public evaluator-application form accepts a file and sends an e-mail from an unauthenticated request, so it is
 * the easiest endpoint to abuse. Budget: APPLICATION_RATE_LIMIT_MAX submissions per address per hour (default 3).
 */
export const evaluatorApplicationRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: env.APPLICATION_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many applications from this address. Please try again later.',
      },
    });
  },
});

export const registerRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: env.NODE_ENV === 'test' ? 100 : 20, // Generous limit in test
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many registration requests. Please try again later.',
      },
    });
  },
});

export const refreshRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.REFRESH_RATE_LIMIT_MAX ?? (env.NODE_ENV === 'test' ? 100 : 60),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many session refresh requests. Please try again later.',
      },
    });
  },
});

export const verifyEmailRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.NODE_ENV === 'test' ? 100 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many email verification attempts. Please try again later.',
      },
    });
  },
});

export const resendVerificationRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 3, // 3 requests allowed per IP and email combination, 4th request blocked with 429
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    const ip = ipKeyGenerator(req.ip || '127.0.0.1');
    const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : '';
    return `${ip}:${email}`;
  },
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many verification resend requests. Please try again after 15 minutes.',
      },
    });
  },
});

export const forgotPasswordRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.NODE_ENV === 'test' ? 100 : 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many password reset requests. Please try again after 15 minutes.',
      },
    });
  },
});

export const resetPasswordRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.NODE_ENV === 'test' ? 100 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many password reset attempts. Please try again after 15 minutes.',
      },
    });
  },
});

export const evaluatorInviteRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.NODE_ENV === 'test' ? 100 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many evaluator invitation requests. Please try again later.',
      },
    });
  },
});

export const evaluatorAcceptRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.NODE_ENV === 'test' ? 100 : 15,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many evaluator acceptance attempts. Please try again later.',
      },
    });
  },
});

export const logoutRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.NODE_ENV === 'test' ? 100 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many logout requests. Please try again later.',
      },
    });
  },
});

export const recoveryRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.NODE_ENV === 'test' ? 100 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many recovery requests. Please try again later.',
      },
    });
  },
});

export const logoutAllRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.NODE_ENV === 'test' ? 100 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many session revocation requests. Please try again later.',
      },
    });
  },
});

interface LimiterOptions {
  windowMs: number;
  max: number;
  /** Generous ceiling used by the automated test-suite. */
  testMax?: number;
  message: string;
  keyByUser?: boolean;
}

/**
 * Builds a limiter returning the standard 429 error envelope. Authenticated routes may key by user id
 * (falling back to the client IP) so one noisy account cannot exhaust an office network's budget.
 */
function buildLimiter(options: LimiterOptions) {
  return rateLimit({
    windowMs: options.windowMs,
    max: env.NODE_ENV === 'test' ? (options.testMax ?? 10_000) : options.max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const userId = options.keyByUser
        ? (req as Request & { user?: { id: string } }).user?.id
        : undefined;
      return userId ? `user:${userId}` : ipKeyGenerator(req.ip || '127.0.0.1');
    },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        success: false,
        error: { code: 'TOO_MANY_REQUESTS', message: options.message },
      });
    },
  });
}

/** Global ceiling for the whole API surface (per client IP). */
export const apiRateLimiter = buildLimiter({
  windowMs: 60 * 1000,
  max: 600,
  message: 'Too many requests. Please slow down and try again shortly.',
});

/** File uploads are expensive (parsing, scanning, scrubbing): 20 per 15 minutes per user. */
export const uploadRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many upload attempts. Please try again later.',
  keyByUser: true,
});

/** Audit-log CSV exports are heavy reads of the whole trail: 10 per 15 minutes per administrator. */
export const auditExportRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many audit exports. Please try again later.',
  keyByUser: true,
});

/** Publishing without peer review is rare and consequential: 20 per 15 minutes per administrator. */
export const directPublishRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many direct publications. Please try again later.',
  keyByUser: true,
});

/** Authenticated document downloads: 120 per 15 minutes per user. */
export const downloadRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 120,
  message: 'Too many download requests. Please try again later.',
  keyByUser: true,
});

/** Public, unauthenticated archive browsing/search: 120 per minute per IP. */
export const publicArchiveRateLimiter = buildLimiter({
  windowMs: 60 * 1000,
  max: 120,
  message: 'Too many archive requests. Please try again shortly.',
});

/** Token-based public invitation responses: brute-force protection. */
export const invitationTokenRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many invitation requests. Please try again later.',
});

/** Polish batch 1, item 2: change password/e-mail for a signed-in user. Every attempt counts, not only failures. */
export const changePasswordRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  testMax: 10,
  message: 'Too many password change attempts. Please try again later.',
  keyByUser: true,
});

export const changeEmailRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  testMax: 10,
  message: 'Too many email change attempts. Please try again later.',
  keyByUser: true,
});

/** Public link-confirmation endpoint: keyed by IP only, since the caller is not signed in. */
export const confirmEmailChangeRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many email change confirmation attempts. Please try again later.',
});
