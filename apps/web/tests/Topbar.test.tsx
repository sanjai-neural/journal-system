import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider, QueryClient } from '@tanstack/react-query';
import * as AuthContextModule from '../src/context/AuthContext.js';
import { Topbar } from '../src/components/layout/Topbar.js';
import type { UserDto } from '@journal/shared-types';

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

function renderTopbar(path: string, logoutAll = vi.fn().mockResolvedValue(undefined)) {
  vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
    user: author,
    logout: vi.fn().mockResolvedValue(undefined),
    logoutAll,
  } as never);
  const onOpenMenu = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Topbar onOpenMenu={onOpenMenu} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onOpenMenu };
}

describe('Topbar', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows the current section, the person’s name and role, and opens the drawer menu', () => {
    const { onOpenMenu } = renderTopbar('/author/papers');
    expect(screen.getByText('My Submissions')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(onOpenMenu).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Ada Lovelace/ }));
    expect(screen.getAllByText('Ada Lovelace').length).toBeGreaterThan(0);
    expect(screen.getAllByText('AUTHOR').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Account Security' }).getAttribute('href')).toBe(
      '/account-security',
    );
  });

  it('confirms before signing out of every device', async () => {
    const logoutAll = vi.fn().mockResolvedValue(undefined);
    renderTopbar('/author', logoutAll);
    fireEvent.click(screen.getByRole('button', { name: /Ada Lovelace/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out All' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(logoutAll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out All Devices' }));
    expect(logoutAll).toHaveBeenCalledTimes(1);
  });
});
