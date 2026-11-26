import React from 'react';
import type { IssueStatus, VolumeStatus } from '@journal/shared-types';

/** Coloured AND worded: colour is only a second cue. Every pair is AA on its own background. */
export const ISSUE_STATUS_STYLE: Record<IssueStatus, { label: string; style: string }> = {
  DRAFT: { label: 'Draft', style: 'bg-slate-100 text-slate-800 border-slate-300' },
  OPEN: { label: 'Open', style: 'bg-blue-100 text-blue-800 border-blue-300' },
  SCHEDULED: { label: 'Scheduled', style: 'bg-amber-100 text-amber-900 border-amber-400' },
  RELEASED: { label: 'Released', style: 'bg-green-800 text-white border-green-900' },
  CLOSED: { label: 'Closed', style: 'bg-gray-200 text-gray-800 border-gray-400' },
};
export const VOLUME_STATUS_STYLE: Record<VolumeStatus, { label: string; style: string }> = {
  DRAFT: ISSUE_STATUS_STYLE.DRAFT,
  OPEN: ISSUE_STATUS_STYLE.OPEN,
  CLOSED: ISSUE_STATUS_STYLE.CLOSED,
};

const BOX =
  'inline-block whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-semibold leading-4';

export const IssueStatusBadge: React.FC<{ status: IssueStatus }> = ({ status }) => (
  <span data-issue-status={status} className={`${BOX} ${ISSUE_STATUS_STYLE[status].style}`}>
    {ISSUE_STATUS_STYLE[status].label}
  </span>
);

export const VolumeStatusBadge: React.FC<{ status: VolumeStatus }> = ({ status }) => (
  <span data-volume-status={status} className={`${BOX} ${VOLUME_STATUS_STYLE[status].style}`}>
    {VOLUME_STATUS_STYLE[status].label}
  </span>
);
