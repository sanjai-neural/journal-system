import type {
  AcceptInvitationDto,
  AuthResponseData,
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
    // Administrators have their own endpoint (stricter limits, full audit); everyone else names their portal.
    const res =
      dto.portal === 'ADMIN'
        ? await apiRequest<AuthResponseData>('/api/v1/auth/admin/login', {
            method: 'POST',
            body: JSON.stringify({ email: dto.email, password: dto.password }),
          })
        : await apiRequest<AuthResponseData>('/api/v1/auth/login', {
            method: 'POST',
            body: JSON.stringify(dto),
          });
    return withUser(res.data);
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

  public static async acceptInvitation(dto: AcceptInvitationDto): Promise<AuthResponseData> {
    const res = await apiRequest<AuthResponseData>('/api/v1/auth/evaluators/accept', {
      method: 'POST',
      body: JSON.stringify(dto),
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
