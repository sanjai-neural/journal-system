import '@testing-library/jest-dom/vitest';
import React from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import colors from 'tailwindcss/colors';
import { PaperStatus } from '@journal/shared-types';
import { PAPER_STATUS_STYLE, PaperStatusBadge } from '../src/components/papers/PaperStatusBadge.js';

const STATUSES = Object.values(PaperStatus);

/** "bg-blue-100" → the hex Tailwind paints (the project does not override any of these palettes). */
const hex = (classes: string, prefix: 'bg' | 'text' | 'border'): string => {
  const token = classes.split(' ').find((c) => c.startsWith(`${prefix}-`));
  if (!token) throw new Error(`no ${prefix} class in "${classes}"`);
  if (token === `${prefix}-white`) return '#ffffff';
  const [, family, shade] = token.split('-');
  const value = (colors as unknown as Record<string, Record<string, string>>)[family]?.[shade];
  if (!value) throw new Error(`unknown colour ${token}`);
  return value;
};
const luminance = (value: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(value.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** The colour family asked for, per status. */
const FAMILY: Record<PaperStatus, string> = {
  DRAFT: 'slate',
  SUBMITTED: 'blue',
  ADMIN_SCREENING: 'amber',
  DESK_REJECTED: 'red',
  AWAITING_REVIEWER_ASSIGNMENT: 'amber',
  UNDER_REVIEW: 'blue',
  REVIEWS_COMPLETED: 'purple',
  DECISION_PENDING: 'purple',
  REVISION_REQUIRED: 'orange',
  REVISION_SUBMITTED: 'teal',
  ACCEPTED: 'green',
  PAID_AWAITING_PUBLICATION: 'green',
  IN_PRODUCTION: 'cyan',
  PUBLISHED: 'green',
  REJECTED: 'red',
  WITHDRAWAL_REQUESTED: 'stone',
  WITHDRAWN: 'gray',
};

describe('PaperStatusBadge', () => {
  afterEach(cleanup);

  it('has a colour for every paper status and nothing else', () => {
    expect(Object.keys(PAPER_STATUS_STYLE).sort()).toEqual([...STATUSES].sort());
  });

  it.each(STATUSES)('%s: the asked colour, with AA contrast on its own background', (status) => {
    const classes = PAPER_STATUS_STYLE[status];
    expect(classes).toMatch(new RegExp(`(^| )bg-${FAMILY[status]}-\\d+`));
    expect(contrast(hex(classes, 'text'), hex(classes, 'bg'))).toBeGreaterThanOrEqual(4.5);
  });

  it('tells the lookalikes apart', () => {
    // published is the dark green, accepted the light one
    expect(luminance(hex(PAPER_STATUS_STYLE.PUBLISHED, 'bg'))).toBeLessThan(0.15);
    expect(luminance(hex(PAPER_STATUS_STYLE.ACCEPTED, 'bg'))).toBeGreaterThan(0.7);
    // grey-amber is neither plain grey nor plain amber
    expect(PAPER_STATUS_STYLE.WITHDRAWAL_REQUESTED).toMatch(
      /bg-stone-.*text-amber-.*border-amber-/,
    );
    const looks = new Set(STATUSES.map((s) => PAPER_STATUS_STYLE[s]));
    // the four pairs the design shares: accepted/paid, the two rejections, the two "reviews are in" states, and
    // submitted/under review (both "in the editorial queue, not yet decided" — the label is the cue)
    expect(looks.size).toBe(STATUSES.length - 4);
  });

  it.each(STATUSES)('%s: both sizes show the words, on one line, in a box', (status) => {
    const words = status.replace(/_/g, ' ');
    for (const compact of [false, true]) {
      const { container } = render(<PaperStatusBadge status={status} compact={compact} />);
      const badge = container.firstElementChild as HTMLElement;
      expect(badge).toHaveAttribute('data-paper-status', status);
      expect(badge).toHaveClass('whitespace-nowrap', 'rounded-md', 'border');
      expect(badge).toHaveClass(...PAPER_STATUS_STYLE[status].split(' '));
      expect(screen.getByText(words)).toBeInTheDocument();
      cleanup();
    }
  });

  it('is the only place that colours a paper status', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(join(dir, entry.name));
        else if (entry.name.endsWith('.tsx')) files.push(join(dir, entry.name));
      }
    };
    walk(join(__dirname, '../src'));
    expect(files.length).toBeGreaterThan(40);
    // no component prints a paper status through the generic Badge
    const offenders = files.filter((file) =>
      /<Badge[^>]*>\s*\{(humanize\()?[\w.]*(paperStatus|paper\.status)\b/.test(
        readFileSync(file, 'utf8'),
      ),
    );
    expect(offenders).toEqual([]);
  });
});
