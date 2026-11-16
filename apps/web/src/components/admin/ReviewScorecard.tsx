import React from 'react';
import { SCORE_CRITERIA, SCORE_CRITERION_LABELS, type ReviewScoreDTO } from '@journal/shared-types';

/** Read-only display of the six standardized criteria. */
export const ReviewScorecard: React.FC<{ scores: ReviewScoreDTO[]; showRemarks?: boolean }> = ({
  scores,
  showRemarks = true,
}) => {
  const byCriterion = new Map(scores.map((s) => [s.criterion, s]));
  const average = scores.length ? scores.reduce((a, s) => a + s.score, 0) / scores.length : 0;
  return (
    <div>
      <table className="w-full text-left text-xs">
        <caption className="sr-only">Evaluation scores by criterion</caption>
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-slate-500">
            <th scope="col" className="py-1 pr-2 font-semibold">
              Criterion
            </th>
            <th scope="col" className="w-40 py-1 font-semibold">
              Score (1–5)
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {SCORE_CRITERIA.map((criterion) => {
            const entry = byCriterion.get(criterion);
            return (
              <tr key={criterion}>
                <td className="py-1.5 pr-2 align-top text-slate-700">
                  {SCORE_CRITERION_LABELS[criterion]}
                  {showRemarks && entry?.remarks ? (
                    <p className="mt-0.5 text-[11px] italic text-slate-500">“{entry.remarks}”</p>
                  ) : null}
                </td>
                <td className="py-1.5 align-top">
                  {entry ? (
                    <div className="flex items-center gap-2">
                      <div
                        className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100"
                        aria-hidden="true"
                      >
                        <div
                          className="h-full rounded-full bg-indigo-500"
                          style={{ width: `${(entry.score / 5) * 100}%` }}
                        />
                      </div>
                      <span
                        className="font-mono font-semibold"
                        aria-label={`${entry.score} out of 5`}
                      >
                        {entry.score}/5
                      </span>
                    </div>
                  ) : (
                    <span className="text-slate-500">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {scores.length > 0 ? (
        <p className="mt-2 text-right text-[11px] text-slate-500">
          Mean score: <strong>{average.toFixed(2)}</strong>
        </p>
      ) : null}
    </div>
  );
};
