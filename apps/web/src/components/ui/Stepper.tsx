import React from 'react';

/**
 * The numbered step progress bar, generalising the one hand-written identically into both submission
 * wizards (journal and conference) — including the `aria-current="step"` the audit found missing there.
 * 1-indexed: `current` and the value `onStepClick` receives both count steps from 1.
 */
export const Stepper: React.FC<{
  steps: string[];
  current: number;
  onStepClick?: (step: number) => void;
  canNavigate?: (step: number) => boolean;
}> = ({ steps, current, onStepClick, canNavigate }) => (
  <ol className="flex flex-wrap items-center justify-between gap-2" aria-label="Progress">
    {steps.map((label, i) => {
      const step = i + 1;
      const isActive = step === current;
      const isDone = step < current;
      const clickable = Boolean(onStepClick) && (canNavigate ? canNavigate(step) : true);
      return (
        <li key={label} className="flex flex-1 items-center gap-2 last:flex-none">
          <button
            type="button"
            disabled={!clickable}
            aria-current={isActive ? 'step' : undefined}
            onClick={() => clickable && onStepClick?.(step)}
            className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              isActive
                ? 'bg-accent-600 text-white'
                : isDone
                  ? 'border border-success-200 bg-success-50 text-success-700'
                  : 'text-slate-500 disabled:cursor-not-allowed'
            }`}
          >
            Step {step}: {label}
          </button>
          {step < steps.length ? (
            <div className="h-0.5 flex-1 bg-slate-200" aria-hidden="true" />
          ) : null}
        </li>
      );
    })}
  </ol>
);
