import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { EvaluatorReviewHistoryDTO } from '@journal/shared-types';
import { evaluatorApi } from '../src/services/evaluator.api.js';
import { EvaluatorHistoryPage } from '../src/pages/evaluator/EvaluatorHistoryPage.js';

const wrap = (node: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

const history = (earlierDecisionLetterRounds: number[]): EvaluatorReviewHistoryDTO => ({
  totalSubmitted: 1,
  onTimeCount: 1,
  averageTurnaroundDays: 5,
  items: [
    {
      assignmentId: 'a2',
      paperCode: 'JRN-2026-0001',
      paperTitle: 'A Study',
      roundNumber: 2,
      versionNumber: 2,
      recommendation: 'ACCEPT',
      invitedAt: '2026-11-01T00:00:00.000Z',
      submittedAt: '2026-11-06T00:00:00.000Z',
      turnaroundDays: 5,
      submittedOnTime: true,
      certificateAvailable: true,
      earlierDecisionLetterRounds,
    },
  ],
});

describe('EvaluatorHistoryPage — decision-letter links (design §6.2, §9.2)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows a decision-letter link for each strictly earlier decided round', async () => {
    vi.spyOn(evaluatorApi, 'history').mockResolvedValue(history([1]));
    wrap(<EvaluatorHistoryPage />);
    expect(
      await screen.findByRole('button', { name: /Download decision letter for round 1/ }),
    ).toBeInTheDocument();
    // The in-progress/own round itself never gets a link.
    expect(
      screen.queryByRole('button', { name: /Download decision letter for round 2/ }),
    ).not.toBeInTheDocument();
  });

  it('shows no decision-letter link when no earlier round is available (e.g. no longer an active panel member)', async () => {
    vi.spyOn(evaluatorApi, 'history').mockResolvedValue(history([]));
    wrap(<EvaluatorHistoryPage />);
    await screen.findByRole('button', { name: /Download certificate/ });
    expect(
      screen.queryByRole('button', { name: /Download decision letter/ }),
    ).not.toBeInTheDocument();
  });

  it('shows one link per earlier decided round when there are several', async () => {
    vi.spyOn(evaluatorApi, 'history').mockResolvedValue(history([1, 2]));
    wrap(<EvaluatorHistoryPage />);
    expect(
      await screen.findByRole('button', { name: /Download decision letter for round 1/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Download decision letter for round 2/ }),
    ).toBeInTheDocument();
  });
});
