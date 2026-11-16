import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from '../src/components/auth/ProtectedRoute.js';
import * as AuthContextModule from '../src/context/AuthContext.js';
import { UserRole } from '@journal/shared-types';

describe('ProtectedRoute Guard & Boundary Enforcement (Phase 3F)', () => {
  it('renders loading skeleton while auth state is initializing', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      authState: 'INITIALIZING',
      user: null,
      isAuthenticated: false,
      isLoading: true,
      isEmailVerified: false,
      role: null,
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
      logoutAll: vi.fn(),
      resendVerification: vi.fn(),
      clearSession: vi.fn(),
      refreshSession: vi.fn(),
    });

    render(
      <MemoryRouter>
        <ProtectedRoute>
          <div>Protected Content</div>
        </ProtectedRoute>
      </MemoryRouter>,
    );

    expect(screen.getByText(/Verifying editorial authorization/i)).toBeDefined();
    expect(screen.queryByText('Protected Content')).toBeNull();
  });

  it('redirects unauthenticated users to /login', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      authState: 'UNAUTHENTICATED',
      user: null,
      isAuthenticated: false,
      isLoading: false,
      isEmailVerified: false,
      role: null,
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
      logoutAll: vi.fn(),
      resendVerification: vi.fn(),
      clearSession: vi.fn(),
      refreshSession: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/author']}>
        <Routes>
          <Route
            path="/author"
            element={
              <ProtectedRoute>
                <div>Protected Author Page</div>
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<div>Sign In Screen</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Sign In Screen')).toBeDefined();
    expect(screen.queryByText('Protected Author Page')).toBeNull();
  });

  it('redirects users to /unauthorized when their role is not allowed', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      authState: 'AUTHENTICATED',
      user: {
        id: 'user-1',
        email: 'author@uni.edu',
        role: UserRole.AUTHOR,
        firstName: 'Author',
        lastName: 'Person',
        affiliation: 'Uni',
        country: 'UK',
        isEmailVerified: true,
        isActive: true,
        createdAt: new Date().toISOString(),
      },
      isAuthenticated: true,
      isLoading: false,
      isEmailVerified: true,
      role: UserRole.AUTHOR,
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
      logoutAll: vi.fn(),
      resendVerification: vi.fn(),
      clearSession: vi.fn(),
      refreshSession: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={[UserRole.ADMIN]}>
                <div>Editorial Studio Page</div>
              </ProtectedRoute>
            }
          />
          <Route path="/unauthorized" element={<div>Access Forbidden Screen</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Access Forbidden Screen')).toBeDefined();
    expect(screen.queryByText('Editorial Studio Page')).toBeNull();
  });

  it('renders unverified warning banner for authors with unverified emails', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      authState: 'AUTHENTICATED',
      user: {
        id: 'user-2',
        email: 'unverified@uni.edu',
        role: UserRole.AUTHOR,
        firstName: 'Unverified',
        lastName: 'Author',
        affiliation: 'Uni',
        country: 'US',
        isEmailVerified: false,
        isActive: true,
        createdAt: new Date().toISOString(),
      },
      isAuthenticated: true,
      isLoading: false,
      isEmailVerified: false,
      role: UserRole.AUTHOR,
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
      logoutAll: vi.fn(),
      resendVerification: vi.fn(),
      clearSession: vi.fn(),
      refreshSession: vi.fn(),
    });

    render(
      <MemoryRouter>
        <ProtectedRoute allowedRoles={[UserRole.AUTHOR]}>
          <div>Author Dashboard Content</div>
        </ProtectedRoute>
      </MemoryRouter>,
    );

    expect(screen.getByText(/Institutional email verification pending/i)).toBeDefined();
    expect(screen.getByText('Resend Verification Email')).toBeDefined();
    expect(screen.getByText('Author Dashboard Content')).toBeDefined();
  });
});

