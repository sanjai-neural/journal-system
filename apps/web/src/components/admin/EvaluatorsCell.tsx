import React, { useId } from 'react';
import { Link } from 'react-router-dom';
import type { AdminPaperListItemDTO } from '@journal/shared-types';
import { EvaluatorSlotCell } from './EvaluatorSlotCell.js';

/** The "Evaluators" cell of one submissions-table row: Evaluator 1 and Evaluator 2 stacked, plus why they may be locked. */
export const EvaluatorsCell: React.FC<{ paper: AdminPaperListItemDTO }> = ({ paper }) => {
  const explainId = useId();
  const [first, second] = paper.slots;
  return (
    <div className="min-w-[17rem] space-y-4">
      <EvaluatorSlotCell paper={paper} slot={first} other={second} explainId={explainId} />
      <EvaluatorSlotCell paper={paper} slot={second} other={first} explainId={explainId} />
      {paper.assignmentAccess === 'NEEDS_SCREENING' ? (
        <p id={explainId} className="text-xs text-slate-700">
          This manuscript has not been screened yet, so evaluators cannot be assigned.{' '}
          <Link
            to={`/admin/papers/${paper.id}`}
            className="font-semibold text-indigo-700 underline hover:text-indigo-900"
          >
            Screen {paper.paperCode}
          </Link>
        </p>
      ) : paper.assignmentAccess === 'READ_ONLY' ? (
        <p id={explainId} className="text-xs text-slate-600">
          The review round is finished or the manuscript is closed, so evaluators are shown for
          reference only.
        </p>
      ) : null}
    </div>
  );
};
