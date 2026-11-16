import { Request, Response, NextFunction } from 'express';

/**
 * Middleware enforcing verified email status for sensitive actions (e.g., manuscript submission).
 */
export function requireVerifiedEmail(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required.',
      },
    });
    return;
  }

  if (!req.user.isEmailVerified) {
    res.status(403).json({
      success: false,
      error: {
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Email verification is required before performing this action.',
      },
    });
    return;
  }

  next();
}
