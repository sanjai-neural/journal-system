import type { EvaluatorCandidateDTO } from '@journal/shared-types';
import type { SearchOption } from '../ui/SearchList.js';
import { CONFLICT_LABEL } from '../../utils/labels.js';

/** Conflicts that are not absolute, or are explained in their own words below. */
const OWN_WORDS = new Set([
  'ALREADY_ASSIGNED_THIS_ROUND',
  'DECLINED_THIS_ROUND',
  'SAME_AFFILIATION',
]);

export interface OptionContext {
  /** The evaluator currently in this slot (the selected value), if any. */
  currentId: string | null;
  /** The evaluator currently in the other slot, if any. */
  otherId: string | null;
  /** Which slot the other one is, for the explanation ("Already assigned to Evaluator 2"). */
  otherSlot: 1 | 2;
}

/**
 * Turns the per-paper candidate list into dropdown options. The backend enforces every one of these rules again; here
 * they only decide the order, what is greyed out and why, so an editor is never offered a choice that will be refused.
 * Eligible evaluators come first, then those needing a confirmation, then the current one, then the ineligible:
 *   - someone already in the other slot, or who declined this round, is disabled (someone an editor removed is not:
 *     they can be invited again);
 *   - an absolute conflict (author, shared institution, declared conflict) or an unavailable evaluator is disabled;
 *   - same affiliation as an author, or being at capacity, can still be chosen but needs a written reason / confirmation.
 */
export function buildEvaluatorOptions(
  candidates: EvaluatorCandidateDTO[],
  ctx: OptionContext,
): SearchOption[] {
  // 0 eligible, 1 eligible after a confirmation, 2 the current one, 3 ineligible (stable within each group)
  const rank = (o: SearchOption, c: EvaluatorCandidateDTO): number =>
    c.userId === ctx.currentId ? 2 : o.disabled ? 3 : o.note ? 1 : 0;
  return candidates
    .map((c) => {
      const option = toOption(c, ctx);
      return { option, rank: rank(option, c) };
    })
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.option);
}

function toOption(c: EvaluatorCandidateDTO, ctx: OptionContext): SearchOption {
  const detail = [c.email, c.affiliation, c.discipline].filter(Boolean).join(' · ');
  const base = {
    value: c.userId,
    label: c.name,
    detail,
    searchText: c.specializations.join(' '),
  };

  if (c.userId === ctx.currentId) {
    return { ...base, disabled: true, disabledReason: 'Currently in this slot' };
  }
  if (c.userId === ctx.otherId) {
    return {
      ...base,
      disabled: true,
      disabledReason: `Already assigned to Evaluator ${ctx.otherSlot}`,
    };
  }
  if (c.conflicts.includes('DECLINED_THIS_ROUND')) {
    return { ...base, disabled: true, disabledReason: 'Declined this round' };
  }
  if (c.conflicts.includes('ALREADY_ASSIGNED_THIS_ROUND')) {
    return { ...base, disabled: true, disabledReason: 'Already assigned in this round' };
  }
  const absolute = c.conflicts.filter((x) => !OWN_WORDS.has(x));
  if (absolute.length > 0) {
    return {
      ...base,
      disabled: true,
      disabledReason: `Conflict of interest: ${absolute.map((x) => CONFLICT_LABEL[x] ?? x).join('; ')}`,
    };
  }
  if (!c.isAvailable || c.warnings.includes('UNAVAILABLE')) {
    return { ...base, disabled: true, disabledReason: 'Marked unavailable' };
  }

  const notes: string[] = [];
  if (c.canOverride) notes.push('Same affiliation as an author: needs a written reason');
  if (c.warnings.includes('AT_CAPACITY')) notes.push('At review capacity: needs confirmation');
  return notes.length > 0 ? { ...base, note: notes.join('. ') } : base;
}
