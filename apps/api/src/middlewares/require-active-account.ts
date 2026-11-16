import { Request, Response, NextFunction } from 'express';
import { AuthRepository } from '../modules/auth/auth.repository.js';

/**
 * Middleware ensuring the authenticated user's account is currently active.
 */
export async function requireActiveAccount(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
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

  const user = await AuthRepository.findUserById(req.user.id);
  if (!user || !user.isActive) {
    res.status(403).json({
      success: false,
      error: {
        code: 'ACCOUNT_DISABLED',
        message: 'User account has been deactivated or disabled.',
      },
    });
    return;
  }

  next();
}
