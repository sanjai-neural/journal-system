import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PublicConferenceDetailDTO, PublicConferenceListItemDTO } from '@journal/shared-types';
import { ToastProvider } from '../src/components/ui/Toast.js';
import { SubmissionWizard } from '../src/components/papers/SubmissionWizard.js';
import { conferencesPublicApi } from '../src/services/conferences-public.api.js';

const openConference: PublicConferenceListItemDTO = {
  id: 'conf-1',
  slug: 'icml-2027',
  name: 'International Conference on Test Learning',
  acronym: 'ICTL',
  editionYear: 2027,
  status: 'PUBLISHED',
  attendanceMode: 'VIRTUAL',
  city: null,
  country: null,
  timezone: 'Asia/Kolkata',
  startDate: '2027-06-01',
  endDate: '2027-06-03',
  submissionDeadline: '2027-03-15T18:30:00.000Z',
  isOpenForSubmission: true,
};

const closedConference: PublicConferenceListItemDTO = {
  ...openConference,
  id: 'conf-2',
  slug: 'past-conf-2026',
  name: 'Past Test Conference',
  isOpenForSubmission: false,
};

const detailFor = (c: PublicConferenceListItemDTO): PublicConferenceDetailDTO => ({
  ...c,
  description: 'A test conference.',
  venue: null,
  website: null,
  contactEmail: 'chair@example.test',
  reviewDeadline: null,
  notificationDate: null,
  cameraReadyDeadline: null,
  registrationDeadline: null,
  tracks: [{ id: 'track-1', name: 'Main Track', description: null, topics: [] }],
  files: [],
});

const renderWizard = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <MemoryRouter initialEntries={['/submit']}>
          <SubmissionWizard />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );

describe('SubmissionWizard: journal/conference choice and deadline display (Chunk 2)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('defaults to the journal, with the Subject Category field shown and no conference pickers', () => {
    renderWizard();
    expect(screen.getByRole('radio', { name: 'The journal' })).toBeChecked();
    expect(screen.getByLabelText('Subject Category *')).toBeInTheDocument();
    expect(screen.queryByLabelText('Conference *')).not.toBeInTheDocument();
  });

  it('switching to "A conference" lists open conferences, hides Subject Category, and shows the track and deadline once one is picked', async () => {
    vi.spyOn(conferencesPublicApi, 'list').mockResolvedValue([openConference, closedConference]);
    vi.spyOn(conferencesPublicApi, 'get').mockImplementation(async (slug) => {
      const match = [openConference, closedConference].find((c) => c.slug === slug);
      if (!match) throw new Error(`no such conference: ${slug}`);
      return detailFor(match);
    });

    renderWizard();
    fireEvent.click(screen.getByRole('radio', { name: 'A conference' }));

    const picker = await screen.findByLabelText('Conference *');
    await waitFor(() => {
      expect(
        within(picker as HTMLElement).getByText(/International Conference on Test Learning/),
      ).toBeInTheDocument();
    });
    expect(
      within(picker as HTMLElement).getByText(
        'International Conference on Test Learning (ICTL 2027)',
      ),
    ).toBeInTheDocument();

    expect(screen.queryByLabelText('Subject Category *')).not.toBeInTheDocument();

    fireEvent.change(picker, { target: { value: openConference.slug } });

    const trackPicker = await screen.findByLabelText('Track *');
    await waitFor(() => expect(trackPicker).not.toBeDisabled());
    expect(within(trackPicker as HTMLElement).getByText('Main Track')).toBeInTheDocument();

    // The deadline is shown in the conference's own timezone, not the browser's local zone, and is a
    // formatted date (not the raw ISO string).
    const deadlineText = await screen.findByText(/Submission deadline:/);
    expect(deadlineText.textContent).toContain('(Asia/Kolkata)');
    expect(deadlineText.textContent).not.toContain('2027-03-15T18:30:00.000Z');
    expect(
      screen.queryByText('This conference is not currently open for submission.'),
    ).not.toBeInTheDocument();
  });

  it('shows the closed-for-submission warning for a conference past its deadline', async () => {
    vi.spyOn(conferencesPublicApi, 'list').mockResolvedValue([openConference, closedConference]);
    vi.spyOn(conferencesPublicApi, 'get').mockResolvedValue(detailFor(closedConference));

    renderWizard();
    fireEvent.click(screen.getByRole('radio', { name: 'A conference' }));
    const picker = await screen.findByLabelText('Conference *');
    await waitFor(() => {
      expect(within(picker as HTMLElement).getByText(/Past Test Conference/)).toBeInTheDocument();
    });
    fireEvent.change(picker, { target: { value: closedConference.slug } });

    expect(
      await screen.findByText('This conference is not currently open for submission.'),
    ).toBeInTheDocument();
  });
});
