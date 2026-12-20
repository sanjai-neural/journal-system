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

  it('offers the public nav (Home/Publications/Guidelines/About/Contact) and no administrator entry', () => {
    renderNavbar('/');
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(nav.querySelector('a[href="/archive"]')).not.toBeNull();
    expect(nav.querySelector('a[href="/guidelines"]')).not.toBeNull();
    expect(nav.querySelector('a[href="/about"]')).not.toBeNull();
    expect(nav.querySelector('a[href="/contact"]')).not.toBeNull();
    expect(document.querySelector('a[href^="/admin"]')).toBeNull();
    expect(screen.getByRole('link', { name: 'Submit manuscript' }).getAttribute('href')).toBe(
      '/author/register',
    );
  });

  it('offers a single Login link to the neutral sign-in chooser (no author/evaluator disclosure)', () => {
    renderNavbar('/');
    expect(screen.getByRole('link', { name: 'Login' }).getAttribute('href')).toBe('/login');
    expect(screen.queryByRole('link', { name: 'Author sign in' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Evaluator sign in' })).toBeNull();
    expect(screen.queryByRole('link', { name: /admin|editorial/i })).toBeNull();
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
      screen.queryByRole('link', { name: /submit manuscript|guidelines|about|archive/i }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /sign in|menu/i })).toBeNull();
    expect(screen.getByRole('link', { name: /Aasans Journal/ })).toBeDefined();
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
    expect(screen.queryByRole('link', { name: 'Submit manuscript' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Sign Out All' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(logoutAll).not.toHaveBeenCalled(); // nothing happens until the person confirms
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out All Devices' }));
    expect(logoutAll).toHaveBeenCalledTimes(1);
  });
});
