import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  AdminPaperDetailDTO,
  AdminReviewDTO,
  ReviewsForDecisionDTO,
} from '@journal/shared-types';
import { adminApi } from '../src/services/admin.api.js';
import { DecisionStudio } from '../src/components/admin/DecisionStudio.js';

const wrap = (node: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

const review = (patch: Partial<AdminReviewDTO>): AdminReviewDTO => ({
  assignmentId: patch.assignmentId ?? 'a1',
  slotNumber: patch.slotNumber ?? 1,
  evaluatorId: 'e1',
  evaluatorName: 'Dr. Ada',
  evaluatorEmail: 'ada@example.com',
  recommendation: 'ACCEPT',
  scores: [],
  commentsForAuthor: 'Looks good.',
  confidentialComments: null,
  submittedAt: '2026-11-01T00:00:00.000Z',
  qualityRating: null,
  readyToPublish: null,
  ...patch,
});

const paper = (): AdminPaperDetailDTO =>
  ({
    id: 'paper-1',
    rounds: [{ id: 'r1', roundNumber: 1 } as never],
    availableActions: [],
    decisions: [],
  }) as unknown as AdminPaperDetailDTO;

const decisionData = (reviews: AdminReviewDTO[]): ReviewsForDecisionDTO => ({
  roundId: 'r1',
  roundNumber: 1,
  paperVersionNumber: 1,
  roundStatus: 'COMPLETED',
  isEditorOnly: false,
  reviews,
  currentDecision: null,
});

const baseProps = {
  onRender: vi.fn(),
  onOverride: vi.fn(),
  onEditorOnly: vi.fn(),
  editorOnlyPending: false,
};

describe('DecisionStudio — readyToPublish banner (design §4, §10.4)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows the banner when both evaluators marked ready to publish', async () => {
    vi.spyOn(adminApi, 'reviews').mockResolvedValue(
      decisionData([
        review({ assignmentId: 'a1', slotNumber: 1, readyToPublish: true }),
        review({ assignmentId: 'a2', slotNumber: 2, readyToPublish: true }),
      ]),
    );
    wrap(<DecisionStudio paper={paper()} {...baseProps} />);
    expect(
      await screen.findByText(/Both evaluators marked this ready to publish/),
    ).toBeInTheDocument();
  });

  it('does not show the banner when only one evaluator marked ready', async () => {
    vi.spyOn(adminApi, 'reviews').mockResolvedValue(
      decisionData([
        review({ assignmentId: 'a1', slotNumber: 1, readyToPublish: true }),
        review({
          assignmentId: 'a2',
          slotNumber: 2,
          evaluatorName: 'Dr. Grace',
          readyToPublish: false,
        }),
      ]),
    );
    wrap(<DecisionStudio paper={paper()} {...baseProps} />);
    await screen.findByText(/Dr\. Ada/);
    expect(
      screen.queryByText(/Both evaluators marked this ready to publish/),
    ).not.toBeInTheDocument();
  });

  it('shows each evaluator\'s own readyToPublish value, including "Not asked" for null', async () => {
    vi.spyOn(adminApi, 'reviews').mockResolvedValue(
      decisionData([
        review({ assignmentId: 'a1', slotNumber: 1, readyToPublish: true }),
        review({
          assignmentId: 'a2',
          slotNumber: 2,
          evaluatorName: 'Dr. Grace',
          readyToPublish: null,
        }),
      ]),
    );
    wrap(<DecisionStudio paper={paper()} {...baseProps} />);
    await screen.findByText(/Dr\. Ada/);
    expect(screen.getByText(/Ready to publish:\s*Yes/)).toBeInTheDocument();
    expect(screen.getByText(/Ready to publish:\s*Not asked/)).toBeInTheDocument();
  });
});
