import React from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Bell } from 'lucide-react';
import type {
  AdminPaperListItemDTO,
  EvaluatorSlotDTO,
  ReviewAgreement,
  ReviewRecommendation,
} from '@journal/shared-types';
import { useRemindEvaluator } from '../../../hooks/useAdmin.js';
import { formatTableDate } from '../../../utils/format.js';
import { RECOMMENDATION_LABEL } from '../../../utils/labels.js';

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600';
/** A one-line label in a rounded box. Every pair of colours is AA on its own background; the words carry the meaning. */
const BOX =
  'inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-xs leading-5';

export const RECOMMENDATION_STYLE: Record<ReviewRecommendation, string> = {
  ACCEPT: 'bg-green-100 text-green-800 border-green-300',
  MINOR_REVISION: 'bg-amber-100 text-amber-900 border-amber-300',
  MAJOR_REVISION: 'bg-orange-100 text-orange-900 border-orange-300',
  REJECT: 'bg-red-100 text-red-800 border-red-300',
};

export const AGREEMENT: Record<ReviewAgreement, { label: string; style: string }> = {
  BOTH_ACCEPT: { label: 'Both accept', style: 'bg-green-100 text-green-800 border-green-300' },
  MIXED: { label: 'Mixed', style: 'bg-amber-100 text-amber-900 border-amber-300' },
  BOTH_REJECT: { label: 'Both reject', style: 'bg-red-100 text-red-800 border-red-300' },
};

/** How many of the two reviews of the running round are in. */
export const submittedCount = (paper: AdminPaperListItemDTO): number =>
  paper.slots.filter((s) => s.assignment?.status === 'SUBMITTED').length;

export const ProgressCell: React.FC<{ paper: AdminPaperListItemDTO }> = ({ paper }) => (
  <p className="whitespace-nowrap tabular-nums">
    <span className="font-medium text-slate-900">{submittedCount(paper)}/2</span> submitted
  </p>
);

const DueLine: React.FC<{ paperCode: string; slot: EvaluatorSlotDTO }> = ({ paperCode, slot }) => {
  const remind = useRemindEvaluator();
  const a = slot.assignment;
  const saved = a && a.assignmentId !== 'pending';
  return (
    <li data-due={slot.slotNumber} className="flex h-7 items-center gap-1.5 whitespace-nowrap">
      {/* in the table the lines sit beside the evaluators; on a card the number says which is which */}
      <span aria-hidden="true" className="text-xs text-slate-600 xl:sr-only">
        {slot.slotNumber}
      </span>
      <span className="sr-only">Evaluator {slot.slotNumber}:</span>
      {!saved ? (
        <span className="text-slate-600">—</span>
      ) : a.status === 'SUBMITTED' ? (
        <span className="text-xs text-slate-600">Submitted {formatTableDate(a.submittedAt)}</span>
      ) : (
        <>
          <time dateTime={a.deadlineAt} className="tabular-nums">
            {formatTableDate(a.deadlineAt)}
          </time>
          {a.isOverdue ? (
            <span className={`${BOX} border-red-300 bg-red-100 font-semibold text-red-800`}>
              <AlertTriangle aria-hidden="true" className="h-3 w-3" />
              Overdue
            </span>
          ) : null}
          <button
            type="button"
            aria-label={`Remind ${a.evaluator.name} about ${paperCode}`}
            disabled={remind.isPending}
            onClick={() => remind.mutate(a.assignmentId)}
            className={`ml-auto inline-flex h-6 items-center gap-1 rounded px-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 hover:text-indigo-900 disabled:opacity-50 ${FOCUS}`}
          >
            {/* the table has no room for the icon beside the longest date and the overdue marker */}
            <Bell aria-hidden="true" className="h-3 w-3 xl:hidden" />
            Remind
          </button>
        </>
      )}
    </li>
  );
};

/** One line per evaluator, level with their line in the Evaluators column: due date, overdue marker, remind. */
export const DueCell: React.FC<{ paper: AdminPaperListItemDTO }> = ({ paper }) => (
  <ul aria-label={`Review due dates of ${paper.paperCode}`} className="space-y-1">
    {paper.slots.map((slot) => (
      <DueLine key={slot.slotNumber} paperCode={paper.paperCode} slot={slot} />
    ))}
  </ul>
);

/** Both recommendations side by side. Editors only. */
export const RecommendationsCell: React.FC<{ paper: AdminPaperListItemDTO }> = ({ paper }) => {
  const summary = paper.reviewSummary;
  if (!summary || summary.reviews.length === 0) {
    return (
      <p className="text-xs leading-4 text-slate-600">
        {summary?.isEditorOnly
          ? 'No external review: you chose to decide on this revision yourself.'
          : 'No reviews to show.'}
      </p>
    );
  }
  return (
    <ul aria-label={`Recommendations for ${paper.paperCode}`} className="grid grid-cols-2 gap-2">
      {summary.reviews.map((r) => (
        <li key={r.slotNumber} className="min-w-0">
          <p className="truncate text-xs leading-5 text-slate-600" title={r.evaluatorName}>
            <span className="sr-only">Evaluator {r.slotNumber}: </span>
            {r.evaluatorName}
          </p>
          <span className={`${BOX} ${RECOMMENDATION_STYLE[r.recommendation]}`}>
            {RECOMMENDATION_LABEL[r.recommendation]}
          </span>
        </li>
      ))}
    </ul>
  );
};

export const ScoreCell: React.FC<{ paper: AdminPaperListItemDTO }> = ({ paper }) => {
  const score = paper.reviewSummary?.averageScore;
  return score == null ? (
    <span className="text-slate-600">—</span>
  ) : (
    <p className="whitespace-nowrap tabular-nums">
      <span className="font-semibold text-slate-900">{score.toFixed(1)}</span>
      <span className="text-xs text-slate-600"> / 5</span>
    </p>
  );
};

export const AgreementCell: React.FC<{ paper: AdminPaperListItemDTO }> = ({ paper }) => {
  const agreement = paper.reviewSummary?.agreement;
  return agreement ? (
    <span data-agreement={agreement} className={`${BOX} ${AGREEMENT[agreement].style}`}>
      {AGREEMENT[agreement].label}
    </span>
  ) : (
    <span className="text-slate-600">—</span>
  );
};

/** To the existing decision studio on the paper's page, where the decision is made and recorded. */
export const DecideCell: React.FC<{ paper: AdminPaperListItemDTO }> = ({ paper }) => (
  <Link
    to={`/admin/papers/${paper.id}`}
    aria-label={`Review and decide: ${paper.paperCode}`}
    className="inline-flex h-8 items-center whitespace-nowrap rounded-lg border border-slate-900 bg-slate-900 px-2.5 text-xs font-semibold text-white shadow-sm hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2"
  >
    Review and decide
  </Link>
);
