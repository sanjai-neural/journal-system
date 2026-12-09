import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReviewPanelDTO } from '@journal/shared-types';
import { adminApi } from '../src/services/admin.api.js';
import { ApiClientError } from '../src/services/api-client.js';
import { ContinuePanelDialog } from '../src/components/admin/ContinuePanelDialog.js';

const wrap = (node: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

const panel = (): ReviewPanelDTO => ({
  members: [
    {
      slotNumber: 1,
      evaluatorId: 'e1',
      evaluatorName: 'Dr. Ada',
      assignedAt: '',
      establishedInRound: 1,
    },
    {
      slotNumber: 2,
      evaluatorId: 'e2',
      evaluatorName: 'Dr. Grace',
      assignedAt: '',
      establishedInRound: 1,
    },
  ],
});

const mutations = (overrides: Partial<ReturnType<typeof baseMutations>> = {}) => ({
  ...baseMutations(),
  ...overrides,
});
function baseMutations() {
  return { continueWithPanel: { mutate: vi.fn(), isPending: false } };
}

describe('ContinuePanelDialog (evaluator continuity)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows the current panel and re-invites it, closing on a clean success', async () => {
    vi.spyOn(adminApi, 'reviewPanel').mockResolvedValue(panel());
    const onClose = vi.fn();
    const m = mutations();
    wrap(
      <ContinuePanelDialog
        open
        onClose={onClose}
        paperId="paper-1"
        mutations={m as never}
        onReplaceSlot={vi.fn()}
      />,
    );
    expect(await screen.findByText('Dr. Ada')).toBeInTheDocument();
    expect(screen.getByText('Dr. Grace')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Re-invite the panel' }));
    expect(m.continueWithPanel.mutate).toHaveBeenCalledWith(
      { reviewDeadlineDays: 21 },
      expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
    );
    // Simulate a clean success (no vacant slots): the dialog closes itself.
    const [, opts] = m.continueWithPanel.mutate.mock.calls[0];
    opts.onSuccess({ reviewRoundNumber: 2, assignments: [], vacantSlots: [], message: 'ok' });
    expect(onClose).toHaveBeenCalled();
  });

  it('shows a vacant slot result with a working replace link, and never auto-closes', async () => {
    vi.spyOn(adminApi, 'reviewPanel').mockResolvedValue(panel());
    const onClose = vi.fn();
    const onReplaceSlot = vi.fn();
    const m = mutations();
    wrap(
      <ContinuePanelDialog
        open
        onClose={onClose}
        paperId="paper-1"
        mutations={m as never}
        onReplaceSlot={onReplaceSlot}
      />,
    );
    await screen.findByText('Dr. Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Re-invite the panel' }));
    const [, opts] = m.continueWithPanel.mutate.mock.calls[0];
    act(() => {
      opts.onSuccess({
        reviewRoundNumber: 2,
        assignments: [{ assignmentId: 'a1', slotNumber: 1, evaluatorId: 'e1', status: 'INVITED' }],
        vacantSlots: [{ slotNumber: 2, evaluatorId: 'e2', reason: 'No longer available.' }],
        message: 'Re-invited the panel; 1 slot(s) are vacant and need a replacement.',
      });
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/Slot 2 is vacant — No longer available\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Replace Slot 2' }));
    expect(onReplaceSlot).toHaveBeenCalledWith(2);
  });

  it('surfaces a server error inline instead of closing', async () => {
    vi.spyOn(adminApi, 'reviewPanel').mockResolvedValue(panel());
    const m = mutations();
    wrap(
      <ContinuePanelDialog
        open
        onClose={vi.fn()}
        paperId="paper-1"
        mutations={m as never}
        onReplaceSlot={vi.fn()}
      />,
    );
    await screen.findByText('Dr. Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Re-invite the panel' }));
    const [, opts] = m.continueWithPanel.mutate.mock.calls[0];
    act(() => {
      opts.onError(
        new ApiClientError(
          'This paper has already had 3 real review rounds.',
          409,
          'REVIEW_ROUND_CAP_REACHED',
        ),
      );
    });
    await waitFor(() =>
      expect(
        screen.getByText('This paper has already had 3 real review rounds.'),
      ).toBeInTheDocument(),
    );
  });
});
