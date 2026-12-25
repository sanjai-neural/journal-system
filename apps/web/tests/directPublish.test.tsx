import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type {
  AdminPaperDetailDTO,
  AdminPaperListItemDTO,
  DirectPublishStateDTO,
} from '@journal/shared-types';

const mutate = vi.fn();
let failure: Error | null = null;
vi.mock('../src/hooks/useAdmin.js', () => ({
  useReviewsForDecision: () => ({ data: undefined, isLoading: false, isError: false }),
  useDirectPublish: () => ({
    mutate,
    reset: () => undefined,
    isPending: false,
    isError: failure !== null,
    error: failure,
  }),
}));

import {
  cancelLabel,
  EMPTY_FORM,
  reasonCounter,
  reasonLength,
  toDirectPayload,
  validateDirectPublish,
} from '../src/components/admin/direct/directPublish.js';
import { DirectPublishDialog } from '../src/components/admin/direct/DirectPublishDialog.js';
import { DirectBadge } from '../src/components/admin/direct/DirectBadge.js';
import { PaperRowActions } from '../src/components/admin/direct/PaperRowActions.js';
import { ReviewNotice } from '../src/components/archive/ReviewNotice.js';
import {
  applyChange,
  CLEARED,
  isFiltering,
  readFilters,
  redirectForOldLink,
  toApiParams,
  writeFilters,
} from '../src/components/admin/submissions/filters.js';
import { SUBMISSION_PAGES } from '../src/components/admin/submissions/pages.js';
import { DecisionStudio } from '../src/components/admin/DecisionStudio.js';

const REASON = 'An invited editorial that needs no external review.';
const free: DirectPublishStateDTO = {
  available: true,
  openAssignments: 0,
  needsCancelConfirmation: false,
};
const busy: DirectPublishStateDTO = {
  available: true,
  openAssignments: 2,
  needsCancelConfirmation: true,
};
const target = (directPublish: DirectPublishStateDTO) => ({
  id: 'p1',
  paperCode: 'JRN-2026-0007',
  title: 'An Editorial',
  updatedAt: '2026-11-26T08:00:00.000Z',
  directPublish,
});

describe('the dialog rules', () => {
  it('counts the reason as the server does: trimmed, an emoji once', () => {
    expect(reasonLength(`   ${'😀'.repeat(24)}   `)).toBe(24);
    expect(reasonCounter('short')).toBe('5 characters; at least 25 needed');
    expect(reasonCounter('x'.repeat(30))).toBe('30 of 2000 characters');
    expect(validateDirectPublish({ ...EMPTY_FORM, reason: '😀'.repeat(24) }, free).reason).toMatch(
      /at least 25/,
    );
    expect(validateDirectPublish({ ...EMPTY_FORM, reason: 'x'.repeat(25) }, free)).toEqual({});
    expect(validateDirectPublish({ ...EMPTY_FORM, reason: 'x'.repeat(2001) }, free).reason).toMatch(
      /at most 2000/,
    );
  });

  it('asks for the confirmation only when the server will', () => {
    const form = { ...EMPTY_FORM, reason: REASON };
    expect(validateDirectPublish(form, busy).confirmCancel).toBeDefined();
    expect(validateDirectPublish({ ...form, confirmCancel: true }, busy)).toEqual({});
    expect(toDirectPayload(form, free, 'when')).toEqual({
      reason: REASON,
      expectedUpdatedAt: 'when',
    });
    expect(
      toDirectPayload(
        { reason: `  ${REASON} `, articleType: 'EDITORIAL', confirmCancel: true },
        busy,
        'when',
      ),
    ).toEqual({
      reason: REASON,
      expectedUpdatedAt: 'when',
      confirmCancelOpenReviews: true,
      articleType: 'EDITORIAL',
    });
  });

  it('words the checkbox for none, one and several open assignments', () => {
    expect(cancelLabel(0)).toBe(
      'Set the finished reviews aside. They are kept on record but not used.',
    );
    expect(cancelLabel(1)).toContain('Cancel 1 open reviewer assignment and');
    expect(cancelLabel(2)).toContain('Cancel 2 open reviewer assignments and');
  });
});

const Where: React.FC = () => {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
};
const open = (state: DirectPublishStateDTO, onClose = vi.fn()) => {
  render(
    <MemoryRouter initialEntries={['/admin/papers']}>
      <DirectPublishDialog paper={target(state)} onClose={onClose} />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  return onClose;
};
const button = (name: string) => screen.getByRole('button', { name });
const reason = () => screen.getByLabelText(/^Reason/);
const type = (text: string) => fireEvent.change(reason(), { target: { value: text } });

describe('DirectPublishDialog', () => {
  beforeEach(() => {
    mutate.mockReset();
    failure = null;
  });
  afterEach(cleanup);

  it('explains in plain words, starts on the reason and shows no checkbox without need', () => {
    open(free);
    const dialog = screen.getByRole('dialog', { name: 'Publish directly (editorial)' });
    expect(dialog).toHaveTextContent('No reviewer will review this paper.');
    expect(dialog).toHaveTextContent('Editorially accepted — not externally peer reviewed');
    expect(reason()).toHaveFocus();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(dialog).toHaveTextContent('0 characters; at least 25 needed');
    type('Too short');
    expect(dialog).toHaveTextContent('9 characters; at least 25 needed');
  });

  it('does not reach the second step with a short reason or an unticked box', () => {
    open(busy);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(screen.getByText(/Cancel 2 open reviewer assignments/)).toBeInTheDocument();
    fireEvent.click(button('Continue'));
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(
      expect.arrayContaining([
        'Give a reason of at least 25 characters.',
        'Tick this box to continue, or close the dialog.',
      ]),
    );
    type(REASON);
    fireEvent.click(button('Continue'));
    expect(screen.queryByText('Please confirm. This cannot be undone.')).not.toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('sends only after the second confirmation, then goes to production with the paper marked', () => {
    mutate.mockImplementation(
      (_vars, options: { onSuccess: (result: { paperStatus: string }) => void }) =>
        options.onSuccess({ paperStatus: 'IN_PRODUCTION' }),
    );
    open(busy);
    type(REASON);
    fireEvent.change(screen.getByLabelText('Article type (optional)'), {
      target: { value: 'INVITED' },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button('Continue'));
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveTextContent(
      '2 open reviewer assignments are cancelled',
    );
    // going back keeps what was typed
    fireEvent.click(button('Back'));
    expect(reason()).toHaveValue(REASON);
    expect(screen.getByRole('checkbox')).toBeChecked();
    fireEvent.click(button('Continue'));
    fireEvent.click(button('Skip peer review and accept'));
    expect(mutate).toHaveBeenCalledWith(
      {
        paperId: 'p1',
        body: {
          reason: REASON,
          expectedUpdatedAt: '2026-11-26T08:00:00.000Z',
          confirmCancelOpenReviews: true,
          articleType: 'INVITED',
        },
      },
      expect.anything(),
    );
    expect(screen.getByTestId('where')).toHaveTextContent('/admin/production?highlight=p1');
  });

  it('shows what the server refused, in the dialog', () => {
    failure = new Error('boom');
    open(free);
    type(REASON);
    fireEvent.click(button('Continue'));
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});

const row = (directPublish: DirectPublishStateDTO) =>
  ({ ...target(directPublish) }) as unknown as AdminPaperListItemDTO;

describe('row menu, badge and public notice', () => {
  afterEach(cleanup);

  it('offers the row action only while it is possible', () => {
    const choose = vi.fn();
    const { rerender } = render(
      <PaperRowActions paper={row({ ...free, available: false })} onPublishDirectly={choose} />,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    rerender(<PaperRowActions paper={row(free)} onPublishDirectly={choose} />);
    const trigger = button('More actions for JRN-2026-0007');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Publish directly (editorial)' }));
    expect(choose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('says "Direct" in words, and only for direct papers', () => {
    const { container, rerender } = render(<DirectBadge reviewPath="PEER_REVIEWED" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<DirectBadge reviewPath="EDITORIAL_DIRECT" />);
    expect(container).toHaveTextContent('Direct publication, not peer reviewed');
  });

  it('shows the public notice exactly when the API sends one', () => {
    const { container, rerender } = render(<ReviewNotice notice={null} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<ReviewNotice notice="Editorially accepted — not externally peer reviewed" />);
    expect(screen.getByText('Editorially accepted — not externally peer reviewed')).toBeVisible();
  });
});

describe('the Review path filter', () => {
  const all = SUBMISSION_PAGES.all;
  const read = (query: string) => readFilters(new URLSearchParams(query), all);

  it('lives in the address, reaches the API, and ignores unknown values', () => {
    const filters = read('reviewPath=EDITORIAL_DIRECT');
    expect(filters.reviewPath).toBe('EDITORIAL_DIRECT');
    expect(isFiltering(filters)).toBe(true);
    expect(writeFilters(filters).toString()).toBe('reviewPath=EDITORIAL_DIRECT');
    expect(toApiParams(filters, all, 15).reviewPath).toBe('EDITORIAL_DIRECT');
    expect(read('reviewPath=ANY').reviewPath).toBe('');
    expect(applyChange(filters, CLEARED).reviewPath).toBe('');
    expect(applyChange({ ...filters, page: 3 }, { reviewPath: 'PEER_REVIEWED' }).page).toBe(1);
  });

  it('is offered on All papers only; a link with it from elsewhere goes there', () => {
    const params = new URLSearchParams('reviewPath=EDITORIAL_DIRECT');
    expect(readFilters(params, SUBMISSION_PAGES.new).reviewPath).toBe('');
    expect(redirectForOldLink(params, SUBMISSION_PAGES.new)).toBe(
      '/admin/papers/all?reviewPath=EDITORIAL_DIRECT',
    );
  });
});

describe('decision history of a paper that never had a review round', () => {
  afterEach(cleanup);

  const studio = (decisions: AdminPaperDetailDTO['decisions']) =>
    render(
      <DecisionStudio
        paper={
          {
            id: 'p1',
            rounds: [],
            decisions,
            availableActions: [],
          } as unknown as AdminPaperDetailDTO
        }
        onRender={() => undefined}
        onOverride={() => undefined}
        onEditorOnly={() => undefined}
        editorOnlyPending={false}
      />,
    );

  it('still shows the direct decision and the editors-only reason', () => {
    studio([
      {
        id: 'd1',
        roundNumber: null,
        basis: 'EDITORIAL_DIRECT',
        directReason: REASON,
        decisionType: 'ACCEPT',
        decisionLetter: 'Accepted by editorial decision.',
        revisionDeadline: null,
        isCurrent: true,
        isOverride: false,
        overrideReason: null,
        previousDecisionId: null,
        editorName: 'Edith Editor',
        renderedAt: '2026-11-26T08:00:00.000Z',
      },
    ]);
    expect(screen.getByText(REASON)).toBeInTheDocument();
    expect(screen.getByText(/No review round · Edith Editor/)).toBeInTheDocument();
    expect(screen.queryByText('No evaluations yet')).not.toBeInTheDocument();
  });

  it('keeps the empty state when nothing was decided', () => {
    studio([]);
    expect(screen.getByText('No evaluations yet')).toBeInTheDocument();
    expect(screen.queryByText('Decision history')).not.toBeInTheDocument();
  });
});
