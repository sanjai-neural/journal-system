import React from 'react';
import { PaperStatus } from '@journal/shared-types';

interface PaperStatusBadgeProps {
  status: PaperStatus | string;
  className?: string;
  /** One line, smaller padding and sentence case: for dense tables. */
  compact?: boolean;
}

/** Statuses too long for one line in a dense table get a short visible label; the full words stay available. */
const SHORT_LABEL: Record<string, string> = {
  AWAITING_REVIEWER_ASSIGNMENT: 'AWAITING REVIEWERS',
  PAID_AWAITING_PUBLICATION: 'PAID',
};

/**
 * The one source of paper status colours: change them here and every badge in the app follows. Each pair is text on its
 * own background at WCAG AA (4.5:1) or better, checked by a unit test. The words are always shown, so colour is only a
 * second cue (which is why a few related states may share one).
 */
export const PAPER_STATUS_STYLE: Record<PaperStatus, string> = {
  DRAFT: 'bg-slate-100 text-slate-800 border-slate-300',
  SUBMITTED: 'bg-blue-100 text-blue-800 border-blue-300',
  ADMIN_SCREENING: 'bg-amber-100 text-amber-800 border-amber-300',
  DESK_REJECTED: 'bg-red-100 text-red-800 border-red-300',
  // one step darker than screening's usual tint, so the two amber-family stages stay visually distinct
  AWAITING_REVIEWER_ASSIGNMENT: 'bg-amber-200 text-amber-900 border-amber-400',
  // shares submitted's blue: both are "in the editorial queue, not yet decided"; the label is the cue
  UNDER_REVIEW: 'bg-blue-100 text-blue-800 border-blue-300',
  REVIEWS_COMPLETED: 'bg-purple-100 text-purple-800 border-purple-300',
  DECISION_PENDING: 'bg-purple-100 text-purple-800 border-purple-300',
  REVISION_REQUIRED: 'bg-orange-100 text-orange-800 border-orange-300',
  REVISION_SUBMITTED: 'bg-teal-100 text-teal-800 border-teal-300',
  ACCEPTED: 'bg-green-100 text-green-800 border-green-300',
  // shares accepted's green: still accepted, now also paid
  PAID_AWAITING_PUBLICATION: 'bg-green-100 text-green-800 border-green-300',
  IN_PRODUCTION: 'bg-cyan-100 text-cyan-800 border-cyan-300',
  PUBLISHED: 'bg-green-800 text-white border-green-900',
  REJECTED: 'bg-red-100 text-red-800 border-red-300',
  // grey with an amber edge and amber words: on its way to "withdrawn", still waiting for an editor
  WITHDRAWAL_REQUESTED: 'bg-stone-200 text-amber-900 border-amber-600',
  WITHDRAWN: 'bg-gray-100 text-gray-700 border-gray-300',
};

const UNKNOWN_STYLE = 'bg-slate-100 text-slate-700 border-slate-200';

export const PaperStatusBadge: React.FC<PaperStatusBadgeProps> = ({
  status,
  className = '',
  compact = false,
}) => {
  const style = PAPER_STATUS_STYLE[status as PaperStatus] ?? UNKNOWN_STYLE;

  const formatStatus = (s: string) => {
    return s.replace(/_/g, ' ');
  };

  if (compact) {
    const full = formatStatus(status);
    const short = SHORT_LABEL[status];
    return (
      <span
        data-paper-status={status}
        title={short ? full.charAt(0) + full.slice(1).toLowerCase() : undefined}
        // one fixed width for every status, one line; lowercase + first-letter gives sentence case while the text
        // itself stays as written
        className={`inline-block w-[140px] whitespace-nowrap rounded-md border px-1.5 text-center text-xs font-normal lowercase leading-5 first-letter:uppercase ${style} ${className}`}
      >
        {short ? (
          <>
            <span aria-hidden="true">{short}</span>
            <span className="sr-only">{full}</span>
          </>
        ) : (
          full
        )}
      </span>
    );
  }

  return (
    <span
      data-paper-status={status}
      className={`inline-flex items-center whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider ${style} ${className}`}
    >
      {formatStatus(status)}
    </span>
  );
};
