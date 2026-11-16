import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env.js';

/**
 * Validates Origin and Custom CSRF headers for cookie-authenticated endpoints.
 * Requires either matching trusted Origin/Referer or presence of custom header X-Requested-With.
 */
export function validateCsrf(req: Request, res: Response, next: NextFunction): void {
  // 1. Check custom anti-CSRF header first: browser cannot send custom headers cross-origin without preflight
  const customHeader = req.headers['x-requested-with'];
  if (customHeader) {
    return next();
  }

  // 2. Validate Origin if provided
  const origin = req.headers.origin;
  if (origin) {
    if (
      origin === env.CORS_ORIGIN ||
      origin === env.FRONTEND_URL ||
      (env.NODE_ENV === 'test' && (origin.includes('127.0.0.1') || origin.includes('localhost')))
    ) {
      return next();
    }
    res.status(403).json({
      success: false,
      error: {
        code: 'CSRF_VIOLATION',
        message: 'Request origin is not authorized.',
      },
    });
    return;
  }

  // 3. Fallback: URL-parsed Referer validation (for privacy-preserving browsers)
  const referer = req.headers.referer;
  if (referer) {
    try {
      const refererOrigin = new URL(referer).origin;
      if (
        refererOrigin === env.CORS_ORIGIN ||
        refererOrigin === env.FRONTEND_URL ||
        (env.NODE_ENV === 'test' &&
          (refererOrigin.includes('127.0.0.1') || refererOrigin.includes('localhost')))
      ) {
        return next();
      }
    } catch {
      // Malformed Referer
    }
    res.status(403).json({
      success: false,
      error: {
        code: 'CSRF_VIOLATION',
        message: 'Request referer is not authorized.',
      },
    });
    return;
  }

  // 4. For requests without Origin/Referer (non-browser clients, automated scripts):
  // Allow if Bearer token is attached
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    return next();
  }

  // Allow if Content-Type is application/json (cannot be submitted by simple HTML form without preflight)
  const contentType = req.headers['content-type'];
  if (contentType && contentType.includes('application/json')) {
    return next();
  }

  res.status(403).json({
    success: false,
    error: {
      code: 'CSRF_VIOLATION',
      message: 'Missing required anti-CSRF security header (X-Requested-With).',
    },
  });
}
