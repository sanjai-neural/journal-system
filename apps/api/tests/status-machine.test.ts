import { PaperStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  PAPER_STATUS_TRANSITIONS,
  TERMINAL_STATUSES,
  WITHDRAWABLE_STATUSES,
  assertTransition,
  canTransition,
  statusForDecision,
} from '../src/modules/papers/paper-status.machine.js';

const ALL = Object.values(PaperStatus);

describe('paper status machine (AGENTS.md §5.1)', () => {
  it('defines transitions for every status', () => {
    expect(Object.keys(PAPER_STATUS_TRANSITIONS).sort()).toEqual([...ALL].sort());
  });

  it('allows the documented happy path end to end', () => {
    const path: PaperStatus[] = [
      'DRAFT',
      'SUBMITTED',
      'ADMIN_SCREENING',
      'AWAITING_REVIEWER_ASSIGNMENT',
      'UNDER_REVIEW',
      'REVIEWS_COMPLETED',
      'DECISION_PENDING',
      'ACCEPTED',
      'IN_PRODUCTION',
      'PUBLISHED',
    ];
    for (let i = 0; i < path.length - 1; i++) {
      expect(canTransition(path[i], path[i + 1])).toBe(true);
    }
  });

  it('supports the revision loop (to re-review or direct decision)', () => {
    expect(canTransition('DECISION_PENDING', 'REVISION_REQUIRED')).toBe(true);
    expect(canTransition('REVISION_REQUIRED', 'REVISION_SUBMITTED')).toBe(true);
    expect(canTransition('REVISION_SUBMITTED', 'UNDER_REVIEW')).toBe(true);
    expect(canTransition('REVISION_SUBMITTED', 'DECISION_PENDING')).toBe(true);
  });

  it('forbids skipping stages', () => {
    const forbidden: Array<[PaperStatus, PaperStatus]> = [
      ['DRAFT', 'ACCEPTED'],
      ['SUBMITTED', 'UNDER_REVIEW'],
      ['SUBMITTED', 'ACCEPTED'],
      ['ADMIN_SCREENING', 'UNDER_REVIEW'],
      ['UNDER_REVIEW', 'DECISION_PENDING'],
      ['DECISION_PENDING', 'IN_PRODUCTION'],
      ['REJECTED', 'ACCEPTED'],
      ['ACCEPTED', 'PUBLISHED'],
      ['REVISION_REQUIRED', 'UNDER_REVIEW'],
    ];
    for (const [from, to] of forbidden) {
      expect(canTransition(from, to)).toBe(false);
      expect(() => assertTransition(from, to)).toThrowError(/Invalid paper status transition/);
    }
  });

  it('enforces the publication gate (Rule 14): only accepted (or accepted and paid) → IN_PRODUCTION → PUBLISHED', () => {
    const accepted = ['ACCEPTED', 'PAID_AWAITING_PUBLICATION'];
    for (const from of ALL) {
      expect(canTransition(from, 'IN_PRODUCTION')).toBe(accepted.includes(from));
      expect(canTransition(from, 'PAID_AWAITING_PUBLICATION')).toBe(from === 'ACCEPTED');
      expect(canTransition(from, 'ACCEPTED', { paymentReversed: true })).toBe(
        from === 'PAID_AWAITING_PUBLICATION',
      );
      expect(canTransition(from, 'PUBLISHED')).toBe(from === 'IN_PRODUCTION');
    }
    // not even an override may bypass the gate
    for (const from of ALL) {
      if (!accepted.includes(from))
        expect(canTransition(from, 'IN_PRODUCTION', { override: true })).toBe(false);
      if (from !== 'IN_PRODUCTION')
        expect(canTransition(from, 'PUBLISHED', { override: true })).toBe(false);
    }
  });

  it('only permits decision reversals through an explicit override', () => {
    expect(canTransition('REJECTED', 'ACCEPTED')).toBe(false);
    expect(canTransition('REJECTED', 'ACCEPTED', { override: true })).toBe(true);
    expect(canTransition('ACCEPTED', 'REJECTED', { override: true })).toBe(true);
    expect(canTransition('ACCEPTED', 'REVISION_REQUIRED', { override: true })).toBe(true);
    expect(canTransition('IN_PRODUCTION', 'ACCEPTED', { override: true })).toBe(false);
    expect(canTransition('PUBLISHED', 'REJECTED', { override: true })).toBe(false);
  });

  it('has no outgoing edges from terminal states', () => {
    for (const status of TERMINAL_STATUSES) {
      expect(PAPER_STATUS_TRANSITIONS[status]).toHaveLength(0);
    }
  });

  it('allows withdrawal requests only from in-flight, pre-production states', () => {
    for (const status of WITHDRAWABLE_STATUSES) {
      expect(canTransition(status, 'WITHDRAWAL_REQUESTED')).toBe(true);
    }
    for (const status of [
      'DRAFT',
      'DESK_REJECTED',
      'REJECTED',
      'IN_PRODUCTION',
      'PUBLISHED',
      'WITHDRAWN',
    ] as PaperStatus[]) {
      expect(canTransition(status, 'WITHDRAWAL_REQUESTED')).toBe(false);
    }
  });

  it('maps decision verdicts to resulting paper statuses', () => {
    expect(statusForDecision('ACCEPT')).toBe('ACCEPTED');
    expect(statusForDecision('REJECT')).toBe('REJECTED');
    expect(statusForDecision('MINOR_REVISION')).toBe('REVISION_REQUIRED');
    expect(statusForDecision('MAJOR_REVISION')).toBe('REVISION_REQUIRED');
  });
});
