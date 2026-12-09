import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as AuthContextModule from '../src/context/AuthContext.js';
import { AuthService } from '../src/services/auth.service.js';
import { ApiClientError } from '../src/services/api-client.js';
import { AccountSecurityPage } from '../src/pages/AccountSecurityPage.js';
import type { UserDto } from '@journal/shared-types';

const baseAuth = {
  authState: 'AUTHENTICATED' as const,
  user: null,
  isAuthenticated: true,
  isLoading: false,
  isEmailVerified: true,
  role: 'AUTHOR' as const,
  login: vi.fn(),
  completeAdminSignIn: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  logoutAll: vi.fn(),
  resendVerification: vi.fn(),
  clearSession: vi.fn(),
  refreshSession: vi.fn(),
  reloadUser: vi.fn(),
};

const author: UserDto = {
  id: 'u1',
  email: 'ada@example.test',
  role: 'AUTHOR',
  firstName: 'Ada',
  lastName: 'Lovelace',
  salutation: null,
  affiliation: 'Analytical Engine Institute',
  department: null,
  country: 'UK',
  orcid: null,
  isEmailVerified: true,
  isActive: true,
  createdAt: '',
};

function renderPage() {
  vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ ...baseAuth, user: author });
  return render(<AccountSecurityPage />);
}

/** The page has two "Current password" fields (one per card); the password-change one is first. */
const currentPasswordField = (which: 'password-card' | 'email-card') =>
  screen.getAllByLabelText(/^Current password/)[which === 'password-card' ? 0 : 1];

describe('AccountSecurityPage (polish batch 1, item 2)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('submits a password change and shows the success message', async () => {
    const spy = vi
      .spyOn(AuthService, 'changePassword')
      .mockResolvedValue('Your password has been changed.');
    renderPage();

    fireEvent.change(currentPasswordField('password-card'), {
      target: { value: 'OldPassw0rd!#2026' },
    });
    fireEvent.change(screen.getByLabelText(/^New password/), {
      target: { value: 'Br4nd!NewPassw0rd#2026' },
    });
    fireEvent.change(screen.getByLabelText(/^Confirm new password/), {
      target: { value: 'Br4nd!NewPassw0rd#2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Change password/ }));

    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith({
        currentPassword: 'OldPassw0rd!#2026',
        newPassword: 'Br4nd!NewPassw0rd#2026',
      }),
    );
    expect(await screen.findByText('Your password has been changed.')).toBeInTheDocument();
  });

  it('refuses to submit when the confirmation does not match, without calling the API', () => {
    const spy = vi.spyOn(AuthService, 'changePassword');
    renderPage();

    fireEvent.change(currentPasswordField('password-card'), {
      target: { value: 'OldPassw0rd!#2026' },
    });
    fireEvent.change(screen.getByLabelText(/^New password/), {
      target: { value: 'Br4nd!NewPassw0rd#2026' },
    });
    fireEvent.change(screen.getByLabelText(/^Confirm new password/), {
      target: { value: 'SomethingElse#2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Change password/ }));

    expect(screen.getByRole('alert')).toHaveTextContent('do not match');
    expect(spy).not.toHaveBeenCalled();
  });

  it('shows the server-provided error message for a wrong current password', async () => {
    vi.spyOn(AuthService, 'changePassword').mockRejectedValue(
      new ApiClientError('Current password is incorrect.', 401, 'INVALID_CURRENT_PASSWORD'),
    );
    renderPage();

    fireEvent.change(currentPasswordField('password-card'), {
      target: { value: 'wrong' },
    });
    fireEvent.change(screen.getByLabelText(/^New password/), {
      target: { value: 'Br4nd!NewPassw0rd#2026' },
    });
    fireEvent.change(screen.getByLabelText(/^Confirm new password/), {
      target: { value: 'Br4nd!NewPassw0rd#2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Change password/ }));

    expect(await screen.findByText('Current password is incorrect.')).toBeInTheDocument();
  });

  it('requests an email change and shows the generic success message, without revealing anything about the address', async () => {
    const spy = vi
      .spyOn(AuthService, 'requestEmailChange')
      .mockResolvedValue('If this address can be used, a verification link has been sent to it.');
    renderPage();

    fireEvent.change(currentPasswordField('email-card'), {
      target: { value: 'OldPassw0rd!#2026' },
    });
    fireEvent.change(screen.getByLabelText(/^New email address/), {
      target: { value: 'new-address@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send verification link/ }));

    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith({
        currentPassword: 'OldPassw0rd!#2026',
        newEmail: 'new-address@example.test',
      }),
    );
    expect(
      await screen.findByText(
        'If this address can be used, a verification link has been sent to it.',
      ),
    ).toBeInTheDocument();
  });
});
