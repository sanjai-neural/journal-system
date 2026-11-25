import React from 'react';
import type { AssignmentStatus } from '@journal/shared-types';
import { Badge } from '../ui/index.js';
import type { Tone } from '../../utils/labels.js';

export interface ProfileCardPerson {
  name: string;
  salutation?: string | null;
  email: string;
  affiliation?: string | null;
  department?: string | null;
  discipline?: string | null;
}

/** What each assignment status is called on the card. "Reviewing" = the evaluator has started the review. */
export const SLOT_STATUS: Record<AssignmentStatus, { label: string; tone: Tone }> = {
  INVITED: { label: 'Invited', tone: 'amber' },
  ACCEPTED: { label: 'Accepted', tone: 'sky' },
  IN_PROGRESS: { label: 'Reviewing', tone: 'indigo' },
  SUBMITTED: { label: 'Submitted', tone: 'emerald' },
  DECLINED: { label: 'Declined', tone: 'rose' },
  CANCELLED: { label: 'Removed', tone: 'slate' },
};

/** Up to two initials from a name; there is no photo field, so an initials avatar is all we can honestly show. */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '';
  return (first + last).toUpperCase();
}

/** Decorative initials circle (hidden from assistive technology; the name is always next to it). */
export const EvaluatorAvatar: React.FC<{ name: string; size?: 'sm' | 'md' }> = ({
  name,
  size = 'md',
}) => (
  <span
    aria-hidden="true"
    className={`flex flex-shrink-0 items-center justify-center rounded-full bg-indigo-100 font-bold text-indigo-900 ${
      size === 'sm' ? 'h-6 w-6 text-[10px]' : 'h-9 w-9 text-xs'
    }`}
  >
    {initialsOf(name)}
  </span>
);

interface Props {
  person: ProfileCardPerson;
  status?: AssignmentStatus;
}

/**
 * Admin-only profile card for one evaluator: initials avatar, name, e-mail, affiliation/department and discipline.
 * Only fields that exist are shown; nothing is invented.
 */
export const EvaluatorProfileCard: React.FC<Props> = ({ person, status }) => {
  const heading = [person.salutation, person.name].filter(Boolean).join(' ');
  const designation = [person.affiliation, person.department].filter(Boolean).join(' · ');
  return (
    <div className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
      <EvaluatorAvatar name={person.name} />
      <div className="min-w-0 flex-1 text-xs">
        <p className="font-semibold text-slate-900">{heading}</p>
        <p className="text-slate-700 [overflow-wrap:anywhere]">{person.email}</p>
        {designation ? <p className="text-slate-700">{designation}</p> : null}
        {person.discipline ? <p className="text-slate-600">{person.discipline}</p> : null}
        <div className="mt-1.5">
          {status ? (
            <Badge tone={SLOT_STATUS[status].tone}>{SLOT_STATUS[status].label}</Badge>
          ) : null}
        </div>
      </div>
    </div>
  );
};
