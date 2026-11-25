import { describe, expect, it } from 'vitest';
import type { EvaluatorCandidateDTO } from '@journal/shared-types';
import { buildEvaluatorOptions } from '../src/components/admin/evaluatorOptions.js';

const candidate = (
  over: Partial<EvaluatorCandidateDTO> & { userId: string },
): EvaluatorCandidateDTO => ({
  name: over.userId.toUpperCase(),
  email: `${over.userId}@example.org`,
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

const ctx = { currentId: 'cur', otherId: 'oth', otherSlot: 2 as const };
const build = (c: Partial<EvaluatorCandidateDTO> & { userId: string }) =>
  buildEvaluatorOptions([candidate(c)], ctx)[0];

describe('buildEvaluatorOptions', () => {
  it('leaves an ordinary evaluator selectable, with a searchable detail line', () => {
    const o = build({ userId: 'ok', specializations: ['Cryptography'] });
    expect(o).toMatchObject({ value: 'ok', label: 'OK', searchText: 'Cryptography' });
    expect(o.detail).toBe('ok@example.org · Somewhere · Computer Science');
    expect(o.disabled).toBeUndefined();
  });

  it('marks the current evaluator as such, rather than as already in the round', () => {
    const o = build({
      userId: 'cur',
      conflicts: ['ALREADY_ASSIGNED_THIS_ROUND'],
      isEligible: false,
    });
    expect(o).toMatchObject({ disabled: true, disabledReason: 'Currently in this slot' });
  });

  it('lists eligible evaluators first, then those needing confirmation, then the current one, then the rest', () => {
    const list = buildEvaluatorOptions(
      [
        candidate({ userId: 'author', conflicts: ['IS_AUTHOR'], isEligible: false }),
        candidate({ userId: 'full', warnings: ['AT_CAPACITY'] }),
        candidate({ userId: 'cur' }),
        candidate({ userId: 'ok1' }),
        candidate({ userId: 'away', isAvailable: false }),
        candidate({ userId: 'ok2' }),
      ],
      ctx,
    );
    expect(list.map((o) => o.value)).toEqual(['ok1', 'ok2', 'full', 'cur', 'author', 'away']);
  });

  it('disables the evaluator of the other slot and says which slot', () => {
    const o = build({
      userId: 'oth',
      conflicts: ['ALREADY_ASSIGNED_THIS_ROUND'],
      isEligible: false,
    });
    expect(o).toMatchObject({ disabled: true, disabledReason: 'Already assigned to Evaluator 2' });
  });

  it('disables someone who declined this round, saying so', () => {
    const o = build({ userId: 'no', conflicts: ['DECLINED_THIS_ROUND'], isEligible: false });
    expect(o).toMatchObject({ disabled: true, disabledReason: 'Declined this round' });
  });

  it('leaves someone an editor removed from the round selectable (the backend reports no conflict)', () => {
    const o = build({ userId: 'removed', conflicts: [], isEligible: true });
    expect(o.disabled).toBeUndefined();
    expect(o.disabledReason).toBeUndefined();
  });

  it('disables anyone else who already holds an assignment in the round', () => {
    const o = build({
      userId: 'busy',
      conflicts: ['ALREADY_ASSIGNED_THIS_ROUND'],
      isEligible: false,
    });
    expect(o).toMatchObject({ disabled: true, disabledReason: 'Already assigned in this round' });
  });

  it.each([
    ['IS_AUTHOR', 'Author / co-author'],
    ['SHARED_INSTITUTION_DOMAIN', 'Shares institutional e-mail domain'],
    ['DECLARED_CONFLICT', 'Declared conflict of interest'],
  ])('disables an absolute conflict (%s)', (code, label) => {
    const o = build({ userId: 'x', conflicts: [code], isEligible: false });
    expect(o).toMatchObject({ disabled: true });
    expect(o.disabledReason).toBe(`Conflict of interest: ${label}`);
  });

  it('disables an unavailable evaluator', () => {
    expect(build({ userId: 'x', isAvailable: false })).toMatchObject({
      disabled: true,
      disabledReason: 'Marked unavailable',
    });
    expect(build({ userId: 'x', warnings: ['UNAVAILABLE'] })).toMatchObject({ disabled: true });
  });

  it('lets same-affiliation and at-capacity evaluators be chosen, but says what that needs', () => {
    const affil = build({
      userId: 'x',
      conflicts: ['SAME_AFFILIATION'],
      isEligible: false,
      canOverride: true,
    });
    expect(affil.disabled).toBeUndefined();
    expect(affil.note).toMatch(/Same affiliation as an author: needs a written reason/);

    const full = build({ userId: 'y', warnings: ['AT_CAPACITY'] });
    expect(full.disabled).toBeUndefined();
    expect(full.note).toMatch(/At review capacity: needs confirmation/);

    const both = build({
      userId: 'z',
      conflicts: ['SAME_AFFILIATION'],
      canOverride: true,
      isEligible: false,
      warnings: ['AT_CAPACITY'],
    });
    expect(both.note).toMatch(/written reason.*capacity|capacity/s);
  });

  it('a same-affiliation evaluator who also has an absolute conflict stays disabled', () => {
    const o = build({
      userId: 'x',
      conflicts: ['SAME_AFFILIATION', 'IS_AUTHOR'],
      isEligible: false,
      canOverride: false,
    });
    expect(o.disabled).toBe(true);
  });
});
