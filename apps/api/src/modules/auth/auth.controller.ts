import { Request, Response, NextFunction } from 'express';
import type { UploadRequest } from '../../middlewares/file-upload.middleware.js';
import { AuthService } from './auth.service.js';
import { TokenService } from './token.service.js';
import {
  registerSchema,
  loginSchema,
  adminLoginSchema,
  adminTwoFactorVerifySchema,
  adminEnrolStartSchema,
  adminEnrolConfirmSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  inviteEvaluatorSchema,
  acceptEvaluatorInvitationSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  reconcileCookieSchema,
  adminStepUpSchema,
  changePasswordSchema,
  changeEmailSchema,
  confirmEmailChangeSchema,
} from './auth.validation.js';
import {
  REFRESH_TOKEN_COOKIE_NAME,
  setRefreshTokenCookie,
  clearRefreshTokenCookie,
} from '../../utils/cookie.util.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { HttpStatus, ErrorCode } from '../../constants/http.constants.js';
import { requireUser } from '../../middlewares/authenticate.js';
import { TwoFactorService } from './two-factor/two-factor.service.js';

/** Services signal domain failures with a numeric `statusCode`; anything else is an unexpected error. */
function forwardError(next: NextFunction, error: unknown, fallbackCode: string): void {
  if (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { statusCode?: unknown }).statusCode === 'number'
  ) {
    const e = error as { message: string; statusCode: number; code?: string };
    return next(new AppError(e.message, e.statusCode, e.code || fallbackCode));
  }
  return next(error);
}

export class AuthController {
  /**
   * Public Author Registration
   * POST /api/v1/auth/register
   */
  public static async register(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const validatedInput = registerSchema.parse(req.body);

      const user = await AuthService.register(validatedInput, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      res.status(HttpStatus.CREATED).json({
        success: true,
        message:
          'Registration successful. Please verify your email address before submitting manuscripts.',
        data: {
          user,
        },
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.CONFLICT);
    }
  }

  /**
   * Universal Login
   * POST /api/v1/auth/login
   */
  public static async login(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const validatedInput = loginSchema.parse(req.body);

      const { accessToken, refreshToken, user } = await AuthService.login(validatedInput, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      // Securely set HttpOnly refresh token cookie
      setRefreshTokenCookie(res, refreshToken);

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Login successful.',
        data: {
          accessToken,
          user,
        },
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.UNAUTHORIZED);
    }
  }

  /**
   * Administrator Login (separate endpoint: stricter rate limits, every attempt audited)
   * POST /api/v1/auth/admin/login
   */
  /** Password step: returns the second step required, never a session. */
  public static async adminLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const validatedInput = adminLoginSchema.parse(req.body);
      const challenge = await AuthService.adminLogin(validatedInput, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.status(HttpStatus.OK).json({
        success: true,
        message:
          challenge.status === 'TWO_FACTOR_REQUIRED'
            ? 'Enter the code from your authenticator app.'
            : 'Set up two-factor authentication to continue.',
        data: challenge,
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.UNAUTHORIZED);
    }
  }

  /** Second step: an authenticator code or a recovery code. The session and refresh cookie are issued here. */
  public static async adminVerifyTwoFactor(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const input = adminTwoFactorVerifySchema.parse(req.body);
      const { accessToken, refreshToken, user, recoveryCodesRemaining } =
        await AuthService.adminVerifyTwoFactor(
          input.challengeToken,
          { code: input.code, recoveryCode: input.recoveryCode },
          { ipAddress: req.ip, userAgent: req.get('user-agent') },
        );
      setRefreshTokenCookie(res, refreshToken);
      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Login successful.',
        data: { accessToken, user, recoveryCodesRemaining },
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.UNAUTHORIZED);
    }
  }

  /** Enrolment, part 1: the password-proven caller presents the one-time enrolment code and receives the secret. */
  public static async adminStartEnrolment(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const input = adminEnrolStartSchema.parse(req.body);
      const data = await AuthService.adminStartEnrolment(
        input.challengeToken,
        input.enrolmentCode,
        {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      res.status(HttpStatus.OK).json({ success: true, data });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.UNAUTHORIZED);
    }
  }

  /** Enrolment, part 2: the first code proves the authenticator works; the session and recovery codes are issued. */
  public static async adminConfirmEnrolment(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const input = adminEnrolConfirmSchema.parse(req.body);
      const { accessToken, refreshToken, user, recoveryCodes } =
        await AuthService.adminConfirmEnrolment(input.challengeToken, input.code, {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        });
      setRefreshTokenCookie(res, refreshToken);
      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Two-factor authentication is on. Keep your recovery codes safe.',
        data: { accessToken, user, recoveryCodes },
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.UNAUTHORIZED);
    }
  }

  /**
   * Refresh Access Token & Rotate Refresh Cookie
   * POST /api/v1/auth/refresh
   */
  public static async refresh(req: Request, res: Response, next: NextFunction): Promise<void> {
    const rawRefreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE_NAME];

    if (!rawRefreshToken) {
      res.status(HttpStatus.UNAUTHORIZED).json({
        success: false,
        error: {
          code: ErrorCode.UNAUTHORIZED,
          message: 'Refresh token cookie is required.',
        },
      });
      return;
    }

    try {
      const recoveryProofHash =
        (req.headers['x-refresh-recovery-proof-hash'] as string) ||
        (req.headers['x-recovery-proof-hash'] as string) ||
        (req.body?.recoveryProofHash as string);

      const { accessToken, newRefreshToken, user } = await AuthService.refresh(
        rawRefreshToken,
        {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
        recoveryProofHash,
      );

      // Securely rotate HttpOnly refresh token cookie
      setRefreshTokenCookie(res, newRefreshToken);

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Session token refreshed successfully.',
        data: {
          accessToken,
          user,
        },
      });
    } catch (error: unknown) {
      // Clear cookie on refresh failure / replay breach
      clearRefreshTokenCookie(res);
      return forwardError(next, error, ErrorCode.UNAUTHORIZED);
    }
  }

  /**
   * Proposed Prerequisite B-3: Cookie-Free Idempotent Refresh Recovery
   * POST /api/v1/auth/refresh-recovery
   */
  public static async refreshRecovery(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const rawRefreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE_NAME];
      if (!rawRefreshToken) {
        throw new AppError(
          'Refresh token cookie is required.',
          HttpStatus.UNAUTHORIZED,
          ErrorCode.UNAUTHORIZED,
        );
      }

      const recoveryProofR =
        (req.headers['x-recovery-proof'] as string) ||
        (req.headers['x-refresh-recovery-preimage'] as string) ||
        (req.body?.recoveryProof as string);
      if (!recoveryProofR) {
        throw new AppError(
          'Missing recovery proof.',
          HttpStatus.UNAUTHORIZED,
          'TOKEN_REPLAY_DETECTED',
        );
      }

      const result = await AuthService.refreshRecovery(rawRefreshToken, recoveryProofR, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      // Cookie-Free Recovery: Set-Cookie: NO!
      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Session recovered successfully.',
        data: result,
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.UNAUTHORIZED);
    }
  }

  /**
   * Proposed Prerequisite B-3: Explicit Cookie Reconciliation
   * POST /api/v1/auth/reconcile-cookie
   */
  public static async reconcileCookie(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const validatedInput = reconcileCookieSchema.parse(req.body);

      const result = await AuthService.reconcileCookie(validatedInput.reconciliationToken);

      // Successor is STILL active lineage head -> Set-Cookie: YES
      setRefreshTokenCookie(res, result.successorRefreshToken);

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Cookie reconciled successfully.',
        data: {
          user: result.user,
        },
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.BAD_REQUEST);
    }
  }

  /**
   * Revoke Current Session & Clear Refresh Cookie
   * Dedicated Cookie-Authenticated Ordinary Logout (Prerequisite B-4)
   * POST /api/v1/auth/logout
   */
  public static async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawRefreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE_NAME];
      let sessionId = req.user?.sessionId;
      let userId = req.user?.id;

      if (
        !sessionId &&
        req.headers.authorization &&
        req.headers.authorization.startsWith('Bearer ')
      ) {
        try {
          const token = req.headers.authorization.split(' ')[1];
          const payload = TokenService.verifyAccessToken(token);
          sessionId = payload.sid;
          userId = payload.sub;
        } catch {
          // Token invalid or expired - proceed to clear cookie defensively
        }
      }

      if (rawRefreshToken) {
        await AuthService.logout(
          rawRefreshToken,
          userId,
          {
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
          },
          true,
        );
      } else if (sessionId && userId) {
        await AuthService.logout(
          sessionId,
          userId,
          {
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
          },
          false,
        );
      } else {
        throw new AppError(
          'Authentication required: Provide Bearer token or refresh cookie.',
          HttpStatus.UNAUTHORIZED,
          ErrorCode.UNAUTHORIZED,
        );
      }

      // Ensure refresh token cookie is always purged
      clearRefreshTokenCookie(res);

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Logged out successfully.',
      });
    } catch (error: unknown) {
      clearRefreshTokenCookie(res);
      next(error);
    }
  }

  /**
   * Get Current Authenticated User Profile
   * GET /api/v1/auth/me
   */
  public static async getMe(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = await AuthService.getCurrentUser(req.user!.id);

      res.status(HttpStatus.OK).json({
        success: true,
        data: {
          user,
        },
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.NOT_FOUND);
    }
  }

  /**
   * Verify Author Email Address
   * POST /api/v1/auth/verify-email
   */
  public static async verifyEmail(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const validatedInput = verifyEmailSchema.parse(req.body);

      const result = await AuthService.verifyEmail(validatedInput, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Email address successfully verified. You may now submit manuscripts.',
        data: result,
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.BAD_REQUEST);
    }
  }

  /**
   * Resend Email Verification Link
   * POST /api/v1/auth/resend-verification
   */
  public static async resendVerification(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const validatedInput = resendVerificationSchema.parse(req.body);

      const result = await AuthService.resendVerification(validatedInput, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      res.status(HttpStatus.OK).json({
        success: true,
        message: result.message,
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.BAD_REQUEST);
    }
  }

  /**
   * Admin Evaluator Invitation
   * POST /api/v1/auth/evaluators/invite
   */
  public static async inviteEvaluator(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const validatedInput = inviteEvaluatorSchema.parse(req.body);

      const result = await AuthService.inviteEvaluator(
        validatedInput,
        { id: req.user!.id, role: req.user!.role },
        {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      res.status(HttpStatus.CREATED).json({
        success: true,
        message: 'Reviewer invitation dispatched successfully.',
        data: result,
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.BAD_REQUEST);
    }
  }

  /**
   * Accept Evaluator Invitation
   * POST /api/v1/auth/evaluators/accept
   */
  public static async acceptEvaluatorInvitation(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const upload = (req as UploadRequest).upload!;
      const validatedInput = acceptEvaluatorInvitationSchema.parse(upload.fields);
      const photo = upload.files.photo;
      if (!photo) {
        throw new AppError(
          'A profile photo is required (JPG, PNG or WebP, up to 2 MB).',
          HttpStatus.BAD_REQUEST,
          ErrorCode.PHOTO_REQUIRED,
        );
      }

      const result = await AuthService.acceptEvaluatorInvitation(validatedInput, photo.buffer, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      res.status(HttpStatus.CREATED).json({
        success: true,
        message:
          'Reviewer account successfully activated. You may now log in to the Reviewer Portal.',
        data: result,
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.BAD_REQUEST);
    }
  }

  /**
   * Revoke Evaluator Invitation
   * POST /api/v1/auth/evaluators/revoke
   */
  public static async revokeEvaluatorInvitation(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      // Support both route params (:id) and JSON body ({ invitationId, reason })
      const invitationId = req.params.id || req.body.invitationId;
      const reason = req.body.reason;

      if (!invitationId) {
        throw new AppError('Invitation ID is required.', HttpStatus.BAD_REQUEST, 'BAD_REQUEST');
      }

      const result = await AuthService.revokeEvaluatorInvitation(
        invitationId,
        req.user!.id,
        reason,
        {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      res.status(HttpStatus.OK).json({
        success: true,
        message: result.message,
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.BAD_REQUEST);
    }
  }

  /**
   * List Evaluator Invitations
   * GET /api/v1/auth/evaluators/invitations
   */
  public static async listEvaluatorInvitations(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const { status, page, limit } = req.query;

      const result = await AuthService.listEvaluatorInvitations({
        status: typeof status === 'string' ? status : undefined,
        page: typeof page === 'string' ? parseInt(page, 10) : undefined,
        limit: typeof limit === 'string' ? parseInt(limit, 10) : undefined,
      });

      res.status(HttpStatus.OK).json({
        success: true,
        data: result,
      });
    } catch (error: unknown) {
      next(error);
    }
  }

  /**
   * Request Password Reset Link
   * POST /api/v1/auth/forgot-password
   */
  public static async forgotPassword(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const validatedInput = forgotPasswordSchema.parse(req.body);

      const result = await AuthService.forgotPassword(validatedInput, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      res.status(HttpStatus.OK).json({
        success: true,
        message: result.message,
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.BAD_REQUEST);
    }
  }

  /**
   * Reset Password Using Single-Use Token
   * POST /api/v1/auth/reset-password
   */
  public static async resetPassword(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const validatedInput = resetPasswordSchema.parse(req.body);

      const result = await AuthService.resetPassword(validatedInput, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      res.status(HttpStatus.OK).json({
        success: true,
        message: result.message,
      });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.BAD_REQUEST);
    }
  }

  /**
   * Universal Logout across all devices
   * POST /api/v1/auth/logout-all
   */
  public static async logoutAll(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AuthService.logoutAll(req.user!.id, req.user!.role, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      // Clear client refresh cookie
      clearRefreshTokenCookie(res);

      res.status(HttpStatus.OK).json({
        success: true,
        message: result.message,
      });
    } catch (error: unknown) {
      clearRefreshTokenCookie(res);
      next(error);
    }
  }

  /**
   * Change password for the signed-in user.
   * POST /api/v1/auth/change-password
   */
  public static async changePassword(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const input = changePasswordSchema.parse(req.body);
      const user = requireUser(req);
      const result = await AuthService.changePassword(user.id, user.sessionId, user.role, input, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.status(HttpStatus.OK).json({ success: true, message: result.message });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.BAD_REQUEST);
    }
  }

  /**
   * Requests a change of the signed-in user's own e-mail address.
   * POST /api/v1/auth/change-email
   */
  public static async requestEmailChange(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const input = changeEmailSchema.parse(req.body);
      const user = requireUser(req);
      const result = await AuthService.requestEmailChange(
        user.id,
        user.sessionId,
        user.role,
        input,
        { ipAddress: req.ip, userAgent: req.get('user-agent') },
      );
      res.status(HttpStatus.OK).json({ success: true, message: result.message });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.BAD_REQUEST);
    }
  }

  /**
   * Completes an e-mail change via the single-use link sent to the new address.
   * POST /api/v1/auth/confirm-email-change
   */
  public static async confirmEmailChange(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const input = confirmEmailChangeSchema.parse(req.body);
      const result = await AuthService.confirmEmailChange(input, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.status(HttpStatus.OK).json({ success: true, message: result.message });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.BAD_REQUEST);
    }
  }

  /**
   * Recent-2FA step-up: an already-authenticated admin re-proves a fresh TOTP code before a sensitive
   * action. POST /api/v1/auth/admin/step-up
   */
  public static async adminStepUp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const input = adminStepUpSchema.parse(req.body);
      const user = requireUser(req);
      await TwoFactorService.verifyStepUp(user.id, user.sessionId, input.code, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.status(HttpStatus.OK).json({ success: true, message: 'Confirmed.' });
    } catch (error: unknown) {
      return forwardError(next, error, ErrorCode.UNAUTHORIZED);
    }
  }
}
