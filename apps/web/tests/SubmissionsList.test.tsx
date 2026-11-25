import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { AdminPaperListItemDTO } from '@journal/shared-types';

vi.mock('../src/components/admin/EvaluatorsCell.js', () => ({
  EvaluatorsCell: () => <div data-testid="evaluators" />,
}));

import { SubmissionsList, TABLE_BREAKPOINT } from '../src/components/admin/SubmissionsList.js';
import { PaperStatusBadge } from '../src/components/papers/PaperStatusBadge.js';

const paper: AdminPaperListItemDTO = {
  id: 'p1',
  paperNumber: 1,
  paperCode: 'JRN-2026-0001',
  title:
    'A very long manuscript title that will certainly need more than a single line to be shown',
  subjectCategory: 'Computer Science',
  status: 'AWAITING_REVIEWER_ASSIGNMENT',
  currentVersion: 2,
  submittedAt: '2026-11-25T00:00:00.000Z',
  updatedAt: '2026-11-25T00:00:00.000Z',
  submittingUser: { id: 'u', name: 'Ada Lovelace', email: 'ada@example.org' },
  evaluatorCount: 1,
  latestRoundNumber: 1,
  assignmentAccess: 'OPEN',
  slots: [
    { slotNumber: 1, assignment: null, vacated: null },
    { slotNumber: 2, assignment: null, vacated: null },
  ],
};

const viewport = (wide: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === TABLE_BREAKPOINT ? wide : false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
};
const show = () =>
  render(
    <MemoryRouter>
      <SubmissionsList papers={[paper]} />
    </MemoryRouter>,
  );

describe('SubmissionsList layouts', () => {
  afterEach(() => {
    cleanup();
    // @ts-expect-error -- restore jsdom's lack of matchMedia
    delete window.matchMedia;
  });

  it('is a table on wide screens: ID is the row header, the title is clamped to two lines and has a tooltip', () => {
    viewport(true);
    show();
    expect(screen.getByRole('table', { name: 'Submitted manuscripts' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'ID',
      'Title',
      'Evaluators',
      'Submitted',
      'Status',
    ]);
    expect(screen.getByRole('rowheader')).toHaveTextContent('JRN-2026-0001');
    const title = screen.getByRole('link', { name: paper.title });
    expect(title).toHaveClass('line-clamp-2');
    expect(title).toHaveAttribute('title', paper.title);
    // the reviewer count and the submitter are still shown
    expect(screen.getByText('1/2 · round 1')).toBeInTheDocument();
    expect(screen.getByText('ada@example.org')).toBeInTheDocument();
    expect(screen.getAllByTestId('evaluators')).toHaveLength(1);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('is a list of cards on narrow screens, with nothing duplicated', () => {
    viewport(false);
    show();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Submitted manuscripts' });
    const card = within(list).getByRole('listitem', { name: paper.title });
    expect(within(card).getByText('JRN-2026-0001')).toBeInTheDocument();
    expect(within(card).getByText(/Ada Lovelace · .* · 1\/2 · round 1/)).toBeInTheDocument();
    expect(screen.getAllByTestId('evaluators')).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: paper.title })).toHaveLength(1);
  });

  it('keeps the long status on one line with a short label, keeping the full wording for screen readers', () => {
    const { container } = render(
      <PaperStatusBadge status="AWAITING_REVIEWER_ASSIGNMENT" compact />,
    );
    const badge = container.firstElementChild as HTMLElement;
    expect(badge).toHaveClass('whitespace-nowrap');
    expect(badge).toHaveAttribute('title', 'Awaiting reviewer assignment');
    expect(screen.getByText('AWAITING REVIEWERS')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('AWAITING REVIEWER ASSIGNMENT')).toHaveClass('sr-only');
    cleanup();
    render(<PaperStatusBadge status="UNDER_REVIEW" compact />);
    expect(screen.getByText('UNDER REVIEW')).toHaveClass('whitespace-nowrap');
  });
});
