import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import type { ReviewQualityRatingDTO } from '@journal/shared-types';
import { useRateReviewQuality } from '../../hooks/useAdmin.js';
import { ScoreSelector } from '../evaluator/ScoreSelector.js';
import { Button, TextArea } from '../ui/index.js';
import { formatDateTime } from '../../utils/format.js';

interface Props {
  paperId: string;
  assignmentId: string;
  current: ReviewQualityRatingDTO | null;
}

/** Editors' private rating of how useful a review was. Rendered only inside the admin decision studio. */
export const ReviewQualityControl: React.FC<Props> = ({ paperId, assignmentId, current }) => {
  const [rating, setRating] = useState<number | null>(current?.rating ?? null);
  const [note, setNote] = useState(current?.note ?? '');
  const save = useRateReviewQuality(paperId);
  const unchanged = current !== null && rating === current.rating && note === (current.note ?? '');

  return (
    <form
      className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (rating !== null) save.mutate({ assignmentId, rating, note: note.trim() || undefined });
      }}
    >
      <ScoreSelector
        name={`quality-${assignmentId}`}
        label="Rate the quality of this review"
        description="How thorough, constructive and fair was it? Private to editors."
        value={rating}
        onChange={setRating}
        disabled={save.isPending}
      />
      <TextArea
        label="Private note (optional)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={1000}
        rows={2}
        help="Never shown to the evaluator or to authors."
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[11px] text-slate-600">
          <Lock className="h-3 w-3" aria-hidden="true" />
          {current ? `Rated ${formatDateTime(current.ratedAt)}` : 'Not rated yet'}
        </p>
        <Button
          type="submit"
          size="sm"
          disabled={rating === null || unchanged}
          loading={save.isPending}
        >
          {current ? 'Update rating' : 'Save rating'}
        </Button>
      </div>
    </form>
  );
};
