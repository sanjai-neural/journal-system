import React from 'react';

/**
 * The accessible tooltip markup already used twice (EvaluatorStatusDot, SlotRow's vacated warning):
 * a `role="tooltip"` span, shown on `:hover`/`:focus-visible` of a `group`-classed, focusable trigger.
 * This is the shared primitive for new call sites; those two keep their own copy until next touched.
 */
export const Tooltip: React.FC<{ id: string; text: string; className?: string }> = ({
  id,
  text,
  className = '',
}) => (
  <span
    id={id}
    role="tooltip"
    className={`pointer-events-none invisible absolute z-20 w-max max-w-[16rem] rounded-md bg-slate-900 px-2 py-1 text-left text-xs font-normal normal-case leading-4 text-white shadow-lg group-hover:visible group-focus-visible:visible ${className}`}
  >
    {text}
  </span>
);
