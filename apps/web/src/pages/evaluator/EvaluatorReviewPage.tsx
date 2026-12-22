import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  EyeOff,
  Lock,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import {
  useEvaluatorAssignment,
  useEvaluatorMutations,
  usePeerReview,
} from '../../hooks/useEvaluator.js';
import { evaluatorApi } from '../../services/evaluator.api.js';
import { ReviewForm } from '../../components/evaluator/ReviewForm.js';
import { ReviewScorecard } from '../../components/admin/ReviewScorecard.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  DownloadButton,
  Modal,
  Spinner,
  TextArea,
  ViewDocumentButton,
} from '../../components/ui/index.js';
import {
  ASSIGNMENT_STATUS_TONE,
  RECOMMENDATION_LABEL,
  RECOMMENDATION_TONE,
} from '../../utils/labels.js';
import { deadlineLabel, formatDate, formatDateTime, humanize } from '../../utils/format.js';

export const EvaluatorReviewPage: React.FC = () => {
  const { assignmentId = '' } = useParams<{ assignmentId: string }>();
  const { data: a, isLoading, isError, error } = useEvaluatorAssignment(assignmentId);
  const mutations = useEvaluatorMutations(assignmentId);
  const peer = usePeerReview(assignmentId, Boolean(a?.peerReviewAvailable));
  const [declining, setDeclining] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [text, setText] = useState('');

  if (isLoading) return <Spinner label="Opening review workspace…" />;
  if (isError || !a) {
    return (
      <Alert tone="error" title="This assignment is not available">
        {(error as Error | undefined)?.message ??
          'It may have been withdrawn, declined, or does not belong to you.'}{' '}
        <Link to="/evaluator/assignments" className="font-semibold underline">
          Back to my assignments
        </Link>
      </Alert>
    );
  }

  const deadline = deadlineLabel(a.deadlineAt);
  const open = a.assignmentStatus === 'ACCEPTED' || a.assignmentStatus === 'IN_PROGRESS';

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/evaluator/assignments"
          className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> My assignments
        </Link>
        <div className="border-b border-slate-200 pb-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded border border-success-200 bg-success-50 px-2.5 py-0.5 font-mono text-xs font-bold text-success-800">
              {a.paperCode}
            </span>
            <Badge tone={ASSIGNMENT_STATUS_TONE[a.assignmentStatus]}>
              {humanize(a.assignmentStatus)}
            </Badge>
            <Badge tone="slate">
              Round {a.roundNumber} · v{a.versionNumber}
            </Badge>
            {open || a.assignmentStatus === 'INVITED' ? (
              <Badge tone={deadline.overdue ? 'rose' : deadline.soon ? 'amber' : 'slate'}>
                Due {formatDate(a.deadlineAt)} · {deadline.text}
              </Badge>
            ) : null}
          </div>
          <h1 className="mt-2 font-serif text-2xl font-bold text-slate-900">{a.paperTitle}</h1>
        </div>
      </div>

      <Alert tone="info" title="Double-blind review">
        <span className="inline-flex items-center gap-1.5">
          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> Author identities are withheld from
          you, and your identity is never disclosed to the authors or the other reviewer.
        </span>
      </Alert>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="space-y-6 xl:sticky xl:top-20 xl:self-start">
          <Card>
            <CardHeader title="Manuscript" subtitle={a.subjectCategory} />
            <div className="space-y-4 p-5">
              <p className="whitespace-pre-line font-serif text-sm leading-relaxed text-slate-700">
                {a.abstract}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {a.keywords.map((k) => (
                  <Badge key={k} tone="slate">
                    {k}
                  </Badge>
                ))}
              </div>
              {a.assignmentStatus === 'INVITED' ? (
                <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                  <Button
                    variant="success"
                    icon={<ThumbsUp className="h-4 w-4" />}
                    loading={mutations.respond.isPending}
                    onClick={() => mutations.respond.mutate({ action: 'ACCEPT' })}
                  >
                    Accept invitation
                  </Button>
                  <Button
                    variant="secondary"
                    icon={<ThumbsDown className="h-4 w-4" />}
                    onClick={() => setDeclining(true)}
                  >
                    Decline
                  </Button>
                </div>
              ) : null}
              {(open || a.assignmentStatus === 'SUBMITTED') && a.hasBlindedManuscript ? (
                <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                  <ViewDocumentButton
                    label="View anonymised manuscript"
                    variant="primary"
                    size="md"
                    fetchFile={() => evaluatorApi.downloadManuscript(a.assignmentId)}
                  />
                  <DownloadButton
                    label="Download anonymised manuscript"
                    variant="secondary"
                    size="md"
                    fetchFile={() => evaluatorApi.downloadManuscript(a.assignmentId)}
                  />
                  {open ? (
                    <Button
                      variant="ghost"
                      icon={<ShieldAlert className="h-4 w-4" />}
                      onClick={() => setConflict(true)}
                    >
                      Declare conflict of interest
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {a.earlierDecisionLetterRounds.length > 0 ? (
                <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                  {a.earlierDecisionLetterRounds.map((round) => (
                    <React.Fragment key={round}>
                      <ViewDocumentButton
                        label={`View decision letter (round ${round})`}
                        ariaLabel={`View decision letter for round ${round} of ${a.paperCode}`}
                        fetchFile={() => evaluatorApi.downloadDecisionLetter(a.assignmentId, round)}
                      />
                      <DownloadButton
                        label={`Decision letter (round ${round})`}
                        ariaLabel={`Download decision letter for round ${round} of ${a.paperCode}`}
                        fetchFile={() => evaluatorApi.downloadDecisionLetter(a.assignmentId, round)}
                      />
                    </React.Fragment>
                  ))}
                </div>
              ) : null}
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          {a.assignmentStatus === 'INVITED' ? (
            <Card>
              <div className="p-6 text-sm text-slate-600">
                Accept the invitation to download the anonymised manuscript and begin your
                evaluation.
              </div>
            </Card>
          ) : null}

          {open ? <ReviewForm assignment={a} /> : null}

          {a.assignmentStatus === 'SUBMITTED' && a.myReview ? (
            <>
              <Card>
                <CardHeader
                  title="Your submitted review"
                  subtitle={`Locked on ${formatDateTime(a.myReview.submittedAt)}`}
                  icon={<Lock className="h-4 w-4 text-success-600" />}
                  actions={
                    <Badge tone={RECOMMENDATION_TONE[a.myReview.recommendation]}>
                      {RECOMMENDATION_LABEL[a.myReview.recommendation]}
                    </Badge>
                  }
                />
                <div className="space-y-5 p-5">
                  <ReviewScorecard scores={a.myReview.scores} />
                  <div>
                    <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Feedback for the author
                    </h3>
                    <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                      {a.myReview.commentsForAuthor}
                    </p>
                  </div>
                  {a.myReview.confidentialComments ? (
                    <div>
                      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-amber-700">
                        Your confidential comments
                      </h3>
                      <p className="whitespace-pre-wrap rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                        {a.myReview.confidentialComments}
                      </p>
                    </div>
                  ) : null}
                </div>
              </Card>

              {a.peerReviewAvailable && peer.data ? (
                <Card>
                  <CardHeader
                    title={`${peer.data.label}’s review`}
                    subtitle="Revealed because both reviews are submitted. Anonymous; confidential comments are never shared."
                    actions={
                      <Badge tone={RECOMMENDATION_TONE[peer.data.recommendation]}>
                        {RECOMMENDATION_LABEL[peer.data.recommendation]}
                      </Badge>
                    }
                  />
                  <div className="space-y-5 p-5">
                    <ReviewScorecard scores={peer.data.scores} />
                    <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                      {peer.data.commentsForAuthor}
                    </p>
                  </div>
                </Card>
              ) : (
                <Alert tone="info" title="The other reviewer’s review is sealed">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> It becomes visible
                    once both evaluations have been submitted.
                  </span>
                </Alert>
              )}
            </>
          ) : null}
        </div>
      </div>

      <Modal
        open={declining}
        onClose={() => setDeclining(false)}
        size="sm"
        title="Decline this invitation"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeclining(false)}>
              Back
            </Button>
            <Button
              variant="danger"
              disabled={text.trim().length < 5}
              loading={mutations.respond.isPending}
              onClick={() =>
                mutations.respond.mutate(
                  { action: 'DECLINE', declineReason: text.trim() },
                  { onSuccess: () => setDeclining(false) },
                )
              }
            >
              Decline
            </Button>
          </>
        }
      >
        <TextArea
          label="Reason (shared with the editors)"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          maxLength={2000}
          required
        />
      </Modal>

      <Modal
        open={conflict}
        onClose={() => setConflict(false)}
        size="sm"
        title="Declare a conflict of interest"
        description="You will be released from this review and the editor will assign a replacement."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConflict(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={text.trim().length < 10}
              loading={mutations.declareConflict.isPending}
              onClick={() =>
                mutations.declareConflict.mutate(text.trim(), {
                  onSuccess: () => setConflict(false),
                })
              }
            >
              Declare conflict
            </Button>
          </>
        }
      >
        <TextArea
          label="Describe the conflict (at least 10 characters)"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          maxLength={255}
          counter
          required
        />
      </Modal>
    </div>
  );
};
