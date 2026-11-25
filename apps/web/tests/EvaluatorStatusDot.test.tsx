import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import {
  DOT_LABEL,
  DOT_STYLE,
  EvaluatorStatusLegend,
  StatusMark,
  describeStatus,
  type DotStatus,
} from '../src/components/admin/EvaluatorStatusDot.js';

const STATUSES: DotStatus[] = ['INVITED', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'DECLINED'];

/** WCAG relative luminance and contrast ratio of two #rrggbb colours. */
const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('evaluator status dots', () => {
  afterEach(cleanup);

  it('uses the requested colour family for each state', () => {
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const [yr, yg, yb] = rgb(DOT_STYLE.IN_PROGRESS.fill);
    expect(yr).toBeGreaterThan(200);
    expect(yg).toBeGreaterThan(180);
    expect(yb).toBeLessThan(80); // yellow
    for (const s of ['ACCEPTED', 'SUBMITTED'] as const) {
      const [r, g, b] = rgb(DOT_STYLE[s].fill);
      expect(g).toBeGreaterThan(Math.max(r, b)); // green
    }
    const [gr, gg, gb] = rgb(DOT_STYLE.INVITED.edge);
    expect(Math.max(gr, gg, gb) - Math.min(gr, gg, gb)).toBeLessThan(50); // grey
    const [rr, rg, rb] = rgb(DOT_STYLE.DECLINED.fill);
    expect(rr).toBeGreaterThan(Math.max(rg, rb) * 3); // red
  });

  it('never relies on colour: every state has a different shape', () => {
    const shapes = STATUSES.map((s) => DOT_STYLE[s].shape);
    expect(new Set(shapes).size).toBe(STATUSES.length);
    for (const status of STATUSES) {
      const { container } = render(<StatusMark status={status} />);
      const svg = container.querySelector('svg')!;
      expect(svg).toHaveAttribute('data-shape', DOT_STYLE[status].shape);
      expect(svg).toHaveAttribute('width', '12');
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      cleanup();
    }
  });

  it.each(STATUSES)(
    '%s: the dot has at least 3:1 contrast with the page and the hovered row',
    (status) => {
      const { edge } = DOT_STYLE[status];
      expect(contrast(edge, '#ffffff')).toBeGreaterThanOrEqual(3);
      expect(contrast(edge, '#f8fafc')).toBeGreaterThanOrEqual(3); // slate-50 row hover
    },
  );

  it.each(['IN_PROGRESS', 'SUBMITTED', 'DECLINED'] as const)(
    '%s: the icon inside the dot has at least 3:1 contrast with its fill',
    (status) => {
      expect(contrast(DOT_STYLE[status].glyph, DOT_STYLE[status].fill)).toBeGreaterThanOrEqual(3);
    },
  );

  it('shows a word only for people who have not accepted', () => {
    expect(DOT_LABEL).toEqual({ INVITED: 'Invited', DECLINED: 'Declined' });
  });

  it('describes each state with its date, and claims no date it does not have', () => {
    const dates = {
      invitedAt: '2026-11-20T12:00:00.000Z',
      respondedAt: '2026-11-22T12:00:00.000Z',
      submittedAt: '2026-11-24T12:00:00.000Z',
      declinedAt: '2026-11-23T12:00:00.000Z',
    };
    expect(describeStatus('INVITED', dates)).toBe('Invited on 20 Nov 2026, waiting for an answer');
    expect(describeStatus('ACCEPTED', dates)).toBe('Accepted on 22 Nov 2026 (plain green)');
    expect(describeStatus('IN_PROGRESS', dates)).toBe('Reviewing; accepted on 22 Nov 2026');
    expect(describeStatus('SUBMITTED', dates)).toBe(
      'Review submitted on 24 Nov 2026 (green with a check mark)',
    );
    expect(describeStatus('DECLINED', dates)).toBe('Declined on 23 Nov 2026');
    expect(describeStatus('SUBMITTED', {})).toBe('Review submitted (green with a check mark)');
  });

  it('has a legend naming every dot, with the same marks', () => {
    render(<EvaluatorStatusLegend />);
    const legend = screen.getByRole('list', { name: 'Evaluator status:' });
    const items = within(legend).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      'Invited',
      'Accepted',
      'Reviewing',
      'Review submitted',
      'Declined',
    ]);
    expect(items.map((i) => i.querySelector('svg')!.getAttribute('data-shape'))).toEqual([
      'ring',
      'disc',
      'clock',
      'check',
      'cross',
    ]);
  });
});
