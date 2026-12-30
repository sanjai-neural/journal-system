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

const { mutate, candidatesState, requested } = vi.hoisted(() => ({
  mutate: vi.fn(),
  requested: { enabled: [] as boolean[] },
  candidatesState: {
    data: [] as unknown[],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  },
}));
vi.mock('../src/hooks/useAdmin.js', () => ({
  useCandidates: (_paperId: string, enabled: boolean) => {
    requested.enabled.push(enabled);
    return candidatesState;
  },
  useAssignSlot: () => ({ mutate, isPending: false }),
}));

import { EvaluatorsCell } from '../src/components/admin/EvaluatorsCell.js';

const candidate = (
  userId: string,
  over: Partial<EvaluatorCandidateDTO> = {},
): EvaluatorCandidateDTO => ({
  userId,
  name: `Reviewer ${userId}`,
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

const assigned = (
  id: string,
  name: string,
  status: AssignmentStatus,
  assignmentId = `as-${id}`,
): SlotAssignmentDTO => ({
  assignmentId,
  status,
  evaluator: {
    id,
    name,
    salutation: null,
    email: `${id}@example.org`,
    affiliation: 'Somewhere',
    department: 'Systems',
    discipline: 'Computer Science',
  },
  invitedAt: '2026-11-20T12:00:00.000Z',
  respondedAt: status === 'INVITED' ? null : '2026-11-22T12:00:00.000Z',
  submittedAt: status === 'SUBMITTED' ? '2026-11-24T12:00:00.000Z' : null,
  deadlineAt: '2026-12-09T12:00:00.000Z',
  isOverdue: false,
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
  reviewSummary: null,
  reviewPath: 'PEER_REVIEWED',
  directPublish: { available: false, openAssignments: 0, needsCancelConfirmation: false },
  slots: [
    { slotNumber: 1, assignment: first, vacated },
    { slotNumber: 2, assignment: second, vacated: null },
  ],
});

const tree = (paper: AdminPaperListItemDTO) => (
  <MemoryRouter>
    <ToastProvider>
      <EvaluatorsCell paper={paper} />
    </ToastProvider>
  </MemoryRouter>
);
const show = (paper: AdminPaperListItemDTO) => render(tree(paper));

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const openAssign = (slot = 1) => fireEvent.click(button(`Assign reviewer ${slot}`));
const openMenu = (slot = 1) => fireEvent.click(button(`Reviewer ${slot} actions`));
const menu = (item: string) => fireEvent.click(screen.getByRole('menuitem', { name: item }));
const choose = (name: RegExp) => fireEvent.click(screen.getByRole('option', { name }));
const changeTo = (name: RegExp, slot = 1) => {
  openMenu(slot);
  menu('Change reviewer');
  choose(name);
};
const dialogCalled = (name: string) => screen.getByRole('dialog', { name });
const confirmIn = (dialog: HTMLElement, name: string) =>
  fireEvent.click(within(dialog).getByRole('button', { name }));
const REASON = 'The reviewer told us they cannot review this paper after all.';

describe('compact reviewer slots (EvaluatorsCell / SlotRow)', () => {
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
    requested.enabled = [];
  });
  afterEach(() => {
    cleanup();
    mutate.mockReset();
  });

  it('shows two one-line slots; an empty one is a single "Assign reviewer" button with no dropdown or card', () => {
    show(paperWith(null));
    expect(button('Assign reviewer 1')).toHaveTextContent('Assign reviewer');
    expect(button('Assign reviewer 2')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(/@example\.org/)).not.toBeInTheDocument(); // no profile in the row
  });

  it('shows a filled slot as name and status only, with the full name as a tooltip and a complete accessible name', () => {
    show(paperWith(assigned('a', 'Demo Reviewer', 'IN_PROGRESS')));
    const name = button('Reviewer 1, Demo Reviewer, Reviewing');
    expect(name).toHaveAttribute('title', 'Demo Reviewer');
    expect(name).toHaveAttribute('aria-haspopup', 'dialog');
    expect(screen.getByRole('img', { name: 'Demo Reviewer, reviewing' })).toBeInTheDocument();
    expect(screen.queryByText('Reviewing')).not.toBeInTheDocument(); // dot only once accepted
    expect(screen.queryByText('a@example.org')).not.toBeInTheDocument();
    expect(screen.queryByText('Somewhere · Systems')).not.toBeInTheDocument();
    expect(button('Reviewer 1 actions')).toHaveAttribute('aria-haspopup', 'menu');
  });

  it('opens the profile on the name: e-mail, designation, discipline, status, Change and Remove; Escape returns focus', () => {
    show(paperWith(assigned('a', 'Demo Reviewer', 'INVITED')));
    const name = button('Reviewer 1, Demo Reviewer, Invited');
    name.focus();
    fireEvent.click(name);
    const profile = dialogCalled('Reviewer 1 profile');
    expect(within(profile).getByText('a@example.org')).toBeInTheDocument();
    expect(within(profile).getByText('Somewhere · Systems')).toBeInTheDocument();
    expect(within(profile).getByText('Computer Science')).toBeInTheDocument();
    expect(within(profile).getByText('Invited')).toBeInTheDocument();
    expect(within(profile).getByRole('button', { name: 'Change' })).toHaveFocus();
    expect(within(profile).getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull(); // no photo exists
    fireEvent.keyDown(within(profile).getByRole('button', { name: 'Change' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(name).toHaveFocus();
  });

  it('loads candidates only once the picker is opened', () => {
    show(paperWith(null));
    expect(requested.enabled.every((e) => e === false)).toBe(true);
    openAssign();
    expect(requested.enabled).toContain(true); // only the slot whose picker was opened asks
    expect(requested.enabled.filter(Boolean).length).toBeLessThan(requested.enabled.length);
    expect(screen.getByRole('combobox')).toHaveAccessibleName(
      'Search reviewers for reviewer 1 of MS-2026-0001',
    );
    expect(screen.getByRole('combobox')).toHaveFocus();
  });

  it('assigns an ordinary reviewer to an empty slot straight away, sending what the editor saw', () => {
    show(paperWith(null));
    openAssign();
    choose(/^Reviewer a ?a@example/); // no stylesheet here, so the two lines of the option run together
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0][0]).toMatchObject({
      paperId: 'paper-1',
      slot: 1,
      body: { evaluatorId: 'a', expectedAssignmentId: null },
      optimistic: { assignmentId: 'pending', status: 'INVITED', evaluator: { id: 'a' } },
    });
  });

  it('shows why an option is disabled: already in the other slot, declined, conflict; and never sends it', () => {
    candidatesState.data = [
      candidate('a'),
      candidate('other', { conflicts: ['ALREADY_ASSIGNED_THIS_ROUND'], isEligible: false }),
      candidate('gone', { conflicts: ['DECLINED_THIS_ROUND'], isEligible: false }),
      candidate('author', { conflicts: ['IS_AUTHOR'], isEligible: false }),
    ];
    show(paperWith(null, assigned('other', 'Reviewer other', 'INVITED')));
    openAssign(1);
    expect(screen.getByText('Already assigned to Reviewer 2')).toBeInTheDocument();
    expect(screen.getByText('Declined this round')).toBeInTheDocument();
    expect(screen.queryByText(/Previously removed/)).not.toBeInTheDocument();
    expect(screen.getByText(/Conflict of interest: Author \/ co-author/)).toBeInTheDocument();
    choose(/Reviewer gone/);
    choose(/Reviewer other/);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('offers the same menu actions by keyboard-reachable "⋯": Change and Remove', () => {
    show(paperWith(assigned('a', 'Reviewer a', 'INVITED')));
    openMenu();
    expect(screen.getByRole('menu', { name: 'Reviewer 1 actions' })).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Change reviewer',
      'Remove reviewer',
    ]);
    expect(screen.getAllByRole('menuitem')[0]).toHaveFocus();
  });

  it('changes a pending invitation after a simple confirmation (no reason), naming the assignment it replaces', () => {
    show(paperWith(assigned('a', 'Reviewer a', 'INVITED')));
    changeTo(/Reviewer b/);
    expect(mutate).not.toHaveBeenCalled();
    const dialog = dialogCalled('Change Reviewer 1');
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    confirmIn(dialog, 'Change reviewer');
    expect(mutate.mock.calls[0][0].body).toEqual({
      evaluatorId: 'b',
      expectedAssignmentId: 'as-a',
    });
  });

  it('asks for confirmation and a reason of 20+ characters to change an reviewer who accepted', () => {
    show(paperWith(assigned('a', 'Reviewer a', 'ACCEPTED')));
    changeTo(/Reviewer b/);
    const dialog = dialogCalled('Change Reviewer 1');
    expect(within(dialog).getByText(/has already accepted this review/)).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'Change reviewer' });
    expect(confirm).toBeDisabled();
    const field = within(dialog).getByLabelText(/Reason for the change/);
    fireEvent.change(field, { target: { value: 'too short for it' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(field, { target: { value: REASON } });
    expect(confirm).toBeEnabled();
    expect(mutate).not.toHaveBeenCalled(); // nothing is sent until confirmed
    fireEvent.click(confirm);
    expect(mutate.mock.calls[0][0].body).toEqual({
      evaluatorId: 'b',
      expectedAssignmentId: 'as-a',
      reason: REASON,
    });
  });

  it('treats an reviewer who started reviewing the same way', () => {
    show(paperWith(assigned('a', 'Reviewer a', 'IN_PROGRESS')));
    changeTo(/Reviewer b/);
    expect(screen.getByText(/has already started reviewing/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change reviewer' })).toBeDisabled();
  });

  it('keeps expecting the assignment the editor was shown, even if the row changes while the dialog is open', () => {
    const view = show(paperWith(assigned('a', 'Reviewer a', 'ACCEPTED')));
    changeTo(/Reviewer b/);
    // another editor's change arrives through a refetch while the dialog is open
    view.rerender(tree(paperWith(assigned('z', 'Reviewer z', 'INVITED', 'as-other'))));
    const dialog = dialogCalled('Change Reviewer 1');
    expect(within(dialog).getByText('Reviewer a')).toBeInTheDocument(); // wording is unchanged
    fireEvent.change(within(dialog).getByLabelText(/Reason for the change/), {
      target: { value: REASON },
    });
    confirmIn(dialog, 'Change reviewer');
    // so the server can refuse it as stale instead of silently replacing someone the editor never saw
    expect(mutate.mock.calls[0][0].body.expectedAssignmentId).toBe('as-a');
  });

  it('needs a separate written reason to override the same-affiliation block, and sends it', () => {
    show(paperWith(null));
    openAssign();
    choose(/Reviewer affil/);
    const dialog = dialogCalled('Assign Reviewer 1');
    const confirm = within(dialog).getByRole('button', { name: 'Send invitation' });
    expect(confirm).toBeDisabled();
    const field = within(dialog).getByLabelText(/Reason for overriding the same-affiliation block/);
    fireEvent.change(field, { target: { value: 'short' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(field, {
      target: { value: 'No other qualified reviewer exists in this field.' },
    });
    fireEvent.click(confirm);
    expect(mutate.mock.calls[0][0].body).toMatchObject({
      evaluatorId: 'affil',
      overrideAffiliation: true,
      affiliationOverrideReason: 'No other qualified reviewer exists in this field.',
    });
  });

  it('asks the editor to confirm assigning someone who is at capacity', () => {
    show(paperWith(null));
    openAssign();
    choose(/Reviewer full/);
    const dialog = screen.getByRole('dialog', { name: 'Assign Reviewer 1' });
    expect(within(dialog).getByText(/at their configured review capacity/)).toBeInTheDocument();
    confirmIn(dialog, 'Send invitation');
    expect(mutate.mock.calls[0][0].body).toMatchObject({
      evaluatorId: 'full',
      overrideCapacity: true,
    });
  });

  it('removes a pending invitation after a confirmation (no reason needed), keeping the slot empty', () => {
    show(paperWith(assigned('a', 'Reviewer a', 'INVITED')));
    openMenu();
    menu('Remove reviewer');
    const dialog = dialogCalled('Remove Reviewer 1');
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    confirmIn(dialog, 'Remove reviewer');
    expect(mutate.mock.calls[0][0]).toMatchObject({
      slot: 1,
      optimistic: null,
      body: { evaluatorId: null, expectedAssignmentId: 'as-a' },
    });
  });

  it('needs a reason of 20+ characters to remove someone who accepted (also from the profile popover)', () => {
    show(paperWith(assigned('a', 'Reviewer a', 'ACCEPTED')));
    fireEvent.click(button('Reviewer 1, Reviewer a, Accepted'));
    fireEvent.click(
      within(dialogCalled('Reviewer 1 profile')).getByRole('button', { name: 'Remove' }),
    );
    const dialog = dialogCalled('Remove Reviewer 1');
    const confirm = within(dialog).getByRole('button', { name: 'Remove reviewer' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Reason for removing the reviewer/), {
      target: { value: REASON },
    });
    expect(confirm).toBeEnabled();
  });

  it.each([
    ['INVITED', 'invited', 'Invited', 'ring', 'Invited on 20 Nov 2026, waiting for an answer'],
    ['ACCEPTED', 'accepted', null, 'disc', 'Accepted on 22 Nov 2026 (plain green)'],
    ['IN_PROGRESS', 'reviewing', null, 'clock', 'Reviewing; accepted on 22 Nov 2026'],
    [
      'SUBMITTED',
      'review submitted',
      null,
      'check',
      'Review submitted on 24 Nov 2026 (green with a check mark)',
    ],
  ] as const)(
    'shows %s as a named, focusable dot with its own shape, a word only if not accepted, and a dated tooltip',
    (status, word, visible, shape, tooltip) => {
      show(paperWith(assigned('a', 'Demo Reviewer', status)));
      const dot = screen.getByRole('img', { name: `Demo Reviewer, ${word}` });
      expect(dot).toHaveAttribute('tabindex', '0');
      expect(dot.querySelector('svg')).toHaveAttribute('data-shape', shape);
      expect(dot).toHaveAccessibleDescription(tooltip);
      expect(within(dot).getByRole('tooltip', { hidden: true })).toHaveClass(
        'invisible',
        'group-hover:visible',
        'group-focus-visible:visible',
      );
      const words = [...dot.querySelectorAll('span:not([role="tooltip"])')].map(
        (e) => e.textContent,
      );
      expect(words).toEqual(visible ? [visible] : []);
    },
  );

  it('shows a spinner and "Sending invitation" on the line while an invitation is being sent', () => {
    show(paperWith(assigned('a', 'Reviewer a', 'INVITED', 'pending')));
    expect(screen.getByText('Sending invitation…').closest('[role="status"]')).not.toBeNull();
    expect(screen.queryByRole('img')).not.toBeInTheDocument(); // no status dot until it is saved
    expect(button('Reviewer 1, Reviewer a, Sending invitation')).toBeDisabled();
    expect(button('Reviewer 1 actions')).toBeDisabled();
  });

  it('gives a submitted review no actions: no menu, and a profile without Change or Remove that says why', () => {
    show(paperWith(null, assigned('b', 'Reviewer b', 'SUBMITTED')));
    expect(screen.queryByRole('button', { name: 'Reviewer 2 actions' })).not.toBeInTheDocument();
    fireEvent.click(button('Reviewer 2, Reviewer b, Submitted'));
    const profile = dialogCalled('Reviewer 2 profile');
    expect(within(profile).getByText(/can no longer be changed/)).toBeInTheDocument();
    expect(within(profile).queryByRole('button')).not.toBeInTheDocument();
  });

  it('before screening: one quiet "Screen first" link, with no slots, dropdowns or buttons', () => {
    show(paperWith(null, null, 'NEEDS_SCREENING'));
    const link = screen.getByRole('link', { name: 'Screen first: MS-2026-0001' });
    expect(link).toHaveTextContent('Screen first');
    expect(link).toHaveAttribute('href', '/admin/papers/paper-1');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('for a finished round: read-only names with badges, no menu and no way to assign', () => {
    show(paperWith(assigned('a', 'Reviewer a', 'SUBMITTED'), null, 'READ_ONLY'));
    expect(screen.queryByRole('button', { name: /actions/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Assign/ })).not.toBeInTheDocument();
    expect(screen.getByText('Reviewer a')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Reviewer a, review submitted' })).toBeInTheDocument();
    expect(screen.getByText('Not assigned')).toBeInTheDocument();
  });

  it('shows a decline on the empty slot as a red "Declined" dot in the status column, with who and when', () => {
    show(
      paperWith(null, null, 'OPEN', {
        status: 'DECLINED',
        evaluatorName: 'Alan Turing',
        at: '2026-11-23T12:00:00.000Z',
      }),
    );
    const dot = screen.getByRole('img', { name: 'Alan Turing, declined' });
    expect(dot).toHaveAttribute('tabindex', '0');
    expect(dot.querySelector('svg')).toHaveAttribute('data-shape', 'cross');
    expect(within(dot).getByText('Declined')).toBeInTheDocument();
    expect(dot).toHaveAccessibleDescription(
      'Alan Turing declined on 23 Nov 2026. Choose someone else.',
    );
    // same line as that slot's assign button; no separate warning icon or text block
    const line = dot.closest('[data-slot]') as HTMLElement;
    expect(within(line).getByRole('button', { name: 'Assign reviewer 1' })).toBeInTheDocument();
    expect(within(line).getAllByRole('img')).toHaveLength(1);
  });

  it('says a removed reviewer can be assigned again, and lets the editor choose them', () => {
    candidatesState.data = [candidate('a')];
    show(
      paperWith(null, null, 'OPEN', {
        status: 'CANCELLED',
        evaluatorName: 'Reviewer a',
        at: '2026-11-25T00:00:00.000Z',
      }),
    );
    expect(
      screen.getByRole('img', {
        name: 'Reviewer a was removed from this slot. You can assign them again.',
      }),
    ).toBeInTheDocument();
    openAssign();
    const option = screen.getByRole('option', { name: /Reviewer a/ });
    expect(option).not.toHaveAttribute('aria-disabled');
    fireEvent.click(option);
    expect(mutate.mock.calls[0][0].body).toEqual({ evaluatorId: 'a', expectedAssignmentId: null });
  });

  it('draws "Assign reviewer" as a quiet text button of the same height as a filled line (no dashed box)', () => {
    show(paperWith(null, assigned('b', 'Reviewer b', 'INVITED')));
    const assign = button('Assign reviewer 1');
    expect(assign.className).not.toMatch(/border-dashed|\bborder\b/);
    expect(assign).toHaveClass('h-7');
    expect(button('Reviewer 2, Reviewer b, Invited')).toHaveClass('h-7');
    const grid = (n: number) =>
      document.querySelector(`[data-slot="${n}"]`)!.className.match(/grid-cols-\[[^\]]+\]/)![0];
    expect(grid(1)).toBe(grid(2)); // number, avatar, name, badge and menu share one grid
  });

  it('toasts the server message when a change is refused (the hook has already restored the list)', () => {
    show(paperWith(assigned('a', 'Reviewer a', 'INVITED')));
    changeTo(/Reviewer b/);
    confirmIn(dialogCalled('Change Reviewer 1'), 'Change reviewer');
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
    expect(screen.getByRole('alert')).toHaveTextContent(/changed by someone else/);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('toasts the server message on success', () => {
    show(paperWith(null));
    openAssign();
    choose(/^Reviewer a ?a@example/); // no stylesheet here, so the two lines of the option run together
    React.act(() => mutate.mock.calls[0][1].onSuccess({ message: 'Invitation sent for Slot 1.' }));
    expect(screen.getByText('Invitation sent for Slot 1.')).toBeInTheDocument();
  });

  it('offers a retry when the candidates cannot be loaded', () => {
    candidatesState.data = [];
    candidatesState.isError = true;
    show(paperWith(null));
    openAssign();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(candidatesState.refetch).toHaveBeenCalled();
  });
});
