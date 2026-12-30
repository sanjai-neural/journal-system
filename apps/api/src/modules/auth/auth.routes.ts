import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { AuthController } from './auth.controller.js';
import { handlePhotoUpload } from '../../middlewares/file-upload.middleware.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorizeRole } from '../../middlewares/authorize-role.js';
import { validateCsrf } from '../../middlewares/csrf.middleware.js';
import {
  loginRateLimiter,
  adminLoginRateLimiter,
  adminTwoFactorRateLimiter,
  adminStepUpUserRateLimiter,
  registerRateLimiter,
  refreshRateLimiter,
  verifyEmailRateLimiter,
  resendVerificationRateLimiter,
  forgotPasswordRateLimiter,
  resetPasswordRateLimiter,
  evaluatorInviteRateLimiter,
  evaluatorAcceptRateLimiter,
  logoutRateLimiter,
  recoveryRateLimiter,
  logoutAllRateLimiter,
  changePasswordRateLimiter,
  changeEmailRateLimiter,
  confirmEmailChangeRateLimiter,
} from '../../middlewares/rate-limit.middleware.js';

export const authRouter = Router();

// Public Authentication Endpoints
authRouter.post('/register', registerRateLimiter, AuthController.register);
authRouter.post('/login', loginRateLimiter, AuthController.login);
authRouter.post('/admin/login', adminLoginRateLimiter, AuthController.adminLogin);
authRouter.post(
  '/admin/login/verify',
  adminTwoFactorRateLimiter,
  AuthController.adminVerifyTwoFactor,
);
authRouter.post(
  '/admin/2fa/enroll/start',
  adminTwoFactorRateLimiter,
  AuthController.adminStartEnrolment,
);
authRouter.post(
  '/admin/2fa/enroll/confirm',
  adminTwoFactorRateLimiter,
  AuthController.adminConfirmEnrolment,
);
// Recent-2FA step-up: unlike the routes above, this runs for an admin who is ALREADY signed in.
authRouter.post(
  '/admin/step-up',
  authenticate,
  authorizeRole(UserRole.ADMIN),
  validateCsrf,
  adminTwoFactorRateLimiter,
  adminStepUpUserRateLimiter,
  AuthController.adminStepUp,
);
authRouter.post('/refresh', refreshRateLimiter, validateCsrf, AuthController.refresh);
authRouter.post(
  '/refresh-recovery',
  recoveryRateLimiter,
  validateCsrf,
  AuthController.refreshRecovery,
);
authRouter.post(
  '/reconcile-cookie',
  refreshRateLimiter,
  validateCsrf,
  AuthController.reconcileCookie,
);
authRouter.post('/verify-email', verifyEmailRateLimiter, AuthController.verifyEmail);
authRouter.post(
  '/resend-verification',
  resendVerificationRateLimiter,
  AuthController.resendVerification,
);
authRouter.post('/forgot-password', forgotPasswordRateLimiter, AuthController.forgotPassword);
authRouter.post('/reset-password', resetPasswordRateLimiter, AuthController.resetPassword);

// Evaluator Invitation Acceptance (Public)
authRouter.post(
  '/evaluators/accept',
  evaluatorAcceptRateLimiter,
  handlePhotoUpload,
  AuthController.acceptEvaluatorInvitation,
);
authRouter.post(
  '/invitations/accept',
  evaluatorAcceptRateLimiter,
  handlePhotoUpload,
  AuthController.acceptEvaluatorInvitation,
);

// Session Termination Endpoints
// Dedicated Cookie-Authenticated Ordinary Logout (Prerequisite B-4)
authRouter.post('/logout', logoutRateLimiter, validateCsrf, AuthController.logout);

// Protected Authentication Endpoints
authRouter.post(
  '/logout-all',
  authenticate,
  validateCsrf,
  logoutAllRateLimiter,
  AuthController.logoutAll,
);
authRouter.get('/me', authenticate, AuthController.getMe);
authRouter.post(
  '/change-password',
  authenticate,
  validateCsrf,
  changePasswordRateLimiter,
  AuthController.changePassword,
);
authRouter.post(
  '/change-email',
  authenticate,
  validateCsrf,
  changeEmailRateLimiter,
  AuthController.requestEmailChange,
);
authRouter.post(
  '/confirm-email-change',
  confirmEmailChangeRateLimiter,
  AuthController.confirmEmailChange,
);

// Admin Evaluator Invitation Endpoints
authRouter.post(
  '/evaluators/invite',
  authenticate,
  authorizeRole(UserRole.ADMIN),
  validateCsrf,
  evaluatorInviteRateLimiter,
  AuthController.inviteEvaluator,
);
authRouter.post(
  '/evaluators/revoke',
  authenticate,
  authorizeRole(UserRole.ADMIN),
  validateCsrf,
  AuthController.revokeEvaluatorInvitation,
);
authRouter.get(
  '/evaluators/invitations',
  authenticate,
  authorizeRole(UserRole.ADMIN),
  AuthController.listEvaluatorInvitations,
);
authRouter.delete(
  '/evaluators/invitations/:id',
  authenticate,
  authorizeRole(UserRole.ADMIN),
  validateCsrf,
  AuthController.revokeEvaluatorInvitation,
);
