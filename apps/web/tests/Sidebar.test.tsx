import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as AuthContextModule from '../src/context/AuthContext.js';
import { adminApi } from '../src/services/admin.api.js';
import { applicationsApi } from '../src/services/applications.api.js';
import { Sidebar } from '../src/components/layout/Sidebar.js';

const show = (path: string, role: 'ADMIN' | 'AUTHOR') => {
  vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ user: { role } } as never);
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <Sidebar open={false} onClose={() => undefined} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe('the admin menu', () => {
  const counts = { new: 3, reviewing: 1, reviewSubmitted: 0, all: 12 };
  const arrange = () => {
    vi.spyOn(applicationsApi, 'queue').mockResolvedValue({ data: { counts: {} } } as never);
    return vi.spyOn(adminApi, 'stageCounts').mockResolvedValue(counts);
  };
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('groups the four pages under "Submissions", each with its live total, from one request', async () => {
    const request = arrange();
    show('/admin/papers/reviewing', 'ADMIN');
    const group = screen.getByRole('group', { name: 'Submissions' });
    await waitFor(() =>
      expect(
        within(group)
          .getAllByRole('link')
          .map((a) => a.textContent),
      ).toEqual([
        'New submissions3 papers',
        'Reviewing1 paper',
        'Review submitted0 papers',
        'All papers12 papers',
      ]),
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['/admin/papers', 'New submissions'],
    ['/admin/papers/reviewing', 'Reviewing'],
    ['/admin/papers/review-submitted', 'Review submitted'],
    ['/admin/papers/all', 'All papers'],
  ])('on %s marks only "%s" as the current page', (path, name) => {
    arrange();
    show(path, 'ADMIN');
    const current = screen
      .getAllByRole('link')
      .filter((a) => a.getAttribute('aria-current') === 'page');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent(name);
  });

  it('on one paper’s own page marks the group, not one of the four lists', () => {
    arrange();
    show('/admin/papers/0f3c', 'ADMIN');
    expect(
      screen.getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'page'),
    ).toEqual([]);
    expect(screen.getByText('Submissions').closest('p')).toHaveAttribute('data-group-active');
  });

  it('is organised into Overview, Editorial, Publishing, Management and System sections', () => {
    arrange();
    show('/admin', 'ADMIN');
    expect(
      ['Overview', 'Editorial', 'Publishing', 'Management', 'System'].every(
        (label) => screen.getByText(label) !== null,
      ),
    ).toBe(true);
  });

  it('never asks for the totals for other roles', () => {
    const request = arrange();
    show('/author', 'AUTHOR');
    expect(screen.queryByRole('group', { name: 'Submissions' })).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });
});
