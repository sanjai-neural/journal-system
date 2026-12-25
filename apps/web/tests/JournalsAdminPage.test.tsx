import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { JournalDetailDTO, JournalListItemDTO } from '@journal/shared-types';
import { journalsAdminApi } from '../src/services/journals-admin.api.js';
import { ToastProvider } from '../src/components/ui/Toast.js';
import { JournalsListPage } from '../src/pages/admin/JournalsListPage.js';
import { JournalBuilderPage } from '../src/pages/admin/journals/JournalBuilderPage.js';

const show = (element: React.ReactElement, path = '/admin/journals') =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/admin/journals" element={<JournalsListPage />} />
            <Route path="/admin/journals/:journalId" element={element} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );

const LIST: JournalListItemDTO[] = [
  {
    id: 'default-id',
    slug: 'journal',
    name: 'Journal of Advanced Academic Research',
    shortName: 'JRN',
    status: 'ACTIVE',
    isDefault: true,
    volumeCount: 3,
    paperCount: 20,
  },
];

const DETAIL: JournalDetailDTO = {
  id: 'default-id',
  slug: 'journal',
  name: 'Journal of Advanced Academic Research',
  shortName: 'JRN',
  printIssn: null,
  onlineIssn: null,
  publisher: null,
  doiPrefix: null,
  publicationFrequency: null,
  issuesPerVolumeHint: null,
  licenseName: null,
  licenseUrl: null,
  contactEmail: null,
  publicationFeeInr: null,
  status: 'ACTIVE',
  version: 1,
  isDefault: true,
  canDelete: false,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  subjectCategories: [],
};

describe('Admin journals: list and builder pages (chunk 3)', () => {
  beforeEach(() => {
    vi.spyOn(journalsAdminApi, 'list').mockResolvedValue(LIST);
    vi.spyOn(journalsAdminApi, 'get').mockResolvedValue(DETAIL);
    vi.spyOn(journalsAdminApi, 'subjectCategories').mockResolvedValue([
      { id: 'cat-1', name: 'Computer Science', displayOrder: 1, isActive: true, paperCount: 2 },
    ]);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('lists journals, marking the default one', async () => {
    show(<JournalBuilderPage />, '/admin/journals');
    expect(await screen.findByText('Journal of Advanced Academic Research')).toBeInTheDocument();
    expect(screen.getByText(/· default/)).toBeInTheDocument();
  });

  it('opens the create-journal modal and submits the three required fields', async () => {
    const create = vi.spyOn(journalsAdminApi, 'create').mockResolvedValue(DETAIL);
    show(<JournalBuilderPage />, '/admin/journals');
    await screen.findByText('Journal of Advanced Academic Research');

    fireEvent.click(screen.getByRole('button', { name: 'New journal' }));
    fireEvent.change(await screen.findByLabelText(/^Name/), {
      target: { value: 'Journal of Careful Results' },
    });
    fireEvent.change(screen.getByLabelText(/^Short name/), { target: { value: 'JCR' } });
    fireEvent.change(screen.getByLabelText(/^URL slug/), {
      target: { value: 'journal-of-careful-results' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        slug: 'journal-of-careful-results',
        name: 'Journal of Careful Results',
        shortName: 'JCR',
      }),
    );
  });

  it("shows one journal's details and its subject categories", async () => {
    show(<JournalBuilderPage />, '/admin/journals/default-id');
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      'Journal of Advanced Academic Research',
    );
    expect(await screen.findByText('Computer Science')).toBeInTheDocument();
    // the default journal's delete action is never offered
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });
});
