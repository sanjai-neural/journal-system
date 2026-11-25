import type { EvaluatorCandidateDTO } from '@journal/shared-types';
import type { ComboboxOption } from '../ui/Combobox.js';
import { CONFLICT_LABEL } from '../../utils/labels.js';

/** Conflicts that are not absolute, or are explained in their own words below. */
const OWN_WORDS = new Set(['ALREADY_ASSIGNED_THIS_ROUND', 'SAME_AFFILIATION']);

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
 * they only decide what is greyed out and why, so an editor is never offered a choice that will be refused:
 *   - someone already in the other slot, or who was removed from or declined this round, is disabled;
 *   - an absolute conflict (author, shared institution, declared conflict) or an unavailable evaluator is disabled;
 *   - same affiliation as an author, or being at capacity, can still be chosen but needs a written reason / confirmation.
 */
export function buildEvaluatorOptions(
  candidates: EvaluatorCandidateDTO[],
  ctx: OptionContext,
): ComboboxOption[] {
  return candidates.map((c) => {
    const detail = [c.email, c.affiliation, c.discipline].filter(Boolean).join(' · ');
    const base = {
      value: c.userId,
      label: c.name,
      detail,
      searchText: c.specializations.join(' '),
    };

    if (c.userId === ctx.currentId) return base;
    if (c.userId === ctx.otherId) {
      return {
        ...base,
        disabled: true,
        disabledReason: `Already assigned to Evaluator ${ctx.otherSlot}`,
      };
    }
    if (c.conflicts.includes('ALREADY_ASSIGNED_THIS_ROUND')) {
      return { ...base, disabled: true, disabledReason: 'Previously removed from this round' };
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
  });
}
