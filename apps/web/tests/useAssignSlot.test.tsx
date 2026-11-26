import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AdminPaperListItemDTO, SlotAssignmentDTO } from '@journal/shared-types';

const { assignSlot } = vi.hoisted(() => ({ assignSlot: vi.fn() }));
vi.mock('../src/services/admin.api.js', () => ({ adminApi: { assignSlot } }));

import { useAssignSlot } from '../src/hooks/useAdmin.js';

const person = {
  id: 'ev-1',
  name: 'Alan Turing',
  salutation: null,
  email: 'alan@one.org',
  affiliation: null,
  department: null,
  discipline: null,
};
const existing: SlotAssignmentDTO = {
  assignmentId: 'as-1',
  status: 'INVITED',
  evaluator: person,
  invitedAt: '2026-11-25T00:00:00.000Z',
  respondedAt: null,
  submittedAt: null,
  deadlineAt: '2026-12-09T00:00:00.000Z',
  isOverdue: false,
};
const paper = (id: string, first: SlotAssignmentDTO | null): AdminPaperListItemDTO => ({
  id,
  paperNumber: 1,
  paperCode: `MS-${id}`,
  title: 'A title that is long enough',
  subjectCategory: 'Computer Science',
  status: 'AWAITING_REVIEWER_ASSIGNMENT',
  currentVersion: 1,
  submittedAt: null,
  updatedAt: '2026-11-25T00:00:00.000Z',
  submittingUser: { id: 'u', name: 'Ada', email: 'ada@example.org' },
  evaluatorCount: first ? 1 : 0,
  latestRoundNumber: first ? 1 : null,
  assignmentAccess: 'OPEN',
  reviewSummary: null,
  reviewPath: 'PEER_REVIEWED',
  directPublish: { available: false, openAssignments: 0, needsCancelConfirmation: false },
  slots: [
    { slotNumber: 1, assignment: first, vacated: null },
    { slotNumber: 2, assignment: null, vacated: null },
  ],
});
const KEY = ['admin', 'papers', { page: 1 }];
const incoming: SlotAssignmentDTO = {
  ...existing,
  assignmentId: 'pending',
  evaluator: { ...person, id: 'ev-2', name: 'Claude Shannon', email: 'claude@two.org' },
};

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const original = { items: [paper('p1', existing), paper('p2', null)], meta: { page: 1 } };
  client.setQueryData(KEY, structuredClone(original));
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useAssignSlot(), { wrapper });
  const cached = () =>
    client.getQueryData<{ items: AdminPaperListItemDTO[] }>(KEY) as {
      items: AdminPaperListItemDTO[];
    };
  return { client, original, result, cached };
};
const vars = (slot: 1 | 2, optimistic: SlotAssignmentDTO | null) => ({
  paperId: 'p1',
  slot,
  optimistic,
  body: { evaluatorId: optimistic?.evaluator.id ?? null, expectedAssignmentId: null },
});

describe('useAssignSlot (optimistic update with rollback)', () => {
  afterEach(() => {
    cleanup();
    assignSlot.mockReset();
  });

  it('shows the change at once, touching only that slot of that paper', async () => {
    let finish: (value: unknown) => void = () => undefined;
    assignSlot.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { result, cached, original } = setup();

    act(() => result.current.mutate(vars(2, incoming)));
    await waitFor(() =>
      expect(cached().items[0].slots[1].assignment?.assignmentId).toBe('pending'),
    );

    expect(cached().items[0].slots[1].assignment?.evaluator.name).toBe('Claude Shannon');
    expect(cached().items[0].slots[0]).toEqual(original.items[0].slots[0]); // other slot untouched
    expect(cached().items[1]).toEqual(original.items[1]); // other paper untouched

    await act(async () => finish({ message: 'ok' }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('puts everything back exactly as it was when the server refuses', async () => {
    let fail: (error: Error) => void = () => undefined;
    assignSlot.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    const { result, cached, original } = setup();

    act(() => result.current.mutate(vars(1, incoming))); // would replace the existing evaluator
    await waitFor(() =>
      expect(cached().items[0].slots[0].assignment?.assignmentId).toBe('pending'),
    );

    await act(async () => fail(new Error('Evaluator cannot be assigned')));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(cached()).toEqual(original);
    expect(result.current.error?.message).toBe('Evaluator cannot be assigned');
  });

  it('shows a removal at once and restores the evaluator if it fails', async () => {
    let fail: (error: Error) => void = () => undefined;
    assignSlot.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    const { result, cached, original } = setup();

    act(() => result.current.mutate(vars(1, null)));
    await waitFor(() => expect(cached().items[0].slots[0].assignment).toBeNull());
    await act(async () => fail(new Error('This slot was changed by someone else.')));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(cached()).toEqual(original);
  });

  it('sends the paper, slot and body it was given', async () => {
    assignSlot.mockResolvedValue({ message: 'ok' });
    const { result } = setup();
    await act(async () => {
      await result.current.mutateAsync(vars(2, incoming));
    });
    expect(assignSlot).toHaveBeenCalledWith('p1', 2, {
      evaluatorId: 'ev-2',
      expectedAssignmentId: null,
    });
  });
});
