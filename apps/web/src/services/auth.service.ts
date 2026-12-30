import type {
  AdminEnrolmentStartDTO,
  AdminSignInChallengeDTO,
  AcceptInvitationDto,
  AuthResponseData,
  ChangeEmailDto,
  ChangePasswordDto,
  ConfirmEmailChangeDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterAuthorDto,
  ResendVerificationDto,
  ResetPasswordDto,
  UserDto,
  VerifyEmailDto,
  VerifyEmailResponseData,
} from '@journal/shared-types';
import { apiRequest } from './api-client.js';

type RawUser = Partial<UserDto> & {
  profile?: {
    salutation?: string | null;
    firstName?: string;
    lastName?: string;
    affiliation?: string;
    department?: string | null;
    country?: string;
    orcid?: string | null;
  } | null;
};

/**
 * The API nests personal details under `user.profile`; the UI works with a flat user. This tolerant reader accepts
 * either shape so names, affiliation and ORCID are always available to every portal (it previously rendered blanks).
 */
export function normalizeUser(raw: RawUser): UserDto {
  const p = raw.profile ?? {};
  return {
    id: raw.id ?? '',
    email: raw.email ?? '',
    role: raw.role as UserDto['role'],
    salutation: raw.salutation ?? p.salutation ?? null,
    firstName: raw.firstName ?? p.firstName ?? '',
    lastName: raw.lastName ?? p.lastName ?? '',
    affiliation: raw.affiliation ?? p.affiliation ?? '',
    department: raw.department ?? p.department ?? null,
    country: raw.country ?? p.country ?? '',
    orcid: raw.orcid ?? p.orcid ?? null,
    isEmailVerified: Boolean(raw.isEmailVerified),
    isActive: raw.isActive ?? true,
    createdAt: raw.createdAt ? String(raw.createdAt) : '',
  };
}

const withUser = <T extends { user: unknown }>(data: T): T => ({
  ...data,
  user: normalizeUser(data.user as RawUser),
});

export class AuthService {
  /**
   * Helper: Generates a cryptographically random 32-byte hex preimage R
   */
  public static generateRecoveryPreimage(): string {
    const array = new Uint8Array(32);
    if (typeof window !== 'undefined' && window.crypto) {
      window.crypto.getRandomValues(array);
    }
    return Array.from(array)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  /**
   * Helper: Computes SHA-256 hash of preimage R in browser
   */
  public static async computeRecoveryProofHash(preimageR: string): Promise<string> {
    if (typeof window === 'undefined' || !window.crypto || !window.crypto.subtle) {
      return '';
    }
    const encoder = new TextEncoder();
    const data = encoder.encode(preimageR);
    const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  public static async login(dto: LoginDto): Promise<AuthResponseData> {
    // Administrators sign in in two steps through AdminSignIn (adminLogin + adminVerify); this is author/evaluator only.
    const res = await apiRequest<AuthResponseData>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
    return withUser(res.data);
  }

  /** Administrator password step. A correct password yields a second step, never a session. */
  public static async adminLogin(
    email: string,
    password: string,
  ): Promise<AdminSignInChallengeDTO> {
    const res = await apiRequest<AdminSignInChallengeDTO>('/api/v1/auth/admin/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    return res.data;
  }

  /** Second step with an authenticator code or a recovery code; this is where the session is issued. */
  public static async adminVerify(
    challengeToken: string,
    factor: { code: string } | { recoveryCode: string },
  ): Promise<AuthResponseData> {
    const res = await apiRequest<AuthResponseData>('/api/v1/auth/admin/login/verify', {
      method: 'POST',
      body: JSON.stringify({ challengeToken, ...factor }),
    });
    return withUser(res.data);
  }

  public static async adminEnrolStart(
    challengeToken: string,
    enrolmentCode: string,
  ): Promise<AdminEnrolmentStartDTO> {
    const res = await apiRequest<AdminEnrolmentStartDTO>('/api/v1/auth/admin/2fa/enroll/start', {
      method: 'POST',
      body: JSON.stringify({ challengeToken, enrolmentCode }),
    });
    return res.data;
  }

  public static async adminEnrolConfirm(
    challengeToken: string,
    code: string,
  ): Promise<AuthResponseData & { recoveryCodes: string[] }> {
    const res = await apiRequest<AuthResponseData & { recoveryCodes: string[] }>(
      '/api/v1/auth/admin/2fa/enroll/confirm',
      { method: 'POST', body: JSON.stringify({ challengeToken, code }) },
    );
    return { ...withUser(res.data), recoveryCodes: res.data.recoveryCodes };
  }

  /** Recent-2FA step-up: re-proves a TOTP code for the admin's already-open session. */
  public static async adminStepUp(code: string): Promise<void> {
    await apiRequest('/api/v1/auth/admin/step-up', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  }

  public static async register(dto: RegisterAuthorDto): Promise<AuthResponseData> {
    const res = await apiRequest<AuthResponseData>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
    return withUser(res.data);
  }

  public static async refresh(recoveryProofHash?: string): Promise<AuthResponseData> {
    const res = await apiRequest<AuthResponseData>('/api/v1/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ recoveryProofHash }),
      headers: recoveryProofHash
        ? { 'X-Refresh-Recovery-Proof-Hash': recoveryProofHash }
        : undefined,
    });
    return withUser(res.data);
  }

  public static async refreshRecovery(recoveryProofR: string): Promise<{
    accessToken: string;
    reconciliationToken: string;
    user: UserDto;
  }> {
    const res = await apiRequest<{
      accessToken: string;
      reconciliationToken: string;
      user: UserDto;
    }>('/api/v1/auth/refresh-recovery', {
      method: 'POST',
      body: JSON.stringify({ recoveryProof: recoveryProofR }),
      headers: {
        'X-Recovery-Proof': recoveryProofR,
      },
    });
    return withUser(res.data);
  }

  public static async reconcileCookie(reconciliationToken: string): Promise<void> {
    await apiRequest('/api/v1/auth/reconcile-cookie', {
      method: 'POST',
      body: JSON.stringify({ reconciliationToken }),
    });
  }

  public static async logout(): Promise<void> {
    await apiRequest('/api/v1/auth/logout', {
      method: 'POST',
    });
  }

  public static async logoutAll(): Promise<void> {
    await apiRequest('/api/v1/auth/logout-all', {
      method: 'POST',
    });
  }

  public static async verifyEmail(dto: VerifyEmailDto): Promise<VerifyEmailResponseData> {
    const res = await apiRequest<VerifyEmailResponseData>('/api/v1/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
    return res.data;
  }

  public static async resendVerification(dto: ResendVerificationDto): Promise<void> {
    await apiRequest('/api/v1/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
  }

  public static async forgotPassword(dto: ForgotPasswordDto): Promise<void> {
    await apiRequest('/api/v1/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
  }

  public static async resetPassword(dto: ResetPasswordDto): Promise<void> {
    await apiRequest('/api/v1/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
  }

  /** Change password for the signed-in user (polish batch 1, item 2). Revokes every other session. */
  public static async changePassword(dto: ChangePasswordDto): Promise<string> {
    const res = await apiRequest<unknown>('/api/v1/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
    return res.message ?? 'Your password has been changed.';
  }

  /** Requests a change of the signed-in user's own e-mail address. */
  public static async requestEmailChange(dto: ChangeEmailDto): Promise<string> {
    const res = await apiRequest<unknown>('/api/v1/auth/change-email', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
    return res.message ?? 'If this address can be used, a verification link has been sent to it.';
  }

  /** Completes an e-mail change via the single-use link sent to the new address. */
  public static async confirmEmailChange(dto: ConfirmEmailChangeDto): Promise<string> {
    const res = await apiRequest<unknown>('/api/v1/auth/confirm-email-change', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
    return res.message ?? 'Your email address has been changed.';
  }

  public static async acceptInvitation(
    dto: AcceptInvitationDto,
    photo: File,
  ): Promise<AuthResponseData> {
    const form = new FormData();
    for (const [name, value] of Object.entries(dto)) {
      if (value !== undefined) form.append(name, String(value));
    }
    form.append('photo', photo);
    const res = await apiRequest<AuthResponseData>('/api/v1/auth/evaluators/accept', {
      method: 'POST',
      body: form,
    });
    return withUser(res.data);
  }

  public static async getMe(): Promise<UserDto> {
    const res = await apiRequest<{ user: UserDto }>('/api/v1/auth/me', {
      method: 'GET',
    });
    return normalizeUser(res.data.user);
  }
}
