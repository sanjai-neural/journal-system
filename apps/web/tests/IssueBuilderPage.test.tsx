import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { IssueArticleDTO, IssueDetailDTO } from '@journal/shared-types';
import { archiveAdminApi } from '../src/services/archive-admin.api.js';
import { ApiClientError } from '../src/services/api-client.js';
import { ToastProvider } from '../src/components/ui/Toast.js';
import { IssueBuilderPage } from '../src/pages/admin/archive/IssueBuilderPage.js';

const article = (n: number, patch: Partial<IssueArticleDTO> = {}): IssueArticleDTO => ({
  publicationId: `pub-${n}`,
  paperId: `paper-${n}`,
  paperCode: `JRN-2026-000${n}`,
  title: `Article number ${n}`,
  authorsLabel: 'Lovelace',
  paperStatus: 'IN_PRODUCTION',
  position: n,
  doi: null,
  articleNumber: null,
  startPage: n * 10,
  endPage: n * 10 + 8,
  hasCameraReadyFile: true,
  cameraReadyPageCount: 9,
  publishedAt: null,
  isOnlineFirst: false,
  isRetracted: false,
  ...patch,
});
const issue = (patch: Partial<IssueDetailDTO> = {}): IssueDetailDTO => ({
  id: 'issue-1',
  volumeId: 'vol-1',
  volumeNumber: 3,
  volumeYear: 2026,
  number: 2,
  title: 'Spring',
  status: 'OPEN',
  isSpecialIssue: false,
  plannedReleaseAt: null,
  scheduledReleaseAt: null,
  releasedAt: null,
  releaseFailureReason: null,
  articleCount: 3,
  version: 7,
  description: null,
  guestEditors: null,
  editorialNote: null,
  hasCover: false,
  volumeStatus: 'OPEN',
  contentsEditable: true,
  articles: [article(1), article(2), article(3)],
  blockers: [],
  releaseEmails: null,
  ...patch,
});

const show = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <MemoryRouter initialEntries={['/admin/archive/issues/issue-1']}>
          <Routes>
            <Route path="/admin/archive/issues/:issueId" element={<IssueBuilderPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );

const rows = () =>
  [...document.querySelectorAll('tbody tr[data-article]')].map((r) =>
    r.getAttribute('data-article'),
  );

describe('issue builder', () => {
  let stored: IssueDetailDTO;
  const reordered = (ids: string[]) => {
    stored = {
      ...stored,
      version: stored.version + 1,
      articles: ids.map((id) => stored.articles.find((a) => a.publicationId === id)!),
    };
    return stored;
  };

  beforeEach(() => {
    stored = issue();
    vi.spyOn(archiveAdminApi, 'issue').mockImplementation(async () => stored);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('reorders from the keyboard with the version it saw, announces it and keeps focus on the article', async () => {
    const save = vi
      .spyOn(archiveAdminApi, 'reorder')
      .mockImplementation(async (_id, _version, ids) => reordered(ids));
    show();
    const down = await screen.findByRole('button', { name: 'Move JRN-2026-0001 down' });
    expect(screen.getByRole('button', { name: 'Move JRN-2026-0001 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move JRN-2026-0003 down' })).toBeDisabled();
    down.focus();
    fireEvent.click(down);
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith('issue-1', 7, ['pub-2', 'pub-1', 'pub-3']),
    );
    expect(rows()).toEqual(['JRN-2026-0002', 'JRN-2026-0001', 'JRN-2026-0003']);
    expect(screen.getByTestId('order-announcement')).toHaveTextContent(
      'Moved JRN-2026-0001 to position 2 of 3.',
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Move JRN-2026-0001 down' })).toHaveFocus(),
    );
    // at the end of the list "down" is disabled, so focus goes to "up" of the same article
    fireEvent.click(screen.getByRole('button', { name: 'Move JRN-2026-0001 down' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Move JRN-2026-0001 up' })).toHaveFocus(),
    );
    expect(save).toHaveBeenLastCalledWith('issue-1', 8, ['pub-2', 'pub-3', 'pub-1']);
  });

  it('reorders by dragging a row onto another', async () => {
    const save = vi
      .spyOn(archiveAdminApi, 'reorder')
      .mockImplementation(async (_id, _version, ids) => reordered(ids));
    show();
    await screen.findByText('Article number 3');
    const [first, , third] = [...document.querySelectorAll('tbody tr[data-article]')];
    const dataTransfer = { setData: vi.fn() };
    fireEvent.dragStart(third, { dataTransfer });
    fireEvent.dragOver(first, { dataTransfer });
    fireEvent.drop(first, { dataTransfer });
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith('issue-1', 7, ['pub-3', 'pub-1', 'pub-2']),
    );
  });

  it('on a stale view says so, and shows what is really stored', async () => {
    vi.spyOn(archiveAdminApi, 'reorder').mockImplementation(async () => {
      // someone else changed the issue meanwhile
      stored = issue({ version: 9, articles: [article(3), article(2), article(1)] });
      throw new ApiClientError('stale', 409, 'STALE_VERSION');
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Move JRN-2026-0001 down' }));
    expect(
      (await screen.findAllByText(/changed by someone else since you opened it/)).length,
    ).toBeGreaterThanOrEqual(1);
    await waitFor(() =>
      expect(rows()).toEqual(['JRN-2026-0003', 'JRN-2026-0002', 'JRN-2026-0001']),
    );
  });

  it('shows every blocking reason and keeps release and schedule disabled until they are fixed', async () => {
    stored = issue({
      blockers: [
        {
          code: 'MISSING_CAMERA_READY',
          message: 'JRN-2026-0002 has no camera-ready PDF.',
          publicationId: 'pub-2',
        },
        { code: 'OVERLAPPING_PAGES', message: 'Two ranges share pages.', publicationId: 'pub-3' },
      ],
    });
    show();
    const list = await screen.findByRole('list', { name: 'Release blockers' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('2 things to fix before release')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Release now' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Schedule' })).toBeDisabled();
  });

  it('releases only after a confirmation that says what will happen', async () => {
    const release = vi.spyOn(archiveAdminApi, 'transition').mockImplementation(async () => {
      stored = issue({
        status: 'RELEASED',
        releasedAt: '2026-11-26T10:00:00.000Z',
        contentsEditable: false,
        version: 8,
        releaseEmails: { sent: 3, pending: 0, failed: 0 },
      });
      return stored;
    });
    show();
    expect(await screen.findByText(/All checks pass/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Release now' }));
    const dialog = screen.getByRole('dialog', { name: 'Release the issue now' });
    expect(dialog).toHaveTextContent('This publishes 3 articles in Volume 3, Issue 2');
    expect(release).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Release now' }));
    await waitFor(() => expect(release).toHaveBeenCalledWith('issue-1', 'release', 7));
    expect(await screen.findByText(/3 sent, 0 waiting, 0 failed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Move .* up/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add paper' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Public page/ })).toHaveAttribute(
      'href',
      '/archive/issues/issue-1',
    );
  });

  it('locks a scheduled issue and shows why a scheduled release failed', async () => {
    stored = issue({
      status: 'SCHEDULED',
      scheduledReleaseAt: '2027-01-01T10:00:00.000Z',
      contentsEditable: false,
    });
    show();
    expect(await screen.findByText(/A scheduled issue is locked/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add paper' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Move .* up/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unschedule' })).toBeEnabled();
    cleanup();
    stored = issue({ releaseFailureReason: 'JRN-2026-0001 has no camera-ready PDF.' });
    show();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The scheduled release did not happen');
    expect(alert).toHaveTextContent('no camera-ready PDF');
  });
});
