import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PublicConferenceDetailDTO, PublicConferenceListItemDTO } from '@journal/shared-types';
import { ToastProvider } from '../src/components/ui/Toast.js';
import { ConferenceSubmissionWizard } from '../src/components/papers/ConferenceSubmissionWizard.js';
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
        <MemoryRouter initialEntries={['/author/submit/conference']}>
          <ConferenceSubmissionWizard />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );

describe('ConferenceSubmissionWizard: conference & track step (chunk 4)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('starts on the conference & track step, with no subject-category field anywhere', () => {
    renderWizard();
    expect(screen.getByRole('heading', { name: 'Step 1: Conference & Track' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Subject Area/)).not.toBeInTheDocument();
  });

  it('lists open conferences and shows the track and deadline once one is picked', async () => {
    vi.spyOn(conferencesPublicApi, 'list').mockResolvedValue([openConference, closedConference]);
    vi.spyOn(conferencesPublicApi, 'get').mockImplementation(async (slug) => {
      const match = [openConference, closedConference].find((c) => c.slug === slug);
      if (!match) throw new Error(`no such conference: ${slug}`);
      return detailFor(match);
    });

    renderWizard();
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

    fireEvent.change(picker, { target: { value: openConference.slug } });

    const trackPicker = await screen.findByLabelText('Track *');
    await waitFor(() => expect(trackPicker).not.toBeDisabled());
    expect(within(trackPicker as HTMLElement).getByText('Main Track')).toBeInTheDocument();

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
    const picker = await screen.findByLabelText('Conference *');
    await waitFor(() => {
      expect(within(picker as HTMLElement).getByText(/Past Test Conference/)).toBeInTheDocument();
    });
    fireEvent.change(picker, { target: { value: closedConference.slug } });

    expect(
      await screen.findByText('This conference is not currently open for submission.'),
    ).toBeInTheDocument();
  });

  it('refuses to continue without a conference and track chosen', async () => {
    vi.spyOn(conferencesPublicApi, 'list').mockResolvedValue([openConference]);
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Choose a conference and a track.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Step 1: Conference & Track' })).toBeInTheDocument();
  });
});
