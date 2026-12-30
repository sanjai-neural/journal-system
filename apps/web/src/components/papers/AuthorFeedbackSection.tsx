import React from 'react';
import { Gavel, MessageSquareText } from 'lucide-react';
import type { AuthorFeedbackRoundDTO } from '@journal/shared-types';
import { usePaperFeedback } from '../../hooks/usePapers.js';
import { ReviewScorecard } from '../admin/ReviewScorecard.js';
import {
  Alert,
  Badge,
  Card,
  CardHeader,
  DownloadButton,
  Spinner,
  ViewDocumentButton,
} from '../ui/index.js';
import { papersApi } from '../../services/papers.api.js';
import { DECISION_LABEL, DECISION_TONE } from '../../utils/labels.js';
import { formatDate, formatDateTime } from '../../utils/format.js';

/** One review round: the editors' letter and the ANONYMISED author-visible reviews. */
export const FeedbackRoundCard: React.FC<{ paperId: string; round: AuthorFeedbackRoundDTO }> = ({
  paperId,
  round,
}) => (
  <Card>
    <CardHeader
      title={`Round ${round.roundNumber} · manuscript v${round.versionNumber}`}
      icon={<Gavel className="h-4 w-4 text-slate-500" />}
      actions={
        round.decision ? (
          <div className="flex gap-1.5">
            <ViewDocumentButton
              label="View decision letter"
              ariaLabel={`View decision letter for round ${round.roundNumber}`}
              fetchFile={() => papersApi.downloadDecisionLetter(paperId, round.roundNumber)}
            />
            <DownloadButton
              label="Decision letter (PDF)"
              ariaLabel={`Download the decision letter for round ${round.roundNumber}`}
              fetchFile={() => papersApi.downloadDecisionLetter(paperId, round.roundNumber)}
            />
          </div>
        ) : undefined
      }
    />
    <div className="space-y-5 p-5">
      {round.decision ? (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={DECISION_TONE[round.decision.decisionType]}>
              Decision: {DECISION_LABEL[round.decision.decisionType]}
            </Badge>
            {round.decision.isOverride ? <Badge tone="rose">Revised by the editors</Badge> : null}
            <span className="text-xs text-slate-500">
              {formatDateTime(round.decision.renderedAt)}
            </span>
            {round.decision.revisionDeadline ? (
              <span className="text-xs font-semibold text-amber-700">
                Revision due {formatDate(round.decision.revisionDeadline)}
              </span>
            ) : null}
          </div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Letter from the editors
          </h3>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
            {round.decision.decisionLetter}
          </p>
        </div>
      ) : null}

      {round.reviews.length > 0 ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {round.reviews.map((review) => (
            <div key={review.label} className="space-y-3 rounded-lg border border-slate-200 p-4">
              <h3 className="text-sm font-bold text-slate-900">{review.label}</h3>
              <ReviewScorecard scores={review.scores} />
              <div>
                <h4 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Comments
                </h4>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">
                  {review.commentsForAuthor}
                </p>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-slate-500">
          This round was decided by the editors without external reviewers.
        </p>
      )}
    </div>
  </Card>
);

/**
 * Editorial decision letters and ANONYMISED reviewer feedback. The API only ever returns feedback for
 * rounds that already carry a decision, and never includes recommendations, confidential comments or identities.
 */
export const AuthorFeedbackSection: React.FC<{ paperId: string; enabled: boolean }> = ({
  paperId,
  enabled,
}) => {
  const { data, isLoading, isError } = usePaperFeedback(paperId, enabled);
  if (!enabled) return null;
  if (isLoading) return <Spinner label="Loading reviewer feedback…" />;
  if (isError || !data || data.rounds.length === 0) return null;

  const rounds = [...data.rounds].sort((a, b) => b.roundNumber - a.roundNumber);

  return (
    <section aria-labelledby="feedback-heading" className="space-y-5">
      <h2
        id="feedback-heading"
        className="flex items-center gap-2 font-serif text-xl font-bold text-slate-900"
      >
        <MessageSquareText className="h-5 w-5 text-indigo-600" aria-hidden="true" /> Editorial
        decisions & reviewer feedback
      </h2>
      <Alert tone="info">
        Reviews are anonymous. Reviewers appear only as “Reviewer 1” and “Reviewer 2”.
      </Alert>

      {rounds.map((round) => (
        <FeedbackRoundCard key={round.roundNumber} paperId={paperId} round={round} />
      ))}
    </section>
  );
};
