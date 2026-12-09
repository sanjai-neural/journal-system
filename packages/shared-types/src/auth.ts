import { UserRole } from './enums.js';

/**
 * Sanitized User Profile exposed to Frontend
 */
export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  salutation?: string | null;
  firstName: string;
  lastName: string;
  affiliation: string;
  department?: string | null;
  country: string;
  orcid?: string | null;
  isEmailVerified: boolean;
  isActive: boolean;
  createdAt: string;
}

export type UserDto = AuthUser;

/**
 * Standard Authentication Response Payload
 */
export interface AuthResponseData {
  accessToken: string;
  user: AuthUser;
}

/**
 * Proposed B-3 Cookie-Free Recovery Response Payload
 */
export interface RefreshRecoveryResponseData {
  accessToken: string;
  reconciliationToken: string;
  user: AuthUser;
}

/**
 * Email Verification Response Payload
 */
export interface EmailVerificationResponseData {
  isEmailVerified: boolean;
  emailVerifiedAt: string;
}

/**
 * Public Author Registration Payload
 */
export interface RegisterAuthorDto {
  email: string;
  password: string;
  salutation?: string;
  firstName: string;
  lastName: string;
  affiliation: string;
  department?: string;
  country: string;
  orcid?: string;
  role?: 'AUTHOR';
}

/**
 * Universal Login Payload
 */
/** The sign-in portal an account is signing in to; the server only accepts an account that holds that exact role. */
export type PortalRole = 'AUTHOR' | 'EVALUATOR' | 'ADMIN';

export interface LoginDto {
  email: string;
  password: string;
  portal: PortalRole;
}

/**
 * Email Verification Submission Payload
 */
export interface VerifyEmailDto {
  token: string;
}

/**
 * Email Verification Result (POST /auth/verify-email). Verification never issues a session, so
 * the payload carries only the verification outcome — not a user object.
 */
export interface VerifyEmailResponseData {
  isEmailVerified: boolean;
  emailVerifiedAt: string;
}

/**
 * Resend Email Verification Payload
 */
export interface ResendVerificationDto {
  email: string;
}

/**
 * Password Recovery Request Payload
 */
export interface ForgotPasswordDto {
  email: string;
}

/**
 * Password Reset Submission Payload
 */
export interface ResetPasswordDto {
  token: string;
  password: string;
}

/**
 * Change Password Payload (signed-in user; polish batch 1, item 2)
 */
export interface ChangePasswordDto {
  currentPassword: string;
  newPassword: string;
}

/**
 * Change E-mail Request Payload (signed-in user; polish batch 1, item 2)
 */
export interface ChangeEmailDto {
  currentPassword: string;
  newEmail: string;
}

/**
 * Change E-mail Confirmation Payload (public, single-use link)
 */
export interface ConfirmEmailChangeDto {
  token: string;
}

/**
 * Evaluator Invitation Acceptance Payload
 */
export interface AcceptInvitationDto {
  token: string;
  password: string;
  salutation?: string;
  firstName: string;
  lastName: string;
  affiliation: string;
  department?: string;
  country: string;
  discipline?: string;
  specializations?: string[];
  orcid?: string;
}

/**
 * Proposed B-3 Cookie Reconciliation Payload
 */
export interface ReconcileCookieDto {
  reconciliationToken: string;
}

/**
 * Formal Authentication State Machine States (Revision 3.0 Baseline)
 */
export type AuthState =
  | 'INITIALIZING'
  | 'AUTHENTICATED'
  | 'UNAUTHENTICATED'
  | 'SESSION_EXPIRED'
  | 'SESSION_UNCERTAIN'
  | 'REFRESHING'
  | 'LOGOUT_PENDING'
  | 'LOGOUT_UNCONFIRMED'
  | 'ACCOUNT_DISABLED';

/**
 * Sanitized Cross-Tab Synchronization Event Types
 */
export type AuthEventType =
  'REFRESH_SUCCESS' | 'REFRESH_FAILURE' | 'USER_LOGOUT' | 'USER_LOGOUT_ALL';

/**
 * Sanitized BroadcastChannel Message
 * ZERO secrets (no tokens, preimages, or passwords)
 */
export interface AuthSyncMessage {
  type: AuthEventType;
  generationId?: number;
  timestamp: number;
  reason?: string;
}

/** What a password alone earns an administrator: a second step, never a session. */
export type AdminSignInStage = 'TWO_FACTOR_REQUIRED' | 'ENROLLMENT_REQUIRED';

export interface AdminSignInChallengeDTO {
  status: AdminSignInStage;
  /** Short-lived token for the second step. It cannot be used as an access token. */
  challengeToken: string;
}

export interface AdminTwoFactorStatusDTO {
  status: 'AWAITING_ENROLMENT' | 'PENDING_CONFIRMATION' | 'ACTIVE';
  enrolledAt: string | null;
  recoveryCodesRemaining: number;
}

export interface AdminEnrolmentStartDTO {
  /** Base32 secret to type into an authenticator app. */
  secret: string;
  /** otpauth:// URI for a QR code. */
  otpauthUri: string;
}

// ---- Administrator user management -------------------------------------------------------------------------------
export interface AdminUserListItemDTO {
  id: string;
  name: string;
  email: string;
  role: 'AUTHOR' | 'EVALUATOR' | 'ADMIN';
  isActive: boolean;
  isEmailVerified: boolean;
  affiliation: string | null;
  createdAt: string;
  /** Administrators only: where their two-factor setup stands. */
  twoFactor: 'AWAITING_ENROLMENT' | 'PENDING_CONFIRMATION' | 'ACTIVE' | null;
  /** Deactivated evaluators only: review slots they left empty that still need a replacement. */
  pendingReplacements: number | null;
}

export interface UserStatusChangePayload {
  /** Why (shown in the audit trail). Required to deactivate. */
  reason: string;
}

/** A review slot an evaluator left empty (by being deactivated, or otherwise cancelled) that still needs someone. */
export interface VacatedSlotDTO {
  assignmentId: string;
  paperId: string;
  paperCode: string;
  paperTitle: string;
  paperStatus: string;
  roundNumber: number;
  slotNumber: number;
  cancelledAt: string;
  /** True when the existing replace flow can fill the slot now (paper in an assignable state, slot still empty). */
  canReplace: boolean;
}

export interface UserStatusChangeResultDTO {
  userId: string;
  isActive: boolean;
  sessionsRevoked: number;
  /** Deactivating an evaluator cancels their open assignments; these are the slots now waiting for a replacement. */
  vacatedSlots: VacatedSlotDTO[];
}

export interface TwoFactorResetResultDTO {
  /** One-time code the target administrator needs, with their password, to enrol again. Shown once; hand it over out of band. */
  enrolmentCode: string;
  expiresAt: string;
  sessionsRevoked: number;
}

export interface RegenerateRecoveryCodesPayload {
  /** A current authenticator code. */
  code: string;
}
