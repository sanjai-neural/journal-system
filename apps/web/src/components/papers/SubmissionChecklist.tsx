import React from 'react';
import { CheckCircle2, Lightbulb, XCircle } from 'lucide-react';
import type { SubmissionValidationResult } from '@journal/shared-types';
import { Button, Skeleton } from '../ui/index.js';

const STEP_NAME: Record<1 | 2 | 3, string> = {
  1: 'Details',
  2: 'Authors',
  3: 'Manuscript file',
};

interface Props {
  result: SubmissionValidationResult | undefined;
  loading?: boolean;
  /** Takes the author to the wizard step that fixes an item. */
  onFix: (step: 1 | 2 | 3) => void;
}

/**
 * The pre-submission checklist. Status is always stated in words ("Complete" / "Needs attention"), never by colour or
 * icon alone, and the summary is announced politely whenever it changes. Items and wording come from the server.
 */
export const SubmissionChecklist: React.FC<Props> = ({ result, loading, onFix }) => {
  if (loading || !result) {
    return (
      <section
        aria-label="Pre-submission checklist"
        className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-5"
      >
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-full" />
      </section>
    );
  }

  const done = result.items.filter((i) => i.passed).length;
  return (
    <section
      aria-labelledby="checklist-heading"
      className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3
          id="checklist-heading"
          className="text-xs font-semibold uppercase tracking-wider text-slate-700"
        >
          Pre-submission checklist
        </h3>
        <p role="status" className="text-xs font-semibold text-slate-800">
          {done} of {result.items.length} required items complete ·{' '}
          {result.isReadyToSubmit ? 'Ready to submit' : 'Not ready to submit yet'}
        </p>
      </div>

      <ul className="space-y-2" aria-label="Required items">
        {result.items.map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs"
          >
            <div className="flex min-w-0 items-start gap-2">
              {item.passed ? (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-success-700"
                  aria-hidden="true"
                />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-700" aria-hidden="true" />
              )}
              <div>
                <p className="font-semibold text-slate-900">
                  {item.label}
                  <span className="sr-only">: </span>
                  <span
                    className={`ml-2 font-medium ${item.passed ? 'text-success-800' : 'text-danger-800'}`}
                  >
                    {item.passed ? 'Complete' : 'Needs attention'}
                  </span>
                </p>
                {item.hint ? <p className="text-slate-700">{item.hint}</p> : null}
              </div>
            </div>
            {item.fixStep ? (
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Fix in ${STEP_NAME[item.fixStep]}: ${item.label}`}
                onClick={() => onFix(item.fixStep as 1 | 2 | 3)}
              >
                Fix in {STEP_NAME[item.fixStep]}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>

      {result.advisories.length > 0 ? (
        <div className="space-y-2 border-t border-slate-200 pt-3">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Lightbulb className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
            Suggestions (optional, they do not block submission)
          </h4>
          <ul className="space-y-1.5" aria-label="Suggestions">
            {result.advisories.map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700"
              >
                <span>
                  <span className="font-semibold text-slate-900">{a.label}.</span> {a.detail}
                </span>
                {a.fixStep ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Go to ${STEP_NAME[a.fixStep]}: ${a.label}`}
                    onClick={() => onFix(a.fixStep as 1 | 2)}
                  >
                    Go to {STEP_NAME[a.fixStep]}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
};
