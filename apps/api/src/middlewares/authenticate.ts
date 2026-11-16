import { Request, Response, NextFunction } from 'express';
import { UserRole } from '@prisma/client';
import { TokenService } from '../modules/auth/token.service.js';
import { SessionService } from '../modules/auth/session.service.js';
import { AuthRepository } from '../modules/auth/auth.repository.js';
import { AppError } from './error.middleware.js';
import { ErrorCode, HttpStatus } from '../constants/http.constants.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  sessionId: string;
  isEmailVerified: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

/**
 * Returns the authenticated user attached by `authenticate`, or fails with 401. Controllers use this instead of
 * assuming `req.user` exists, so a route that is ever mounted without the guard cannot run with an undefined actor.
 */
export function requireUser(req: Request): AuthenticatedUser {
  if (!req.user) {
    throw new AppError('Authentication required.', HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED);
  }
  return req.user;
}

/**
 * Authoritative authentication middleware.
 * Verifies JWT signature, expiration, audience/issuer, and cross-checks active database session state.
 */
export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication access token is required.',
      },
    });
    return;
  }

  const token = authHeader.substring(7).trim();

  let payload;
  try {
    payload = TokenService.verifyAccessToken(token);
  } catch (err: unknown) {
    const isExpired = err instanceof Error && err.name === 'TokenExpiredError';
    res.status(401).json({
      success: false,
      error: {
        code: isExpired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
        message: isExpired
          ? 'Access token has expired. Please refresh your session.'
          : 'Invalid or malformed access token.',
      },
    });
    return;
  }

  // Authoritative Database Cross-Validation: Check that session is unrevoked and active
  const isSessionValid = await SessionService.validateActiveSession(payload.sid, payload.sub);
  if (!isSessionValid) {
    res.status(401).json({
      success: false,
      error: {
        code: 'INVALID_SESSION',
        message: 'Session has been revoked, rotated, or expired.',
      },
    });
    return;
  }

  // Authoritative User Validation: Fetch current DB status and live role
  const liveUser = await AuthRepository.findUserById(payload.sub);
  if (!liveUser || !liveUser.isActive) {
    res.status(403).json({
      success: false,
      error: {
        code: 'ACCOUNT_DISABLED',
        message: 'User account has been deactivated or disabled.',
      },
    });
    return;
  }

  req.user = {
    id: liveUser.id,
    email: liveUser.email,
    role: liveUser.role,
    sessionId: payload.sid,
    isEmailVerified: liveUser.isEmailVerified,
  };

  next();
}
