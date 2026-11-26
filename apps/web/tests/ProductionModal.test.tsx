import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { IssueSummaryDTO, PublicationDTO } from '@journal/shared-types';
import { archiveAdminApi } from '../src/services/archive-admin.api.js';
import { ProductionModal, PublishModal } from '../src/components/admin/PublicationModals.js';

const summary = (n: number, status: IssueSummaryDTO['status']) =>
  ({
    id: `issue-${n}`,
    volumeNumber: 4,
    number: n,
    title: null,
    status,
    articleCount: 0,
    version: 1,
  }) as IssueSummaryDTO;

const mutations = () => {
  const m = () => ({ mutate: vi.fn(), isPending: false });
  return { create: m(), update: m(), publish: m(), publishOnlineFirst: m(), unpublish: m() };
};
const wrap = (node: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

const publication = (patch: Partial<PublicationDTO>) =>
  ({
    id: 'pub-1',
    title: 'T',
    issueId: null,
    issueStatus: null,
    volume: null,
    issue: null,
    updatedAt: '2026-11-26T10:00:00.000Z',
    doi: null,
    articleNumber: null,
    startPage: null,
    endPage: null,
    ...patch,
  }) as PublicationDTO;

describe('volume and issue are chosen, never typed', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('offers only draft and open issues and sends the chosen id', async () => {
    vi.spyOn(archiveAdminApi, 'issues').mockResolvedValue([
      summary(1, 'RELEASED'),
      summary(2, 'OPEN'),
      summary(3, 'SCHEDULED'),
      summary(4, 'DRAFT'),
    ]);
    const m = mutations();
    wrap(
      <ProductionModal open onClose={() => undefined} mutations={m as never} paperId="paper-1" />,
    );
    expect(screen.queryByLabelText('Volume')).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Issue' })).not.toBeInTheDocument();
    const select = screen.getByRole('combobox', { name: 'Issue' });
    await within(select).findByRole('option', { name: 'Volume 4, Issue 2' });
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Not in an issue yet', 'Volume 4, Issue 2', 'Volume 4, Issue 4']);
    fireEvent.change(select, { target: { value: 'issue-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move to production' }));
    expect(m.create.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ paperId: 'paper-1', issueId: 'issue-2' }),
      expect.anything(),
    );
    const sent = m.create.mutate.mock.calls[0][0];
    expect(Object.keys(sent)).not.toContain('volume');
  });

  it('keeps a locked placement, and sends the timestamp it saw', async () => {
    vi.spyOn(archiveAdminApi, 'issues').mockResolvedValue([summary(3, 'SCHEDULED')]);
    const m = mutations();
    wrap(
      <ProductionModal
        open
        onClose={() => undefined}
        mutations={m as never}
        editing={publication({ issueId: 'issue-3', issueStatus: 'SCHEDULED', volume: 4, issue: 3 })}
      />,
    );
    expect(await screen.findByText(/cannot be moved from here/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const body = m.update.mutate.mock.calls[0][0].body;
    expect(body.expectedUpdatedAt).toBe('2026-11-26T10:00:00.000Z');
    expect(body).not.toHaveProperty('issueId');
  });

  it('calls publishing an article that waits in an issue what it is: Online First', () => {
    const m = mutations();
    wrap(
      <PublishModal
        open
        onClose={() => undefined}
        mutations={m as never}
        publication={publication({ issueId: 'issue-2', issueStatus: 'OPEN', volume: 4, issue: 2 })}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Publish as Online First' })).toBeInTheDocument();
    expect(screen.getByText(/waiting in Volume 4, Issue 2/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Camera-ready PDF'), {
      target: { files: [new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Online First' }));
    expect(m.publishOnlineFirst.mutate).toHaveBeenCalled();
    expect(m.publish.mutate).not.toHaveBeenCalled();
  });

  it('does not offer to publish out of a scheduled issue', () => {
    wrap(
      <PublishModal
        open
        onClose={() => undefined}
        mutations={mutations() as never}
        publication={publication({
          issueId: 'issue-3',
          issueStatus: 'SCHEDULED',
          volume: 4,
          issue: 3,
        })}
      />,
    );
    expect(screen.getByText(/scheduled and locked/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Camera-ready PDF'), {
      target: { files: [new File(['%PDF'], 'a.pdf')] },
    });
    expect(screen.getByRole('button', { name: 'Publish Online First' })).toBeDisabled();
  });
});
