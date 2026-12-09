import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import * as AuthContextModule from '../src/context/AuthContext.js';
import { AuthorLoginPage } from '../src/pages/auth/AuthorLoginPage.js';
import { AdminLoginPage } from '../src/pages/auth/AdminLoginPage.js';

/**
 * Security review (area F): react-router carries an open-redirect advisory (a malicious `to` can send the
 * browser to another origin). This app's own sign-in pages build their post-login target from
 * `location.state.from.pathname`, which is never attacker-suppliable through a URL (it is only ever set by
 * in-app navigation), but the page still runs it through an explicit allow-list — the target must equal the
 * user's own portal home or start with it — before passing it to `navigate()`. This locks that allow-list in.
 */
const arrange = (Page: React.FC, from: string, role: 'AUTHOR' | 'ADMIN') => {
  vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
    isAuthenticated: true,
    user: { role },
    login: vi.fn(),
    completeAdminSignIn: vi.fn(),
  } as never);

  return render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: role === 'ADMIN' ? '/admin/login' : '/author/login',
          state: { from: { pathname: from } },
        },
      ]}
    >
      <Routes>
        <Route path="/admin/login" element={<Page />} />
        <Route path="/author/login" element={<Page />} />
        <Route path="/admin" element={<p>admin home</p>} />
        <Route path="/author" element={<p>author home</p>} />
        <Route path="/author/papers/:id" element={<p>author paper detail</p>} />
      </Routes>
    </MemoryRouter>,
  );
};

describe("post-login redirect never leaves the signed-in user's own portal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('AuthorLoginPage ignores a cross-origin-looking "from" and lands on /author', async () => {
    arrange(AuthorLoginPage, '//evil.example.com', 'AUTHOR');
    await waitFor(() => expect(screen.getByText('author home')).toBeInTheDocument());
  });

  it('AuthorLoginPage ignores a "from" outside its own portal and lands on /author', async () => {
    arrange(AuthorLoginPage, '/admin/papers', 'AUTHOR');
    await waitFor(() => expect(screen.getByText('author home')).toBeInTheDocument());
  });

  it('AuthorLoginPage follows a "from" that is genuinely inside /author', async () => {
    arrange(AuthorLoginPage, '/author/papers/123', 'AUTHOR');
    await waitFor(() => expect(screen.getByText('author paper detail')).toBeInTheDocument());
  });

  it('AdminLoginPage ignores a cross-origin-looking "from" and lands on /admin', async () => {
    arrange(AdminLoginPage, 'https://evil.example.com', 'ADMIN');
    await waitFor(() => expect(screen.getByText('admin home')).toBeInTheDocument());
  });
});
