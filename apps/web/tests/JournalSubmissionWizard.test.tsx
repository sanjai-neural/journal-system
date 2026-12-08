import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  AuthorIssueSummaryDTO,
  AuthorJournalSummaryDTO,
  AuthorSubjectCategorySummaryDTO,
  AuthorVolumeSummaryDTO,
} from '@journal/shared-types';
import { ToastProvider } from '../src/components/ui/Toast.js';
import { JournalSubmissionWizard } from '../src/components/papers/JournalSubmissionWizard.js';
import { authorJournalsApi } from '../src/services/author-journals.api.js';

const JOURNALS: AuthorJournalSummaryDTO[] = [
  {
    id: 'journal-1',
    slug: 'journal',
    name: 'Journal of Advanced Academic Research',
    shortName: 'JRN',
  },
  { id: 'journal-2', slug: 'second-journal', name: 'Second Journal', shortName: 'SJ' },
];
const VOLUMES: AuthorVolumeSummaryDTO[] = [{ id: 'vol-1', number: 1, year: 2026, title: null }];
const ISSUES: AuthorIssueSummaryDTO[] = [
  { id: 'issue-1', number: 1, title: null, isSpecialIssue: false, volumeId: 'vol-1' },
];
const CATEGORIES: AuthorSubjectCategorySummaryDTO[] = [
  { id: 'cat-1', name: 'Astrophysics' },
  { id: 'cat-2', name: 'Marine Biology' },
];

const renderWizard = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <MemoryRouter initialEntries={['/author/submit/journal']}>
          <JournalSubmissionWizard />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );

/** Waits for the journal <select> to have actually loaded its options, then picks one. */
async function pickJournal(select: HTMLElement, label: string): Promise<void> {
  await waitFor(() => expect(within(select).getByText(label)).toBeInTheDocument());
  const option = within(select).getByText(label) as HTMLOptionElement;
  fireEvent.change(select, { target: { value: option.value } });
}

describe('JournalSubmissionWizard: paper position step (chunk 4)', () => {
  beforeEach(() => {
    vi.spyOn(authorJournalsApi, 'list').mockResolvedValue(JOURNALS);
    vi.spyOn(authorJournalsApi, 'volumes').mockResolvedValue(VOLUMES);
    vi.spyOn(authorJournalsApi, 'issues').mockResolvedValue(ISSUES);
    vi.spyOn(authorJournalsApi, 'subjectCategories').mockResolvedValue(CATEGORIES);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('starts on the paper position step, journal and subject area required', async () => {
    renderWizard();
    expect(screen.getByRole('heading', { name: 'Step 1: Paper Position' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Choose a journal.')).toBeInTheDocument();
  });

  it('lists active journals, and fetches volumes/issues/categories once one is chosen', async () => {
    renderWizard();
    const journalSelect = await screen.findByLabelText('Journal *');
    await pickJournal(journalSelect, 'Second Journal (SJ)');

    await waitFor(() => expect(authorJournalsApi.volumes).toHaveBeenCalledWith('journal-2'));
    expect(authorJournalsApi.subjectCategories).toHaveBeenCalledWith('journal-2');

    expect(await screen.findByText(/Volume 1 \(2026\)/)).toBeInTheDocument();
    expect(screen.getByText('Astrophysics')).toBeInTheDocument();
    expect(screen.getByText('Marine Biology')).toBeInTheDocument();
  });

  it('requires a subject area even once a journal is chosen', async () => {
    renderWizard();
    const journalSelect = await screen.findByLabelText('Journal *');
    await pickJournal(journalSelect, 'Second Journal (SJ)');
    await screen.findByText('Astrophysics');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Choose a subject area.')).toBeInTheDocument();
  });

  it('resets the volume/issue/category selection when the journal changes', async () => {
    renderWizard();
    const journalSelect = await screen.findByLabelText('Journal *');
    await pickJournal(journalSelect, 'Second Journal (SJ)');
    const categorySelect = (await screen.findByLabelText('Subject Area *')) as HTMLSelectElement;
    await waitFor(() =>
      expect(within(categorySelect).getByText('Astrophysics')).toBeInTheDocument(),
    );
    fireEvent.change(categorySelect, { target: { value: 'cat-1' } });
    expect(categorySelect.value).toBe('cat-1');

    await pickJournal(journalSelect, 'Journal of Advanced Academic Research (JRN)');
    await waitFor(() => expect(categorySelect.value).toBe(''));
  });

  it('shows a clear message instead of an empty required select when the journal has no subject areas yet', async () => {
    vi.spyOn(authorJournalsApi, 'subjectCategories').mockResolvedValue([]);
    renderWizard();
    const journalSelect = await screen.findByLabelText('Journal *');
    await pickJournal(journalSelect, 'Second Journal (SJ)');

    expect(await screen.findByText(/no subject areas yet/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Subject Area *')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('advances to step 2 once journal and subject area are chosen', async () => {
    renderWizard();
    const journalSelect = await screen.findByLabelText('Journal *');
    await pickJournal(journalSelect, 'Second Journal (SJ)');
    const categorySelect = (await screen.findByLabelText('Subject Area *')) as HTMLSelectElement;
    await waitFor(() =>
      expect(within(categorySelect).getByText('Astrophysics')).toBeInTheDocument(),
    );
    fireEvent.change(categorySelect, { target: { value: 'cat-1' } });

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByRole('heading', { name: 'Step 2: Journal Details' }),
    ).toBeInTheDocument();
  });
});
