import React from 'react';
import { Info } from 'lucide-react';

/**
 * Says that a public article was not peer reviewed. The words come from the API; every place that shows an article
 * renders this, and nothing can switch it off.
 */
export const ReviewNotice: React.FC<{ notice: string | null; prominent?: boolean }> = ({
  notice,
  prominent = false,
}) =>
  notice ? (
    <p
      data-review-notice
      className={
        prominent
          ? 'flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-950'
          : 'flex items-start gap-1.5 text-xs font-semibold text-amber-900'
      }
    >
      <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
      <span>{notice}</span>
    </p>
  ) : null;
