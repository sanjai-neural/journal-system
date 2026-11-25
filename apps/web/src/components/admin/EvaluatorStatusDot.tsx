import React, { useId } from 'react';
import type { AssignmentStatus } from '@journal/shared-types';
import { formatTableDate } from '../../utils/format.js';

/** The assignment states shown as a dot. A cancelled (removed) assignment has no dot. */
export type DotStatus = Exclude<AssignmentStatus, 'CANCELLED'>;

/**
 * Colour is never the only cue: every state also has its own shape (ring, plain disc, check, clock, cross).
 * `edge` is the colour that separates the dot from the page and must reach 3:1 against it (checked by a unit test);
 * plain yellow cannot, so the reviewing dot has a dark gold rim.
 */
export const DOT_STYLE: Record<
  DotStatus,
  {
    word: string;
    shape: 'ring' | 'disc' | 'check' | 'clock' | 'cross';
    fill: string;
    edge: string;
    glyph: string;
  }
> = {
  INVITED: { word: 'invited', shape: 'ring', fill: '#ffffff', edge: '#64748b', glyph: '#64748b' },
  ACCEPTED: { word: 'accepted', shape: 'disc', fill: '#15803d', edge: '#15803d', glyph: '#ffffff' },
  IN_PROGRESS: {
    word: 'reviewing',
    shape: 'clock',
    fill: '#facc15',
    edge: '#854d0e',
    glyph: '#422006',
  },
  SUBMITTED: {
    word: 'review submitted',
    shape: 'check',
    fill: '#15803d',
    edge: '#15803d',
    glyph: '#ffffff',
  },
  DECLINED: {
    word: 'declined',
    shape: 'cross',
    fill: '#dc2626',
    edge: '#dc2626',
    glyph: '#ffffff',
  },
};

/** Only people who have not accepted get a visible word next to the dot. */
export const DOT_LABEL: Partial<Record<DotStatus, string>> = {
  INVITED: 'Invited',
  DECLINED: 'Declined',
};

interface Dates {
  invitedAt?: string | null;
  respondedAt?: string | null;
  submittedAt?: string | null;
  declinedAt?: string | null;
}

/** The full status and its date, for the tooltip. No start-of-review time is stored, so none is claimed. */
export function describeStatus(status: DotStatus, dates: Dates): string {
  const on = (iso?: string | null) => (iso ? ` on ${formatTableDate(iso)}` : '');
  switch (status) {
    case 'INVITED':
      return `Invited${on(dates.invitedAt)}, waiting for an answer`;
    case 'ACCEPTED':
      return `Accepted${on(dates.respondedAt)} (plain green)`;
    case 'IN_PROGRESS':
      return `Reviewing; accepted${on(dates.respondedAt)}`;
    case 'SUBMITTED':
      return `Review submitted${on(dates.submittedAt)} (green with a check mark)`;
    case 'DECLINED':
      return `Declined${on(dates.declinedAt)}`;
  }
}

/** The bare 12 px mark (decorative: whoever uses it supplies the words). */
export const StatusMark: React.FC<{ status: DotStatus }> = ({ status }) => {
  const { shape, fill, edge, glyph } = DOT_STYLE[status];
  return (
    <svg
      viewBox="0 0 12 12"
      width="12"
      height="12"
      aria-hidden="true"
      focusable="false"
      data-shape={shape}
      className="flex-shrink-0"
    >
      {shape === 'ring' ? (
        <circle cx="6" cy="6" r="4.75" fill={fill} stroke={edge} strokeWidth="2" />
      ) : (
        <circle cx="6" cy="6" r="5.5" fill={fill} stroke={edge} strokeWidth="1" />
      )}
      {shape === 'check' ? (
        <path
          d="M3.2 6.2l1.9 1.9 3.7-4"
          fill="none"
          stroke={glyph}
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
      {shape === 'clock' ? (
        <path
          d="M6 3v3.2l2 1.2"
          fill="none"
          stroke={glyph}
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
      {shape === 'cross' ? (
        <path
          d="M3.9 3.9l4.2 4.2M8.1 3.9L3.9 8.1"
          fill="none"
          stroke={glyph}
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      ) : null}
    </svg>
  );
};

interface Props {
  status: DotStatus;
  /** Who the dot is about: part of its accessible name, e.g. "Demo Evaluator, reviewing". */
  person: string;
  /** Tooltip text (full status and date). */
  tooltip: string;
}

/** A focusable status dot with an accessible name and a tooltip on hover and keyboard focus. */
export const EvaluatorStatusDot: React.FC<Props> = ({ status, person, tooltip }) => {
  const tooltipId = useId();
  const label = DOT_LABEL[status];
  return (
    <span
      tabIndex={0}
      role="img"
      aria-label={`${person}, ${DOT_STYLE[status].word}`}
      aria-describedby={tooltipId}
      data-status={status}
      className="group relative flex h-6 items-center gap-1 justify-self-start rounded px-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
    >
      <StatusMark status={status} />
      {label ? (
        <span aria-hidden="true" className="text-xs leading-4 text-slate-600">
          {label}
        </span>
      ) : null}
      <span
        id={tooltipId}
        role="tooltip"
        className="pointer-events-none invisible absolute bottom-full right-0 z-20 mb-1 w-max max-w-[16rem] rounded-md bg-slate-900 px-2 py-1 text-left text-xs font-normal normal-case leading-4 text-white shadow-lg group-hover:visible group-focus-visible:visible"
      >
        {tooltip}
      </span>
    </span>
  );
};

const LEGEND: Array<[DotStatus, string]> = [
  ['INVITED', 'Invited'],
  ['ACCEPTED', 'Accepted'],
  ['IN_PROGRESS', 'Reviewing'],
  ['SUBMITTED', 'Review submitted'],
  ['DECLINED', 'Declined'],
];

/** The key to the dots, always visible under the list. */
export const EvaluatorStatusLegend: React.FC = () => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 px-4 py-2 text-xs text-slate-600">
    <span id="evaluator-legend" className="font-semibold text-slate-700">
      Evaluator status:
    </span>
    <ul aria-labelledby="evaluator-legend" className="flex flex-wrap gap-x-4 gap-y-1">
      {LEGEND.map(([status, text]) => (
        <li key={status} className="flex items-center gap-1.5">
          <StatusMark status={status} />
          {text}
        </li>
      ))}
    </ul>
  </div>
);
