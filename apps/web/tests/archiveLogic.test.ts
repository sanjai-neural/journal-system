import { describe, expect, it } from 'vitest';
import {
  fromLocalInput,
  moveItem,
  pageRangeText,
  scheduleProblem,
  suggestNextIssue,
  suggestNextVolume,
  toLocalInput,
} from '../src/components/admin/archive/logic.js';
import { placementText } from '../src/components/archive/placement.js';
import { PORTAL_NAV } from '../src/components/layout/PortalLayout.js';

describe('issue builder logic', () => {
  it('moves one article and leaves the list alone for impossible moves', () => {
    const list = ['a', 'b', 'c', 'd'];
    expect(moveItem(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(list, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveItem(list, 1, 1)).toBe(list);
    expect(moveItem(list, 0, -1)).toBe(list);
    expect(moveItem(list, 3, 4)).toBe(list);
    expect(list).toEqual(['a', 'b', 'c', 'd']);
  });

  it('suggests the next free issue number; the usual count is only a hint', () => {
    const volume = { id: 'v', number: 7 };
    const issues = [
      { volumeId: 'v', number: 1 },
      { volumeId: 'v', number: 4 },
      { volumeId: 'other', number: 9 },
    ];
    expect(suggestNextIssue(volume, [], 4)).toMatchObject({ number: 1, hint: null });
    expect(suggestNextIssue(volume, issues, null)).toMatchObject({ number: 5, hint: null });
    expect(suggestNextIssue(volume, issues, 6)).toMatchObject({ number: 5, hint: null });
    const beyond = suggestNextIssue(volume, issues, 4);
    expect(beyond.number).toBe(5); // never capped
    expect(beyond.hint).toContain('usually has 4 issues');
    expect(beyond.hint).toContain('You can still create issue 5');
  });

  it('suggests the next volume, never going back in years', () => {
    expect(suggestNextVolume([], 2026)).toEqual({ number: 1, year: 2026 });
    expect(
      suggestNextVolume(
        [
          { number: 2, year: 2025 },
          { number: 11, year: 2027 },
        ],
        2026,
      ),
    ).toEqual({ number: 12, year: 2027 });
  });

  it('reads and writes the schedule field in the editor’s time zone, and wants the future', () => {
    const iso = new Date(2027, 2, 5, 9, 30).toISOString();
    expect(toLocalInput(iso)).toBe('2027-03-05T09:30');
    expect(fromLocalInput('2027-03-05T09:30')).toBe(iso);
    expect(toLocalInput(null)).toBe('');
    expect(fromLocalInput('2027-03-05')).toBeNull();
    const now = new Date(2027, 2, 5, 9, 30);
    expect(scheduleProblem('', now)).toBe('Choose a date and time.');
    expect(scheduleProblem('2027-03-05T09:30', now)).toBe(
      'The release time must be in the future.',
    );
    expect(scheduleProblem('2027-03-05T09:31', now)).toBeNull();
  });

  it('words page ranges and placements', () => {
    expect(pageRangeText(null, null)).toBe('—');
    expect(pageRangeText(3, 9)).toBe('3–9');
    expect(pageRangeText(3, null)).toBe('3–?');
    expect(
      placementText({ volume: 2, issue: 3, startPage: 1, endPage: 9, articleNumber: null }),
    ).toBe('Vol. 2, Issue 3, pp. 1–9');
    expect(
      placementText({
        volume: null,
        issue: null,
        startPage: null,
        endPage: null,
        articleNumber: 'e7',
      }),
    ).toBe('Online First, Article e7');
  });

  it('has the three archive pages in the admin menu', () => {
    const group = PORTAL_NAV.ADMIN.find((i) => i.label === 'Archive Settings')!;
    expect(group.children!.map((c) => c.to)).toEqual([
      '/admin/archive/settings',
      '/admin/archive/issues',
      '/admin/archive/unassigned',
    ]);
    for (const role of ['AUTHOR', 'EVALUATOR'] as const) {
      expect(JSON.stringify(PORTAL_NAV[role].map((i) => i.to))).not.toContain('/admin');
    }
  });
});
