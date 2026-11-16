import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { usePaperTimeline } from '../../hooks/usePapers.js';
import { Card, CardHeader } from '../ui/index.js';
import { formatDateTime } from '../../utils/format.js';

export const PaperTimeline: React.FC<{ paperId: string; enabled: boolean }> = ({
  paperId,
  enabled,
}) => {
  const { data } = usePaperTimeline(paperId, enabled);
  if (!enabled || !data || data.length === 0) return null;
  return (
    <Card>
      <CardHeader title="Submission timeline" />
      <ol className="space-y-0 px-5 py-4" aria-label="Submission timeline">
        {data.map((event, index) => (
          <li key={event.id} className="relative flex gap-3 pb-5 last:pb-0">
            {index < data.length - 1 ? (
              <span
                className="absolute left-[9px] top-5 h-full w-px bg-slate-200"
                aria-hidden="true"
              />
            ) : null}
            <CheckCircle2
              className="relative z-10 h-5 w-5 shrink-0 bg-white text-emerald-500"
              aria-hidden="true"
            />
            <div>
              <p className="text-sm font-semibold text-slate-800">{event.label}</p>
              <time dateTime={event.occurredAt} className="text-[11px] text-slate-500">
                {formatDateTime(event.occurredAt)}
              </time>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
};
