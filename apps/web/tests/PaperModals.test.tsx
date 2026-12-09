import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClientProvider, QueryClient } from '@tanstack/react-query';
import { DecisionModal, EndReviewModal } from '../src/components/admin/PaperModals.js';
import { ApiClientError } from '../src/services/api-client.js';

const wrap = (node: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

const mutation = () => ({ mutate: vi.fn(), isPending: false });
const mutations = () => ({
  renderDecision: mutation(),
  overrideDecision: mutation(),
  endReview: mutation(),
});

describe('DecisionModal — review-round cap (design §10.4)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('offers all four decisions when the cap is not reached', () => {
    const m = mutations();
    wrap(
      <DecisionModal
        open
        onClose={vi.fn()}
        mutations={m as never}
        mode="render"
        reviewRoundCap={{ reached: false, realRoundCount: 2, max: 3 }}
      />,
    );
    const fieldset = screen.getByRole('group', { name: 'Decision' });
    expect(within(fieldset).getAllByRole('radio')).toHaveLength(4);
    expect(screen.queryByText(/Review round cap reached/)).not.toBeInTheDocument();
  });

  it('offers only Accept/Reject with a clear notice once the cap is reached', () => {
    const m = mutations();
    wrap(
      <DecisionModal
        open
        onClose={vi.fn()}
        mutations={m as never}
        mode="render"
        reviewRoundCap={{ reached: true, realRoundCount: 3, max: 3 }}
      />,
    );
    const fieldset = screen.getByRole('group', { name: 'Decision' });
    const radios = within(fieldset).getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(within(fieldset).getByText('Accept')).toBeInTheDocument();
    expect(within(fieldset).getByText('Reject')).toBeInTheDocument();
    expect(within(fieldset).queryByText('Minor Revision')).not.toBeInTheDocument();
    expect(within(fieldset).queryByText('Major Revision')).not.toBeInTheDocument();
    expect(screen.getByText(/Review round cap reached/)).toBeInTheDocument();
    expect(screen.getByText(/already had 3 real review rounds/)).toBeInTheDocument();
  });
});

describe('EndReviewModal (design §5)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const expectedUpdatedAt = '2026-12-01T00:00:00.000Z';

  it('keeps End review disabled below 25 characters, enabled at 25', () => {
    const m = mutations();
    wrap(
      <EndReviewModal
        open
        onClose={vi.fn()}
        mutations={m as never}
        expectedUpdatedAt={expectedUpdatedAt}
      />,
    );
    const button = screen.getByRole('button', { name: 'End review' });
    const textarea = screen.getByLabelText(/Reason/);
    expect(button).toBeDisabled();
    fireEvent.change(textarea, { target: { value: 'too short' } });
    expect(button).toBeDisabled();
    fireEvent.change(textarea, { target: { value: 'x'.repeat(25) } });
    expect(button).not.toBeDisabled();
  });

  it('reveals the confirm-open-reviews gate on OPEN_REVIEWS_NOT_CONFIRMED and blocks submit until checked', () => {
    const m = mutations();
    wrap(
      <EndReviewModal
        open
        onClose={vi.fn()}
        mutations={m as never}
        expectedUpdatedAt={expectedUpdatedAt}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'x'.repeat(30) } });
    fireEvent.click(screen.getByRole('button', { name: 'End review' }));
    expect(m.endReview.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'x'.repeat(30), expectedUpdatedAt }),
      expect.anything(),
    );
    expect(m.endReview.mutate.mock.calls[0][0]).not.toHaveProperty('confirmCancelOpenReviews');

    const [, opts] = m.endReview.mutate.mock.calls[0];
    act(() => {
      opts.onError(
        new ApiClientError(
          'Peer review of this paper is under way (2 open assignment(s)).',
          409,
          'OPEN_REVIEWS_NOT_CONFIRMED',
        ),
      );
    });

    const confirmBox = screen.getByRole('checkbox');
    expect(screen.getByRole('button', { name: 'End review' })).toBeDisabled();
    fireEvent.click(confirmBox);
    expect(screen.getByRole('button', { name: 'End review' })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'End review' }));
    expect(m.endReview.mutate.mock.calls[1][0]).toMatchObject({ confirmCancelOpenReviews: true });
  });

  it('shows a clear message on STALE_VERSION', () => {
    const m = mutations();
    wrap(
      <EndReviewModal
        open
        onClose={vi.fn()}
        mutations={m as never}
        expectedUpdatedAt={expectedUpdatedAt}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'x'.repeat(30) } });
    fireEvent.click(screen.getByRole('button', { name: 'End review' }));
    const [, opts] = m.endReview.mutate.mock.calls[0];
    act(() => {
      opts.onError(new ApiClientError('stale', 409, 'STALE_VERSION'));
    });
    expect(screen.getByText(/changed since you opened it/)).toBeInTheDocument();
  });
});
