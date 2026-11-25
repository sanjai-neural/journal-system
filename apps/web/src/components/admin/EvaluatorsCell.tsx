import React from 'react';
import { Link } from 'react-router-dom';
import type { AdminPaperListItemDTO } from '@journal/shared-types';
import { SlotRow } from './SlotRow.js';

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
    <div className="flex h-[60px] min-w-0 flex-col justify-center gap-1">
      <SlotRow paper={paper} slot={first} other={second} />
      <SlotRow paper={paper} slot={second} other={first} />
    </div>
  );
};
