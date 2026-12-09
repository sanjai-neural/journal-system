import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AdminPaperListItemDTO } from '@journal/shared-types';
import { EvaluatorsCell } from '../src/components/admin/EvaluatorsCell.js';

const wrap = (node: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );

const emptySlot = (slotNumber: 1 | 2) => ({ slotNumber, assignment: null, vacated: null });

const paper = (openedViaContinuity: boolean): AdminPaperListItemDTO =>
  ({
    id: 'paper-1',
    assignmentAccess: 'CAN_ASSIGN',
    slots: [emptySlot(1), emptySlot(2)],
    openedViaContinuity,
  }) as unknown as AdminPaperListItemDTO;

describe('EvaluatorsCell — panel-continuity badge (design §9.2, accessible per AGENTS.md §7)', () => {
  afterEach(() => cleanup());

  it('shows an accessible, non-colour-only badge when the round was opened via continuity', () => {
    wrap(<EvaluatorsCell paper={paper(true)} />);
    expect(
      screen.getByRole('img', { name: 'This round continues the same review panel' }),
    ).toBeInTheDocument();
  });

  it('shows no badge for an ordinary, non-continuity round', () => {
    wrap(<EvaluatorsCell paper={paper(false)} />);
    expect(
      screen.queryByRole('img', { name: 'This round continues the same review panel' }),
    ).not.toBeInTheDocument();
  });
});
