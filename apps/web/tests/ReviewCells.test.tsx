import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import colors from 'tailwindcss/colors';
import type { AdminPaperListItemDTO, ReviewSummaryDTO } from '@journal/shared-types';
import { adminApi } from '../src/services/admin.api.js';
import { ToastProvider } from '../src/components/ui/Toast.js';
import {
  AGREEMENT,
  AgreementCell,
  DecideCell,
  DueCell,
  ProgressCell,
  RECOMMENDATION_STYLE,
  RecommendationsCell,
  ScoreCell,
} from '../src/components/admin/submissions/ReviewCells.js';

const slot = (
  n: 1 | 2,
  status: string,
  extra: Record<string, unknown> = {},
): AdminPaperListItemDTO['slots'][number] => ({
  slotNumber: n,
  vacated: null,
  assignment: {
    assignmentId: `as-${n}`,
    status: status as never,
    evaluator: {
      id: `ev-${n}`,
      name: n === 1 ? 'Alan Turing' : 'Claude Shannon',
      salutation: null,
      email: `e${n}@example.org`,
      affiliation: null,
      department: null,
      discipline: null,
    },
    invitedAt: '2026-11-01T12:00:00.000Z',
    respondedAt: '2026-11-02T12:00:00.000Z',
    submittedAt: status === 'SUBMITTED' ? '2026-11-20T12:00:00.000Z' : null,
    deadlineAt: '2026-12-09T12:00:00.000Z',
    isOverdue: false,
    ...extra,
  },
});
const paper = (patch: Partial<AdminPaperListItemDTO>): AdminPaperListItemDTO =>
  ({
    id: 'p1',
    paperCode: 'JRN-2026-0001',
    slots: [slot(1, 'ACCEPTED'), slot(2, 'ACCEPTED')],
    reviewSummary: null,
    reviewPath: 'PEER_REVIEWED',
    directPublish: { available: false, openAssignments: 0, needsCancelConfirmation: false },
    ...patch,
  }) as AdminPaperListItemDTO;
const summary: ReviewSummaryDTO = {
  reviews: [
    { slotNumber: 1, evaluatorName: 'Alan Turing', recommendation: 'ACCEPT' },
    { slotNumber: 2, evaluatorName: 'Claude Shannon', recommendation: 'MAJOR_REVISION' },
  ],
  averageScore: 4,
  agreement: 'MIXED',
  isEditorOnly: false,
};

const show = (node: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter>{node}</MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );

describe('reviewing columns', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it.each([
    [['ACCEPTED', 'IN_PROGRESS'], '0/2 submitted'],
    [['SUBMITTED', 'IN_PROGRESS'], '1/2 submitted'],
  ])('counts progress for %s', (statuses, text) => {
    const { container } = show(
      <ProgressCell paper={paper({ slots: [slot(1, statuses[0]), slot(2, statuses[1])] })} />,
    );
    expect(container).toHaveTextContent(text);
  });

  it('shows each due date, marks only the overdue one, and reminds that evaluator', async () => {
    const remind = vi.spyOn(adminApi, 'remind').mockResolvedValue({} as never);
    show(
      <DueCell
        paper={paper({
          slots: [
            slot(1, 'ACCEPTED'),
            slot(2, 'IN_PROGRESS', { deadlineAt: '2026-11-01T12:00:00.000Z', isOverdue: true }),
          ],
        })}
      />,
    );
    const [one, two] = screen.getAllByRole('listitem');
    expect(one).toHaveTextContent('9 Dec 2026');
    expect(within(one).queryByText('Overdue')).not.toBeInTheDocument();
    expect(two).toHaveTextContent('1 Nov 2026');
    expect(within(two).getByText('Overdue')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Remind Claude Shannon about JRN-2026-0001' }),
    );
    await waitFor(() => expect(remind).toHaveBeenCalledWith('as-2'));
    expect(remind).toHaveBeenCalledTimes(1);
  });

  it('offers no reminder once a review is in, for an empty slot, or while a change is saving', () => {
    show(
      <DueCell
        paper={paper({
          slots: [slot(1, 'SUBMITTED'), { slotNumber: 2, assignment: null, vacated: null }],
        })}
      />,
    );
    expect(screen.getByText('Submitted 20 Nov 2026')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    cleanup();
    show(
      <DueCell
        paper={paper({
          slots: [
            slot(1, 'INVITED', { assignmentId: 'pending', deadlineAt: '' }),
            slot(2, 'SUBMITTED'),
          ],
        })}
      />,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('review-submitted columns', () => {
  afterEach(cleanup);

  it('shows both recommendations side by side with names, the average and the agreement', () => {
    const waiting = paper({ reviewSummary: summary });
    show(
      <>
        <RecommendationsCell paper={waiting} />
        <ScoreCell paper={waiting} />
        <AgreementCell paper={waiting} />
        <DecideCell paper={waiting} />
      </>,
    );
    const items = within(
      screen.getByRole('list', { name: 'Recommendations for JRN-2026-0001' }),
    ).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Alan Turing');
    expect(items[0]).toHaveTextContent('Accept');
    expect(items[1]).toHaveTextContent('Claude Shannon');
    expect(items[1]).toHaveTextContent('Major revision');
    expect(screen.getByText('4.0')).toBeInTheDocument();
    expect(screen.getByText('Mixed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review and decide: JRN-2026-0001' })).toHaveAttribute(
      'href',
      '/admin/papers/p1',
    );
  });

  it('says an editor-only round has no reviews instead of showing empty numbers', () => {
    const alone = paper({
      reviewSummary: { reviews: [], averageScore: null, agreement: null, isEditorOnly: true },
    });
    const { container } = show(
      <>
        <RecommendationsCell paper={alone} />
        <ScoreCell paper={alone} />
        <AgreementCell paper={alone} />
      </>,
    );
    expect(container).toHaveTextContent('No external review');
    expect(container.querySelector('[data-agreement]')).toBeNull();
    expect(screen.getAllByText('—')).toHaveLength(2);
  });

  it('words every agreement, and keeps every box readable (4.5:1)', () => {
    expect(Object.values(AGREEMENT).map((a) => a.label)).toEqual([
      'Both accept',
      'Mixed',
      'Both reject',
    ]);
    const hex = (classes: string, prefix: string): string => {
      const [, family, shade] = classes
        .split(' ')
        .find((c) => c.startsWith(`${prefix}-`))!
        .split('-');
      return (colors as unknown as Record<string, Record<string, string>>)[family][shade];
    };
    const luminance = (value: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(value.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const styles = [
      ...Object.values(RECOMMENDATION_STYLE),
      ...Object.values(AGREEMENT).map((a) => a.style),
    ];
    for (const style of styles) {
      const [hi, lo] = [luminance(hex(style, 'text')), luminance(hex(style, 'bg'))].sort(
        (a, b) => b - a,
      );
      expect((hi + 0.05) / (lo + 0.05), style).toBeGreaterThanOrEqual(4.5);
    }
  });
});
