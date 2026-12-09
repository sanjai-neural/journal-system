import React from 'react';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import type { AdminPaperListItemDTO } from '@journal/shared-types';
import { SlotRow } from './SlotRow.js';

/** "This round re-invited the same two evaluators" (evaluator continuity): a small icon+text badge, never
 * colour alone, tucked in the corner of the fixed-height Evaluators cell so the row layout never changes. */
const ContinuityBadge: React.FC = () => (
  <span
    role="img"
    aria-label="This round continues the same review panel"
    title="Continued panel"
    className="absolute -right-1 -top-1 z-10 inline-flex items-center gap-0.5 rounded-full border border-indigo-200 bg-indigo-50 px-1 text-[9px] font-semibold leading-4 text-indigo-700"
  >
    <Users aria-hidden="true" className="h-2.5 w-2.5" />
  </span>
);

/**
 * The "Evaluators" cell of one submission: two single-line slots. Before screening there is nothing to assign, so the
 * cell is one quiet line that links to the screening page instead of two disabled controls.
 */
export const EvaluatorsCell: React.FC<{ paper: AdminPaperListItemDTO }> = ({ paper }) => {
  if (paper.assignmentAccess === 'NEEDS_SCREENING') {
    return (
      <p className="flex h-7 items-center text-sm lg:h-[60px]">
        <Link
          to={`/admin/papers/${paper.id}`}
          aria-label={`Screen first: ${paper.paperCode}`}
          className="rounded text-slate-600 underline underline-offset-2 hover:text-indigo-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
        >
          Screen first
        </Link>
      </p>
    );
  }
  const [first, second] = paper.slots;
  return (
    // two 28 px lines and a 4 px gap: the same 60 px as every other cell's tallest content, so no row stretches
    <div className="relative flex h-[60px] min-w-0 flex-col justify-center gap-1">
      {paper.openedViaContinuity ? <ContinuityBadge /> : null}
      <SlotRow paper={paper} slot={first} other={second} />
      <SlotRow paper={paper} slot={second} other={first} />
    </div>
  );
};
