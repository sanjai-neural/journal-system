import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as AuthContextModule from '../src/context/AuthContext.js';
import { Navbar } from '../src/components/layout/Navbar.js';
import type { UserDto } from '@journal/shared-types';

const baseAuth = {
  authState: 'UNAUTHENTICATED' as const,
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

function renderNavbar(
  path: string,
  auth: Partial<typeof baseAuth> & { user?: UserDto | null } = {},
) {
  vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ ...baseAuth, ...auth });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Navbar />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Navbar', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('offers the three audiences and no administrator entry to the public', () => {
    renderNavbar('/');
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(nav.querySelector('a[href="/become-an-evaluator"]')).not.toBeNull();
    expect(nav.querySelector('a[href="/archive"]')).not.toBeNull();
    expect(document.querySelector('a[href^="/admin"]')).toBeNull();
    expect(screen.getByRole('link', { name: 'Submit a manuscript' }).getAttribute('href')).toBe(
      '/author/register',
    );
  });

  it('shows the sign-in choices in a disclosure that closes on Escape and returns focus to its button', () => {
    renderNavbar('/');
    const button = screen.getByRole('button', { name: /sign in/i });
    expect(button.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('link', { name: 'Author sign in' }).getAttribute('href')).toBe(
      '/author/login',
    );
    expect(screen.getByRole('link', { name: 'Evaluator sign in' }).getAttribute('href')).toBe(
      '/evaluator/login',
    );
    expect(screen.queryByRole('link', { name: /admin|editorial/i })).toBeNull();

    button.focus();
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link', { name: 'Author sign in' })).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('has a mobile menu button that reports its state to assistive technology', () => {
    renderNavbar('/');
    const toggle = screen.getByRole('button', { name: 'Open menu' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe('mobile-nav');

    fireEvent.click(toggle);
    const opened = screen.getByRole('button', { name: 'Close menu' });
    expect(opened.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById('mobile-nav')).not.toBeNull();

    fireEvent.keyDown(opened, { key: 'Escape' });
    expect(document.getElementById('mobile-nav')).toBeNull();
  });

  it('shows a bare header on the editorial sign-in page: no navigation, no register or apply links', () => {
    renderNavbar('/admin/login');
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(
      screen.queryByRole('link', { name: /submit a manuscript|evaluators|authors|archive/i }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /sign in|menu/i })).toBeNull();
    expect(
      screen.getByRole('link', { name: /Journal of Advanced Academic Research/ }),
    ).toBeDefined();
  });

  it('shows signed-in people their own portal, name and role — and a confirmed "sign out everywhere"', () => {
    const logoutAll = vi.fn().mockResolvedValue(undefined);
    renderNavbar('/author', {
      isAuthenticated: true,
      authState: 'AUTHENTICATED',
      user: author,
      role: 'AUTHOR',
      logoutAll,
    });
    expect(screen.getByRole('link', { name: 'Dashboard' }).getAttribute('href')).toBe('/author');
    expect(screen.getByRole('link', { name: 'Submissions' })).toBeDefined();
    expect(screen.getByText('Ada Lovelace')).toBeDefined();
    expect(screen.getByText('AUTHOR')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Submit a manuscript' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Sign Out All' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(logoutAll).not.toHaveBeenCalled(); // nothing happens until the person confirms
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out All Devices' }));
    expect(logoutAll).toHaveBeenCalledTimes(1);
  });
});
