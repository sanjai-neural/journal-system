import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type {
  AdminPaperListItemDTO,
  AssignmentStatus,
  EvaluatorCandidateDTO,
  EvaluatorSlotDTO,
  SlotAssignmentDTO,
} from '@journal/shared-types';
import { ApiClientError } from '../src/services/api-client.js';
import { ToastProvider } from '../src/components/ui/Toast.js';

const { mutate, candidatesState } = vi.hoisted(() => ({
  mutate: vi.fn(),
  candidatesState: {
    data: [] as unknown[],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  },
}));
vi.mock('../src/hooks/useAdmin.js', () => ({
  useCandidates: () => candidatesState,
  useAssignSlot: () => ({ mutate, isPending: false }),
}));

import { EvaluatorsCell } from '../src/components/admin/EvaluatorsCell.js';

const candidate = (
  userId: string,
  over: Partial<EvaluatorCandidateDTO> = {},
): EvaluatorCandidateDTO => ({
  userId,
  name: `Evaluator ${userId}`,
  email: `${userId}@example.org`,
  affiliation: 'Somewhere',
  discipline: 'Computer Science',
  specializations: [],
  activeReviewCount: 0,
  maxActiveReviews: 3,
  completedReviewCount: 0,
  isAvailable: true,
  isActive: true,
  qualityAverage: null,
  qualityRatingCount: 0,
  conflicts: [],
  warnings: [],
  isEligible: true,
  canOverride: false,
  ...over,
});

const assigned = (id: string, name: string, status: AssignmentStatus): SlotAssignmentDTO => ({
  assignmentId: `as-${id}`,
  status,
  evaluator: {
    id,
    name,
    salutation: null,
    email: `${id}@example.org`,
    affiliation: 'Somewhere',
    department: null,
    discipline: null,
  },
  invitedAt: '2026-11-25T00:00:00.000Z',
  respondedAt: null,
});

const paperWith = (
  first: SlotAssignmentDTO | null,
  second: SlotAssignmentDTO | null = null,
  access: AdminPaperListItemDTO['assignmentAccess'] = 'OPEN',
  vacated: EvaluatorSlotDTO['vacated'] = null,
): AdminPaperListItemDTO => ({
  id: 'paper-1',
  paperNumber: 1,
  paperCode: 'MS-2026-0001',
  title: 'A title that is long enough',
  subjectCategory: 'Computer Science',
  status: 'AWAITING_REVIEWER_ASSIGNMENT',
  currentVersion: 1,
  submittedAt: null,
  updatedAt: '2026-11-25T00:00:00.000Z',
  submittingUser: { id: 'u', name: 'Ada', email: 'ada@example.org' },
  evaluatorCount: 0,
  latestRoundNumber: null,
  assignmentAccess: access,
  slots: [
    { slotNumber: 1, assignment: first, vacated },
    { slotNumber: 2, assignment: second, vacated: null },
  ],
});

const show = (paper: AdminPaperListItemDTO) =>
  render(
    <MemoryRouter>
      <ToastProvider>
        <EvaluatorsCell paper={paper} />
      </ToastProvider>
    </MemoryRouter>,
  );

const slotOne = () => screen.getByRole('combobox', { name: 'Evaluator 1 for MS-2026-0001' });
const pick = (name: RegExp) => {
  fireEvent.click(slotOne());
  fireEvent.click(screen.getByRole('option', { name }));
};
const REASON = 'The evaluator told us they cannot review this paper after all.';

describe('EvaluatorSlotCell / EvaluatorsCell', () => {
  beforeEach(() => {
    candidatesState.data = [
      candidate('a'),
      candidate('b'),
      candidate('affil', { conflicts: ['SAME_AFFILIATION'], isEligible: false, canOverride: true }),
      candidate('full', { warnings: ['AT_CAPACITY'] }),
      candidate('author', { conflicts: ['IS_AUTHOR'], isEligible: false }),
    ];
    candidatesState.isLoading = false;
    candidatesState.isError = false;
  });
  afterEach(() => {
    cleanup();
    mutate.mockReset();
  });

  it('assigns an ordinary evaluator to an empty slot straight away, sending what the editor saw', () => {
    show(paperWith(null));
    pick(/Evaluator a\b/);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mutate).toHaveBeenCalledTimes(1);
    const [vars] = mutate.mock.calls[0];
    expect(vars).toMatchObject({
      paperId: 'paper-1',
      slot: 1,
      body: { evaluatorId: 'a', expectedAssignmentId: null },
      optimistic: { assignmentId: 'pending', status: 'INVITED', evaluator: { id: 'a' } },
    });
  });

  it('shows why an option is disabled: already in the other slot, previously removed, conflict, and never sends it', () => {
    candidatesState.data = [
      candidate('a'),
      candidate('other', { conflicts: ['ALREADY_ASSIGNED_THIS_ROUND'], isEligible: false }),
      candidate('gone', { conflicts: ['ALREADY_ASSIGNED_THIS_ROUND'], isEligible: false }),
      candidate('author', { conflicts: ['IS_AUTHOR'], isEligible: false }),
    ];
    show(paperWith(null, assigned('other', 'Evaluator other', 'INVITED')));
    fireEvent.click(slotOne());
    expect(screen.getByText('Already assigned to Evaluator 2')).toBeInTheDocument();
    expect(screen.getByText('Previously removed from this round')).toBeInTheDocument();
    expect(screen.getByText(/Conflict of interest: Author \/ co-author/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /Evaluator gone/ }));
    fireEvent.click(screen.getByRole('option', { name: /Evaluator other/ }));
    expect(mutate).not.toHaveBeenCalled();
  });

  it('changes a pending invitation without a dialog, naming the assignment it expects to replace', () => {
    show(paperWith(assigned('a', 'Evaluator a', 'INVITED')));
    pick(/Evaluator b/);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mutate.mock.calls[0][0].body).toEqual({
      evaluatorId: 'b',
      expectedAssignmentId: 'as-a',
    });
  });

  it('asks for confirmation and a reason of 20+ characters to change an evaluator who accepted', () => {
    show(paperWith(assigned('a', 'Evaluator a', 'ACCEPTED')));
    pick(/Evaluator b/);
    const dialog = screen.getByRole('dialog', { name: 'Change Evaluator 1' });
    expect(within(dialog).getByText(/has already accepted this review/)).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'Change evaluator' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Reason for the change/), {
      target: { value: 'too short for it' },
    });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Reason for the change/), {
      target: { value: REASON },
    });
    expect(confirm).toBeEnabled();
    expect(mutate).not.toHaveBeenCalled(); // nothing is sent until confirmed
    fireEvent.click(confirm);
    expect(mutate.mock.calls[0][0].body).toEqual({
      evaluatorId: 'b',
      expectedAssignmentId: 'as-a',
      reason: REASON,
    });
  });

  it('treats an evaluator who started reviewing the same way', () => {
    show(paperWith(assigned('a', 'Evaluator a', 'IN_PROGRESS')));
    pick(/Evaluator b/);
    expect(screen.getByText(/has already started reviewing/)).toBeInTheDocument();
  });

  it('needs a separate written reason to override the same-affiliation block, and sends it', () => {
    show(paperWith(null));
    pick(/Evaluator affil/);
    const dialog = screen.getByRole('dialog', { name: 'Assign Evaluator 1' });
    const confirm = within(dialog).getByRole('button', { name: 'Send invitation' });
    expect(confirm).toBeDisabled();
    const field = within(dialog).getByLabelText(/Reason for overriding the same-affiliation block/);
    fireEvent.change(field, { target: { value: 'short' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(field, {
      target: { value: 'No other qualified evaluator exists in this field.' },
    });
    fireEvent.click(confirm);
    expect(mutate.mock.calls[0][0].body).toMatchObject({
      evaluatorId: 'affil',
      overrideAffiliation: true,
      affiliationOverrideReason: 'No other qualified evaluator exists in this field.',
    });
  });

  it('asks the editor to confirm assigning someone who is at capacity', () => {
    show(paperWith(null));
    pick(/Evaluator full/);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/at their configured review capacity/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(mutate.mock.calls[0][0].body).toMatchObject({
      evaluatorId: 'full',
      overrideCapacity: true,
    });
  });

  it('removes a pending invitation after a confirmation (no reason needed), keeping the slot empty', () => {
    show(paperWith(assigned('a', 'Evaluator a', 'INVITED')));
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Evaluator 1, Evaluator a, from MS-2026-0001' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Remove Evaluator 1' });
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove evaluator' }));
    expect(mutate.mock.calls[0][0]).toMatchObject({
      slot: 1,
      optimistic: null,
      body: { evaluatorId: null, expectedAssignmentId: 'as-a' },
    });
  });

  it('needs a reason of 20+ characters to remove someone who accepted', () => {
    show(paperWith(assigned('a', 'Evaluator a', 'ACCEPTED')));
    fireEvent.click(screen.getByRole('button', { name: /^Remove Evaluator 1/ }));
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Remove evaluator' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Reason for removing the evaluator/), {
      target: { value: REASON },
    });
    expect(confirm).toBeEnabled();
  });

  it('shows the saved state on the profile card', () => {
    show(
      paperWith(
        assigned('a', 'Evaluator a', 'IN_PROGRESS'),
        assigned('b', 'Evaluator b', 'SUBMITTED'),
      ),
    );
    expect(screen.getByText('Reviewing')).toBeInTheDocument();
    expect(screen.getByText('Submitted')).toBeInTheDocument();
  });

  it('locks a submitted review: no dropdown, no Remove, with an explanation', () => {
    show(paperWith(null, assigned('b', 'Evaluator b', 'SUBMITTED')));
    expect(screen.getAllByRole('combobox')).toHaveLength(1); // only slot 1
    expect(screen.getByText(/can no longer be changed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Remove Evaluator 2/ })).not.toBeInTheDocument();
  });

  it('before screening: dropdowns are disabled, with the reason and a link to screen', () => {
    show(paperWith(null, null, 'NEEDS_SCREENING'));
    for (const box of screen.getAllByRole('combobox')) {
      expect(box).toBeDisabled();
      expect(box).toHaveAttribute('aria-describedby');
      expect(box).toHaveAttribute('placeholder', 'Select evaluator');
    }
    expect(screen.getByText(/has not been screened yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Screen MS-2026-0001' })).toHaveAttribute(
      'href',
      '/admin/papers/paper-1',
    );
  });

  it('for a finished round: read-only cards and no dropdown', () => {
    show(paperWith(assigned('a', 'Evaluator a', 'SUBMITTED'), null, 'READ_ONLY'));
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByText('Evaluator a')).toBeInTheDocument();
    expect(screen.getByText('Not assigned')).toBeInTheDocument();
    expect(screen.getByText(/shown for reference only/)).toBeInTheDocument();
  });

  it('keeps the history of an empty slot visible', () => {
    show(
      paperWith(null, null, 'OPEN', {
        status: 'DECLINED',
        evaluatorName: 'Alan Turing',
        at: '2026-11-25T00:00:00.000Z',
      }),
    );
    expect(screen.getByText(/Alan Turing declined\. Choose a replacement\./)).toBeInTheDocument();
  });

  it('shows the server message when the change is refused (the hook has already restored the list)', () => {
    show(paperWith(assigned('a', 'Evaluator a', 'INVITED')));
    pick(/Evaluator b/);
    const [, options] = mutate.mock.calls[0];
    React.act(() =>
      options.onError(
        new ApiClientError(
          'This slot was changed by someone else. Reload the list and try again.',
          409,
          'ASSIGNMENT_STALE',
        ),
      ),
    );
    expect(screen.getByText(/changed by someone else/)).toBeInTheDocument();
  });

  it('offers a retry when the candidates cannot be loaded', () => {
    candidatesState.data = [];
    candidatesState.isError = true;
    show(paperWith(null));
    fireEvent.click(slotOne());
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(candidatesState.refetch).toHaveBeenCalled();
  });
});
