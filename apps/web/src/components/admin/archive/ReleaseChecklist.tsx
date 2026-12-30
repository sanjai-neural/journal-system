import React from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import type { IssueDetailDTO } from '@journal/shared-types';
import { Card, CardHeader } from '../../ui/index.js';

/** Every reason the release gate refuses the issue today, or that nothing stands in the way. */
export const ReleaseChecklist: React.FC<{ issue: IssueDetailDTO }> = ({ issue }) => {
  // a draft only needs opening: that is not a defect of its contents
  const blockers = issue.blockers.filter(
    (b) => !(issue.status === 'DRAFT' && b.code === 'ISSUE_NOT_OPEN'),
  );
  return (
    <Card as="section">
      <CardHeader title="Release checklist" />
      <div className="p-4" aria-live="polite">
        {blockers.length === 0 ? (
          <p className="flex items-start gap-2 text-sm text-slate-800">
            <CheckCircle2 className="h-5 w-5 flex-shrink-0 text-green-700" aria-hidden="true" />
            {issue.status === 'DRAFT'
              ? 'The contents are complete. Open the issue to release or schedule it.'
              : 'All checks pass. The issue can be released or scheduled.'}
          </p>
        ) : (
          <>
            <p className="mb-2 text-sm font-semibold text-slate-900">
              {blockers.length} thing{blockers.length === 1 ? '' : 's'} to fix before release
            </p>
            <ul aria-label="Release blockers" className="space-y-2">
              {blockers.map((b, i) => (
                <li
                  key={`${b.code}-${b.publicationId ?? i}`}
                  data-blocker={b.code}
                  className="flex items-start gap-2 text-sm text-slate-800"
                >
                  <XCircle className="h-5 w-5 flex-shrink-0 text-danger-700" aria-hidden="true" />
                  <span>
                    <span className="sr-only">Blocking: </span>
                    {b.message}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Card>
  );
};
