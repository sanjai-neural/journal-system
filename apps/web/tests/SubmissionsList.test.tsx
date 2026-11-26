import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { AdminPaperListItemDTO } from '@journal/shared-types';

vi.mock('../src/components/admin/EvaluatorsCell.js', () => ({
  EvaluatorsCell: () => <div data-testid="evaluators" />,
}));

import {
  DEFAULT_SORT,
  SubmissionsList,
  SubmissionsSkeleton,
  TABLE_BREAKPOINT,
  nextSort,
  type SortState,
} from '../src/components/admin/SubmissionsList.js';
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
  submittedAt: '2026-11-25T12:00:00.000Z',
  updatedAt: '2026-11-25T12:00:00.000Z',
  submittingUser: { id: 'u', name: 'Ada Lovelace', email: 'ada@example.org' },
  evaluatorCount: 1,
  latestRoundNumber: 1,
  assignmentAccess: 'OPEN',
  reviewSummary: null,
  reviewPath: 'PEER_REVIEWED',
  directPublish: { available: false, openAssignments: 0, needsCancelConfirmation: false },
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
const show = (sort: SortState = DEFAULT_SORT, onSort = vi.fn()) => {
  render(
    <MemoryRouter>
      <SubmissionsList papers={[paper]} sort={sort} onSort={onSort} />
    </MemoryRouter>,
  );
  return onSort;
};
const header = (name: string) => screen.getByRole('columnheader', { name });

describe('SubmissionsList layouts', () => {
  afterEach(() => {
    cleanup();
    // @ts-expect-error -- restore jsdom's lack of matchMedia
    delete window.matchMedia;
  });

  it('is a table on wide screens with the six columns in order, each header over its own content', () => {
    viewport(true);
    show();
    expect(screen.getByRole('table', { name: 'Submitted manuscripts' })).toBeInTheDocument();
    const headers = screen.getAllByRole('columnheader');
    expect(headers.map((h) => h.textContent)).toEqual([
      'ID',
      'Title',
      'Submitted by',
      'Evaluators',
      'Status',
      'Submitted',
    ]);
    for (const h of headers) expect(h).toHaveAttribute('scope', 'col');
    // one header definition and one cell per column, in the same order
    const row = screen.getAllByRole('row')[1];
    const cells = [...row.children].map((c) => c.querySelector('[data-cell]'));
    expect(cells.map((c) => c?.getAttribute('data-cell'))).toEqual(
      headers.map((h) => h.getAttribute('data-column')),
    );
    // same padding, left alignment and one vertical-align rule everywhere
    for (const el of [...headers, ...row.children]) {
      expect(el).toHaveClass('px-2', 'text-left', 'align-middle');
    }
  });

  it('has the ID as row header, a two-line title with a tooltip, and the submitter, status and date in their columns', () => {
    viewport(true);
    show();
    expect(screen.getByRole('rowheader')).toHaveTextContent('JRN-2026-0001');
    const title = screen.getByRole('link', { name: paper.title });
    expect(title).toHaveClass('line-clamp-2', 'font-medium');
    expect(title).toHaveAttribute('title', paper.title);
    expect(title).toHaveAttribute('href', '/admin/papers/p1');
    expect(screen.getByText('Computer Science · v2')).toBeInTheDocument();
    expect(screen.getByText('ada@example.org')).toHaveAttribute('title', 'ada@example.org');
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('1/2 · round 1')).toBeInTheDocument(); // the old "Reviewers" information
    const date = screen.getByText('25 Nov 2026'); // date only, fixed form
    expect(date).toHaveClass('tabular-nums');
    expect(date).toHaveAttribute('datetime', paper.submittedAt as string);
    expect(screen.getAllByTestId('evaluators')).toHaveLength(1);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('marks the sorted column with aria-sort (newest submitted first by default) and reports clicks', () => {
    viewport(true);
    const onSort = show();
    expect(header('Submitted')).toHaveAttribute('aria-sort', 'descending');
    for (const name of ['ID', 'Title', 'Status']) {
      expect(header(name)).not.toHaveAttribute('aria-sort');
      expect(within(header(name)).getByRole('button', { name })).toBeEnabled();
    }
    // columns the API cannot sort by are plain labels
    for (const name of ['Submitted by', 'Evaluators']) {
      expect(within(header(name)).queryByRole('button')).not.toBeInTheDocument();
    }
    fireEvent.click(within(header('Title')).getByRole('button'));
    expect(onSort).toHaveBeenLastCalledWith({ sortBy: 'title', sortOrder: 'asc' });
    fireEvent.click(within(header('Submitted')).getByRole('button'));
    expect(onSort).toHaveBeenLastCalledWith({ sortBy: 'submittedAt', sortOrder: 'asc' });
  });

  it('shows ascending when sorted ascending', () => {
    viewport(true);
    show({ sortBy: 'paperNumber', sortOrder: 'asc' });
    expect(header('ID')).toHaveAttribute('aria-sort', 'ascending');
    expect(header('Submitted')).not.toHaveAttribute('aria-sort');
  });

  it('picks a sensible first direction and toggles on the next click', () => {
    expect(nextSort(DEFAULT_SORT, 'paperNumber')).toEqual({
      sortBy: 'paperNumber',
      sortOrder: 'desc',
    });
    expect(nextSort(DEFAULT_SORT, 'status')).toEqual({ sortBy: 'status', sortOrder: 'asc' });
    expect(nextSort(DEFAULT_SORT, 'submittedAt')).toEqual({
      sortBy: 'submittedAt',
      sortOrder: 'asc',
    });
    expect(nextSort({ sortBy: 'title', sortOrder: 'asc' }, 'title')).toEqual({
      sortBy: 'title',
      sortOrder: 'desc',
    });
  });

  it('is a list of cards on narrow screens, read in the order title, submitter and date, evaluators, status', () => {
    viewport(false);
    show();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Submitted manuscripts' });
    const card = within(list).getByRole('listitem', { name: paper.title });
    expect([...card.children].map((c) => c.getAttribute('data-part'))).toEqual([
      'title',
      'submitter',
      'evaluators',
      'status',
    ]);
    expect(within(card).getByText('JRN-2026-0001')).toBeInTheDocument();
    expect(card.querySelector('[data-part="submitter"]')).toHaveTextContent(
      'Ada Lovelace · 25 Nov 2026',
    );
    expect(card.querySelector('[data-part="status"]')).toHaveTextContent('1/2 · round 1');
    expect(screen.getAllByTestId('evaluators')).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: paper.title })).toHaveLength(1);
  });

  it('has a loading skeleton with the same columns and fixed-height rows, announced once', () => {
    viewport(true);
    render(<SubmissionsSkeleton sort={DEFAULT_SORT} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading submissions…');
    expect(screen.getAllByRole('columnheader', { hidden: true })).toHaveLength(6);
    const rows = document.querySelectorAll('[data-skeleton-row]');
    expect(rows).toHaveLength(5);
    for (const r of rows) {
      expect(r).toHaveAttribute('aria-hidden', 'true');
      expect(r.querySelectorAll('.h-\\[60px\\]')).toHaveLength(6);
    }
  });

  it('keeps every status on one line at one width, with a short label for the long one', () => {
    const { container } = render(
      <PaperStatusBadge status="AWAITING_REVIEWER_ASSIGNMENT" compact />,
    );
    const badge = container.firstElementChild as HTMLElement;
    expect(badge).toHaveClass('whitespace-nowrap', 'w-[140px]');
    expect(badge).toHaveAttribute('title', 'Awaiting reviewer assignment');
    expect(screen.getByText('AWAITING REVIEWERS')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('AWAITING REVIEWER ASSIGNMENT')).toHaveClass('sr-only');
    cleanup();
    render(<PaperStatusBadge status="UNDER_REVIEW" compact />);
    expect(screen.getByText('UNDER REVIEW')).toHaveClass('whitespace-nowrap', 'w-[140px]');
  });
});
