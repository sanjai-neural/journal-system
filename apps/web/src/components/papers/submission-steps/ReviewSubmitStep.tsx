import React, { useEffect, useState } from 'react';
import { ArrowLeft, Send } from 'lucide-react';
import { PaperDTO } from '@journal/shared-types';
import { toErrorMessage } from '../../../utils/errors.js';
import { usePaperMutations, usePaperValidation } from '../../../hooks/usePapers.js';
import { SubmissionChecklist } from '../SubmissionChecklist.js';

interface ReviewSubmitStepProps {
  paper: PaperDTO;
  onBack: () => void;
  onSubmitted: (paperCode: string) => void;
  /** The chosen subject category's display name, known to the journal wizard's own step 1. */
  categoryLabel?: string;
}

/** Shared "Review and submit" step (design §4.1 — step 4 of both wizards, unchanged by target). */
export const ReviewSubmitStep: React.FC<ReviewSubmitStepProps> = ({
  paper,
  onBack,
  onSubmitted,
  categoryLabel,
}) => {
  const { submitPaper } = usePaperMutations(paper.id);
  const {
    data: validationResult,
    isLoading: validationLoading,
    refetch,
  } = usePaperValidation(paper.id);
  const [stepError, setStepError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    void refetch();
    // Runs once, when this step mounts (matches the old wizard's "always fresh on step 4" behaviour).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFinalSubmit = async () => {
    setStepError(null);
    setIsSubmitting(true);
    try {
      const res = await submitPaper.mutateAsync(paper.id);
      onSubmitted(res.paperCode);
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Submission failed. Please check validation blockers.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-6">
      <div>
        <h2 className="text-lg font-serif font-bold text-slate-900 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2">
          Submission Validation & Final Review
        </h2>
        <p className="text-xs text-slate-500">
          Review all submission prerequisites. Once confirmed, the manuscript will be formally
          locked and transitioned to editorial screening.
        </p>
      </div>

      {stepError && (
        <div
          role="alert"
          className="p-4 bg-danger-50 border border-danger-200 rounded-xl text-sm text-danger-700"
        >
          {stepError}
        </div>
      )}

      <SubmissionChecklist
        result={validationResult}
        loading={validationLoading}
        onFix={() => onBack()}
      />

      <div className="p-4 border border-slate-200 rounded-xl space-y-2 text-xs">
        <div className="flex justify-between">
          <span className="text-slate-500">Draft Code:</span>
          <span className="font-mono font-bold text-indigo-600">{paper.paperCode}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">Title:</span>
          <span className="font-medium text-slate-900 text-right max-w-md">{paper.title}</span>
        </div>
        {paper.submissionTarget === 'CONFERENCE' ? (
          <div className="flex justify-between">
            <span className="text-slate-500">Conference:</span>
            <span className="font-medium text-slate-800">
              {paper.conference?.name}
              {paper.track ? ` — ${paper.track.name}` : ''}
            </span>
          </div>
        ) : (
          <>
            <div className="flex justify-between">
              <span className="text-slate-500">Journal:</span>
              <span className="font-medium text-slate-800">{paper.journal?.name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Category:</span>
              <span className="font-medium text-slate-800">
                {categoryLabel ?? paper.subjectCategory}
              </span>
            </div>
          </>
        )}
        <div className="flex justify-between">
          <span className="text-slate-500">Authors:</span>
          <span className="font-medium text-slate-800">
            {paper.authors?.map((a) => `${a.firstName} ${a.lastName}`).join(', ')}
          </span>
        </div>
      </div>

      <div className="pt-4 border-t border-slate-100 flex justify-between items-center">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-sm hover:bg-slate-50 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Files
        </button>
        <button
          type="button"
          onClick={handleFinalSubmit}
          disabled={isSubmitting || !validationResult?.isReadyToSubmit}
          className="inline-flex items-center gap-2 px-8 py-3 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-md transition-colors disabled:opacity-50"
        >
          <Send className="w-4 h-4" />
          {isSubmitting ? 'Submitting Manuscript...' : 'Confirm & Submit Manuscript'}
        </button>
      </div>
    </div>
  );
};
