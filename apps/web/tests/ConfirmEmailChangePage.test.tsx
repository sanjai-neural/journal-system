import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as AuthContextModule from '../src/context/AuthContext.js';
import { AuthService } from '../src/services/auth.service.js';
import { ApiClientError } from '../src/services/api-client.js';
import { ConfirmEmailChangePage } from '../src/pages/auth/ConfirmEmailChangePage.js';

const clearSession = vi.fn();
const baseAuth = {
  authState: 'UNAUTHENTICATED' as const,
  user: null,
  isAuthenticated: false,
  isLoading: false,
  isEmailVerified: false,
  role: null,
  login: vi.fn(),
  completeAdminSignIn: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  logoutAll: vi.fn(),
  resendVerification: vi.fn(),
  clearSession,
  refreshSession: vi.fn(),
  reloadUser: vi.fn(),
};

function renderAt(path: string) {
  vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue(baseAuth);
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ConfirmEmailChangePage />
    </MemoryRouter>,
  );
}

describe('ConfirmEmailChangePage (polish batch 1, item 2)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('confirms the token from the URL and clears any local session on success', async () => {
    const spy = vi
      .spyOn(AuthService, 'confirmEmailChange')
      .mockResolvedValue('Your email address has been changed.');
    renderAt('/confirm-email-change?token=' + 'a'.repeat(64));

    expect(await screen.findByText('Your email address has been changed.')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith({ token: 'a'.repeat(64) });
    expect(clearSession).toHaveBeenCalled();
  });

  it('shows an error without clearing the session when the link is invalid', async () => {
    vi.spyOn(AuthService, 'confirmEmailChange').mockRejectedValue(
      new ApiClientError(
        'This email change link is invalid, expired, or has already been used.',
        400,
        'INVALID_OR_EXPIRED_TOKEN',
      ),
    );
    renderAt('/confirm-email-change?token=' + 'b'.repeat(64));

    expect(
      await screen.findByText(
        'This email change link is invalid, expired, or has already been used.',
      ),
    ).toBeInTheDocument();
    expect(clearSession).not.toHaveBeenCalled();
  });

  it('shows an error when no token is present in the URL', async () => {
    renderAt('/confirm-email-change');
    expect(
      await screen.findByText('No confirmation token was found in the link.'),
    ).toBeInTheDocument();
  });
});
