import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PublicJournalSummaryDTO } from '@journal/shared-types';
import { journalsApi } from '../src/services/journals.api.js';
import { JournalsListPage } from '../src/pages/public/JournalsListPage.js';

const show = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <JournalsListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const JOURNALS: PublicJournalSummaryDTO[] = [
  {
    id: 'a',
    slug: 'journal',
    name: 'Journal of Advanced Academic Research',
    shortName: 'JRN',
    status: 'ACTIVE',
  },
  {
    id: 'b',
    slug: 'retired-journal',
    name: 'Retired Journal',
    shortName: 'RJ',
    status: 'ARCHIVED',
  },
];

describe('Public JournalsListPage (chunk 3): active + archived section', () => {
  beforeEach(() => {
    vi.spyOn(journalsApi, 'list').mockResolvedValue(JOURNALS);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('lists active journals and puts archived ones under a separate, still-visible heading', async () => {
    show();
    expect(await screen.findByText('Journal of Advanced Academic Research')).toBeInTheDocument();
    expect(await screen.findByText('Archived journals')).toBeInTheDocument();
    expect(await screen.findByText('Retired Journal')).toBeInTheDocument();
  });

  it('omits the archived-journals heading when there are no archived journals', async () => {
    vi.spyOn(journalsApi, 'list').mockResolvedValue([JOURNALS[0]]);
    show();
    expect(await screen.findByText('Journal of Advanced Academic Research')).toBeInTheDocument();
    expect(screen.queryByText('Archived journals')).not.toBeInTheDocument();
  });
});
