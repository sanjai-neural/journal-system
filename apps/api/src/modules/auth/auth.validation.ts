import { z } from 'zod';
import { sanitizedString } from '../../utils/sanitize.js';

export const passwordComplexitySchema = z
  .string({ required_error: 'Password is required' })
  .min(12, 'Password must be at least 12 characters long')
  .max(128, 'Password cannot exceed 128 characters')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number')
  .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character');

export const registerSchema = z
  .object({
    email: z
      .string({ required_error: 'Email is required' })
      .email('Invalid email address format')
      .max(255, 'Email cannot exceed 255 characters')
      .toLowerCase()
      .trim(),
    password: passwordComplexitySchema,
    salutation: z.string().max(20).optional(),
    firstName: z
      .string({ required_error: 'First name is required' })
      .min(1, 'First name cannot be empty')
      .max(100, 'First name cannot exceed 100 characters')
      .trim(),
    lastName: z
      .string({ required_error: 'Last name is required' })
      .min(1, 'Last name cannot be empty')
      .max(100, 'Last name cannot exceed 100 characters')
      .trim(),
    affiliation: z
      .string({ required_error: 'Affiliation is required' })
      .min(1, 'Affiliation cannot be empty')
      .max(255, 'Affiliation cannot exceed 255 characters')
      .trim(),
    department: z.string().max(255).optional(),
    country: z
      .string({ required_error: 'Country is required' })
      .min(1, 'Country cannot be empty')
      .max(100, 'Country cannot exceed 100 characters')
      .trim(),
    orcid: z
      .string()
      .max(19, 'Invalid ORCID format (e.g. 0000-0002-1825-0097)')
      .regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/, 'Invalid ORCID format (e.g. 0000-0002-1825-0097)')
      .optional()
      .or(z.literal('')),
    role: z
      .literal('AUTHOR', {
        errorMap: () => ({
          message: 'Public registration is strictly permitted for AUTHOR accounts only.',
        }),
      })
      .optional(),
  })
  .strict();

const loginCredentials = {
  email: z
    .string({ required_error: 'Email is required' })
    .email('Invalid email address format')
    .max(255, 'Email cannot exceed 255 characters')
    .toLowerCase()
    .trim(),
  password: z
    .string({ required_error: 'Password is required' })
    .min(1, 'Password is required')
    .max(128, 'Password cannot exceed 128 characters'),
};

/**
 * Author / evaluator sign-in. The caller names the portal it is signing in to; the account must hold exactly
 * that role or the request fails with the same generic error as a wrong password. Administrators never sign in
 * here (see adminLoginSchema), so `ADMIN` is deliberately not an accepted portal value.
 */
export const loginSchema = z
  .object({
    ...loginCredentials,
    portal: z.enum(['AUTHOR', 'EVALUATOR'], {
      required_error: 'Sign-in portal is required',
      invalid_type_error: 'Unknown sign-in portal',
    }),
  })
  .strict();

/** Administrator sign-in: its own endpoint, with stricter rate limits and audit entries. */
export const adminLoginSchema = z.object(loginCredentials).strict();

const challengeToken = z
  .string({ required_error: 'The sign-in step token is required.' })
  .min(20)
  .max(2000);
const authenticatorCode = z
  .string()
  .trim()
  .max(10, 'Enter the 6-digit code from your authenticator app.')
  .regex(/^\d{3} ?\d{3}$/, 'Enter the 6-digit code from your authenticator app.');

/** Second step of administrator sign-in: exactly one of an authenticator code or a recovery code. */
export const adminTwoFactorVerifySchema = z
  .object({
    challengeToken,
    code: authenticatorCode.optional(),
    recoveryCode: z.string().trim().min(8).max(32).optional(),
  })
  .strict()
  .refine((b) => Boolean(b.code) !== Boolean(b.recoveryCode), {
    message: 'Provide either an authenticator code or a recovery code.',
    path: ['code'],
  });

export const adminEnrolStartSchema = z
  .object({ challengeToken, enrolmentCode: z.string().trim().min(8).max(40) })
  .strict();

export const adminEnrolConfirmSchema = z
  .object({ challengeToken, code: authenticatorCode })
  .strict();

/** Recent-2FA step-up: re-proves a TOTP code for an already-authenticated admin session. No recovery code —
 * that path is for regaining access, not routine re-proof. */
export const adminStepUpSchema = z.object({ code: authenticatorCode }).strict();

export const verifyEmailSchema = z
  .object({
    token: z
      .string({ required_error: 'Verification token is required.' })
      .length(64, 'Invalid verification token format.')
      .regex(/^[a-f0-9]{64}$/i, 'Invalid verification token characters.'),
  })
  .strict();

export const resendVerificationSchema = z
  .object({
    email: z
      .string({ required_error: 'Email address is required.' })
      .email('Invalid email address format.')
      .max(255, 'Email cannot exceed 255 characters.')
      .toLowerCase()
      .trim(),
  })
  .strict();

export const inviteEvaluatorSchema = z
  .object({
    email: z
      .string({ required_error: 'Valid academic email address is required.' })
      .email('Invalid email address format')
      .max(255, 'Email cannot exceed 255 characters')
      .toLowerCase()
      .trim(),
    discipline: sanitizedString({
      min: 2,
      max: 100,
      minMessage: 'Discipline must be at least 2 characters.',
    })
      .optional()
      .default('General Science'),
    message: sanitizedString({ max: 1000 }).optional(),
  })
  .strict();

export const acceptEvaluatorInvitationSchema = z
  .object({
    token: z
      .string({ required_error: 'Invitation token is required.' })
      .length(64, 'Invitation token must be a 64-character hexadecimal string.')
      .regex(/^[a-f0-9]+$/i, 'Invalid invitation token characters.'),
    password: passwordComplexitySchema,
    salutation: z.string().max(20).optional(),
    firstName: z.string().min(1, 'First name is required.').max(100).trim(),
    lastName: z.string().min(1, 'Last name is required.').max(100).trim(),
    affiliation: z.string().min(2, 'Affiliation is required.').max(255).trim(),
    department: z.string().max(255).trim().optional(),
    country: z.string().min(2, 'Country is required.').max(100).trim(),
    // No schema default: when omitted the service falls back to the discipline the inviting editor recorded.
    discipline: z.string().min(2, 'Discipline is required.').max(100).trim().optional(),
    specializations: z.array(z.string().min(1).max(100)).max(20).optional().default([]),
  })
  .strict();

export const revokeEvaluatorInvitationSchema = z
  .object({
    invitationId: z
      .string({ required_error: 'Invitation ID is required.' })
      .max(36, 'Invalid invitation ID format.')
      .uuid('Invalid invitation ID format.'),
    reason: z.string().max(500, 'Reason cannot exceed 500 characters').optional(),
  })
  .strict();

export const forgotPasswordSchema = z
  .object({
    email: z
      .string({ required_error: 'Email address is required.' })
      .email('Invalid email address format.')
      .max(255, 'Email cannot exceed 255 characters.')
      .toLowerCase()
      .trim(),
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    token: z
      .string({ required_error: 'Password reset token is required.' })
      .length(64, 'Invalid reset token format.')
      .regex(/^[a-f0-9]{64}$/i, 'Invalid reset token characters.'),
    password: passwordComplexitySchema,
  })
  .strict();

export const reconcileCookieSchema = z
  .object({
    reconciliationToken: z
      .string({ required_error: 'Reconciliation token is required.' })
      .min(10, 'Invalid reconciliation token.')
      .max(2000, 'Invalid reconciliation token.'),
  })
  .strict();

/** Polish batch 1, item 2: change password for an already signed-in user. */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string({ required_error: 'Current password is required.' }).min(1).max(128),
    newPassword: passwordComplexitySchema,
  })
  .strict();

/** Requests a change of the signed-in user's own e-mail address. */
export const changeEmailSchema = z
  .object({
    currentPassword: z.string({ required_error: 'Current password is required.' }).min(1).max(128),
    newEmail: z
      .string({ required_error: 'New email address is required.' })
      .email('Invalid email address format.')
      .max(255, 'Email cannot exceed 255 characters.')
      .toLowerCase()
      .trim(),
  })
  .strict();

/** Completes an e-mail change: the single-use link sent to the NEW address. */
export const confirmEmailChangeSchema = z
  .object({
    token: z
      .string({ required_error: 'Verification token is required.' })
      .length(64, 'Invalid verification token format.')
      .regex(/^[a-f0-9]{64}$/i, 'Invalid verification token characters.'),
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type AdminLoginInput = z.infer<typeof adminLoginSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;
export type InviteEvaluatorInput = z.infer<typeof inviteEvaluatorSchema>;
export type AcceptEvaluatorInvitationInput = z.infer<typeof acceptEvaluatorInvitationSchema>;
export type RevokeEvaluatorInvitationInput = z.infer<typeof revokeEvaluatorInvitationSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ReconcileCookieInput = z.infer<typeof reconcileCookieSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type ChangeEmailInput = z.infer<typeof changeEmailSchema>;
export type ConfirmEmailChangeInput = z.infer<typeof confirmEmailChangeSchema>;
