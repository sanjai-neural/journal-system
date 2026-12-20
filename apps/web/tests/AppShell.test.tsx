import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as AuthContextModule from '../src/context/AuthContext.js';
import { AppShell } from '../src/components/layout/AppShell.js';
import type { UserDto } from '@journal/shared-types';

const author: UserDto = {
  id: 'u1',
  email: 'ada@example.test',
  role: 'AUTHOR',
  firstName: 'Ada',
  lastName: 'Lovelace',
  salutation: null,
  affiliation: null,
  department: null,
  country: 'UK',
  orcid: null,
  isEmailVerified: true,
  isActive: true,
  createdAt: '',
};

const renderShell = (initialPath: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[initialPath]}>
        <AppShell>
          <p>page content</p>
        </AppShell>
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('AppShell', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows the signed-in portal shell and opens/closes its mobile drawer', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      isAuthenticated: true,
      user: author,
      logout: vi.fn(),
      logoutAll: vi.fn(),
    } as never);
    renderShell('/author');

    expect(screen.queryByRole('dialog', { name: 'Portal navigation' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(screen.getByRole('dialog', { name: 'Portal navigation' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(screen.queryByRole('dialog', { name: 'Portal navigation' })).toBeNull();
  });

  it('never remounts the page when auth status resolves after it, so a page mid-flight keeps its state', () => {
    const useAuthSpy = vi.spyOn(AuthContextModule, 'useAuth');
    useAuthSpy.mockReturnValue({ isAuthenticated: false } as never);
    const { rerender } = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/verify-email']}>
          <AppShell>
            <PageWithMountCount />
          </AppShell>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText('mounted 1 time(s)')).toBeInTheDocument();

    // auth resolves to signed-in after the page has already mounted and started its own work
    useAuthSpy.mockReturnValue({ isAuthenticated: true, user: author } as never);
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/verify-email']}>
          <AppShell>
            <PageWithMountCount />
          </AppShell>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText('mounted 1 time(s)')).toBeInTheDocument();
  });
});

let mountCount = 0;
const PageWithMountCount: React.FC = () => {
  const countRef = React.useRef<number | null>(null);
  if (countRef.current === null) {
    mountCount += 1;
    countRef.current = mountCount;
  }
  return <p>mounted {mountCount} time(s)</p>;
};
