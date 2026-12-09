import { Request, Response, NextFunction } from 'express';
import { prisma } from '../db/client.js';

/**
 * Shared by the middleware below and by any service that must apply the SAME check inline (e.g.
 * change-password/change-email, polish batch 1 item 2: only admins ever have 2FA, so those routes check
 * this conditionally instead of mounting the middleware unconditionally for every role).
 */
export async function hasRecentStepUp(
  sessionId: string,
  maxAgeSeconds = 300,
  now: () => Date = () => new Date(),
): Promise<boolean> {
  const session = await prisma.userSession.findUnique({
    where: { id: sessionId },
    select: { stepUpVerifiedAt: true },
  });
  const verifiedAt = session?.stepUpVerifiedAt ?? null;
  return verifiedAt !== null && now().getTime() - verifiedAt.getTime() <= maxAgeSeconds * 1000;
}

/**
 * Recent-2FA step-up gate for sensitive admin actions (direct publish, unpublish, issue release/schedule,
 * conference publish/archive/delete, user deactivate, admin 2FA reset, archive settings). Placed after
 * `authenticate` (needs `req.user.sessionId`) and before any other middleware or handler for the route, so a
 * missing or stale step-up has no side effects whatsoever — nothing is validated, scanned or written first.
 *
 * `403 STEP_UP_REQUIRED` when the current session has never stepped up, or did so more than `maxAgeSeconds`
 * ago. An admin with no TOTP enrolled at all gets the same 403 here (this middleware has no way to tell
 * "never enrolled" from "never stepped up"); the distinguishing `TWO_FACTOR_NOT_ENROLLED` error surfaces when
 * the client calls `POST /auth/admin/step-up` itself, exactly as it does at ordinary sign-in.
 */
export function requireRecentStepUp(maxAgeSeconds = 300, now: () => Date = () => new Date()) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required.' },
      });
      return;
    }

    const freshEnough = await hasRecentStepUp(req.user.sessionId, maxAgeSeconds, now);

    if (!freshEnough) {
      res.status(403).json({
        success: false,
        error: {
          code: 'STEP_UP_REQUIRED',
          message: 'Please confirm your authenticator code to continue.',
        },
      });
      return;
    }

    next();
  };
}
