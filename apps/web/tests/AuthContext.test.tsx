import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { AuthProvider, useAuth } from '../src/context/AuthContext.js';
import { AuthService } from '../src/services/auth.service.js';
import { getAccessToken } from '../src/services/api-client.js';
import { tabSyncService } from '../src/services/tab-sync.service.js';
import { UserRole } from '@journal/shared-types';

describe('AuthContext & In-Memory Token Security (Phase 3F)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('guarantees zero access token persistence in localStorage or sessionStorage upon login', async () => {
    const mockUser = {
      id: 'author-uuid-1',
      email: 'ada@oxford.ac.uk',
      role: UserRole.AUTHOR,
      firstName: 'Ada',
      lastName: 'Lovelace',
      affiliation: 'Oxford',
      country: 'UK',
      isEmailVerified: true,
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    vi.spyOn(AuthService, 'refresh').mockRejectedValue(new Error('No cookie'));
    vi.spyOn(AuthService, 'login').mockResolvedValue({
      accessToken: 'in-memory-super-secret-jwt-token',
      user: mockUser,
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <AuthProvider>{children}</AuthProvider>
    );

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await result.current.login({
        email: 'ada@oxford.ac.uk',
        password: 'ValidPassword123!#',
        portal: 'AUTHOR',
      });
    });

    // 1. In-memory token is populated
    expect(getAccessToken()).toBe('in-memory-super-secret-jwt-token');
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user?.email).toBe('ada@oxford.ac.uk');

    // 2. Strict XSS mitigation: ZERO token leakage in localStorage or sessionStorage
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('accessToken')).toBeNull();
    expect(localStorage.getItem('jwt')).toBeNull();
    expect(sessionStorage.getItem('token')).toBeNull();
    expect(sessionStorage.getItem('accessToken')).toBeNull();
  });

  it('clears in-memory token and resets state upon logout', async () => {
    vi.spyOn(AuthService, 'refresh').mockRejectedValue(new Error('No cookie'));
    vi.spyOn(AuthService, 'logout').mockResolvedValue();

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <AuthProvider>{children}</AuthProvider>
    );

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await result.current.logout();
    });

    expect(getAccessToken()).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
    expect(result.current.authState).toBe('UNAUTHENTICATED');
  });

  it('clears local state immediately when peer tab broadcasts USER_LOGOUT', async () => {
    vi.spyOn(AuthService, 'refresh').mockRejectedValue(new Error('No cookie'));

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <AuthProvider>{children}</AuthProvider>
    );

    const { result } = renderHook(() => useAuth(), { wrapper });

    // Simulate peer tab broadcasting USER_LOGOUT over tabSyncService
    act(() => {
      (tabSyncService as any).notifyListeners({
        type: 'USER_LOGOUT',
        timestamp: Date.now(),
      });
    });

    expect(getAccessToken()).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.authState).toBe('UNAUTHENTICATED');
  });
});
