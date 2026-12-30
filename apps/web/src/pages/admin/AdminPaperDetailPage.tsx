import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, Play, ShieldCheck, UserPlus } from 'lucide-react';
import { useAdminPaper, useAdminPaperMutations } from '../../hooks/useAdmin.js';
import { PaperStatusBadge } from '../../components/papers/PaperStatusBadge.js';
import { Alert, Badge, Button, Spinner, Tabs } from '../../components/ui/index.js';
import { AssignEvaluatorsModal } from '../../components/admin/AssignEvaluatorsModal.js';
import { ContinuePanelDialog } from '../../components/admin/ContinuePanelDialog.js';
import {
  CancelAssignmentModal,
  DecisionModal,
  EndReviewModal,
  ScreeningModal,
  WithdrawalModal,
} from '../../components/admin/PaperModals.js';
import { ReviewersTab, vacantSlots } from '../../components/admin/ReviewersTab.js';
import { DecisionStudio } from '../../components/admin/DecisionStudio.js';
import { ConferenceDecisionPanel } from '../../components/admin/ConferenceDecisionPanel.js';
import { PaperActivityTab, PaperOverviewTab } from '../../components/admin/PaperOverviewTab.js';
import { AutomaticPublicationAlert } from '../../components/admin/AutomaticPublicationAlert.js';
import { PublicationFeeAlert } from '../../components/admin/PublicationFeeAlert.js';
import { DirectBadge } from '../../components/admin/direct/DirectBadge.js';
import { DirectPublishDialog } from '../../components/admin/direct/DirectPublishDialog.js';
import { formatDate, humanize } from '../../utils/format.js';

type ModalState =
  | { type: 'none' }
  | { type: 'screening' }
  | { type: 'assign' }
  | { type: 'replace'; slot: number }
  | { type: 'continuePanel' }
  | { type: 'cancel'; assignmentId: string; name: string }
  | { type: 'decision' }
  | { type: 'override' }
  | { type: 'withdrawal' }
  | { type: 'direct' }
  | { type: 'endReview' };

export const AdminPaperDetailPage: React.FC = () => {
  const { paperId = '' } = useParams<{ paperId: string }>();
  const { data: paper, isLoading, isError } = useAdminPaper(paperId);
  const mutations = useAdminPaperMutations(paperId);
  const [modal, setModal] = useState<ModalState>({ type: 'none' });
  const [tab, setTab] = useState('overview');
  const [tabInitialised, setTabInitialised] = useState(false);
  const close = () => setModal({ type: 'none' });

  // Land on the most relevant tab for the paper's stage (once)
  useEffect(() => {
    if (!paper || tabInitialised) return;
    if (
      [
        'REVIEWS_COMPLETED',
        'DECISION_PENDING',
        'REVISION_REQUIRED',
        'ACCEPTED',
        'PAID_AWAITING_PUBLICATION',
        'REJECTED',
      ].includes(paper.status)
    )
      setTab('decision');
    else if (
      ['AWAITING_REVIEWER_ASSIGNMENT', 'UNDER_REVIEW', 'REVISION_SUBMITTED'].includes(paper.status)
    )
      setTab('reviewers');
    setTabInitialised(true);
  }, [paper, tabInitialised]);

  const latestRound = useMemo(
    () => (paper ? [...paper.rounds].sort((a, b) => b.roundNumber - a.roundNumber)[0] : undefined),
    [paper],
  );
  const currentDecision = paper?.decisions.find((d) => d.isCurrent);

  if (isLoading) return <Spinner label="Loading submission…" />;
  if (isError || !paper) {
    return (
      <Alert tone="error" title="Submission not found">
        It may still be a draft, or the link is invalid.{' '}
        <Link to="/admin/papers/all" className="font-semibold underline">
          Back to submissions
        </Link>
      </Alert>
    );
  }

  const actions = paper.availableActions;
  const vacant = latestRound ? vacantSlots(latestRound) : [];

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/admin/papers/all"
          className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> All papers
        </Link>
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-mono text-xs font-bold text-indigo-700">
                {paper.paperCode}
              </span>
              <PaperStatusBadge status={paper.status} />
              <DirectBadge reviewPath={paper.reviewPath} />
              {paper.articleType ? <Badge tone="slate">{humanize(paper.articleType)}</Badge> : null}
              <Badge tone="slate">v{paper.currentVersion}</Badge>
            </div>
            <h1 className="mt-2 font-serif text-2xl font-bold text-slate-900">{paper.title}</h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Submitted {formatDate(paper.submittedAt)} by {paper.submittingUser.name}
            </p>
          </div>

          <div className="flex flex-wrap gap-2" role="group" aria-label="Workflow actions">
            {actions.includes('START_SCREENING') ? (
              <Button
                variant="secondary"
                icon={<Play className="h-4 w-4" />}
                loading={mutations.startScreening.isPending}
                onClick={() => mutations.startScreening.mutate()}
              >
                Begin screening
              </Button>
            ) : null}
            {actions.includes('DESK_SCREEN') ? (
              <Button
                icon={<ShieldCheck className="h-4 w-4" />}
                onClick={() => setModal({ type: 'screening' })}
              >
                Desk screening
              </Button>
            ) : null}
            {actions.includes('ASSIGN_EVALUATORS') ? (
              <Button
                icon={<UserPlus className="h-4 w-4" />}
                onClick={() => setModal({ type: 'assign' })}
              >
                Assign reviewers
              </Button>
            ) : null}
            {actions.includes('CONTINUE_WITH_PANEL') ? (
              <Button
                icon={<UserPlus className="h-4 w-4" />}
                onClick={() => setModal({ type: 'continuePanel' })}
              >
                Continue with the same panel
              </Button>
            ) : null}
            {actions.includes('REPLACE_EVALUATOR') && vacant.length > 0 ? (
              <Button
                icon={<UserPlus className="h-4 w-4" />}
                onClick={() => setModal({ type: 'replace', slot: vacant[0] })}
              >
                Assign replacement (Slot {vacant[0]})
              </Button>
            ) : null}
            {/* Render decision lives in the "Reviews & decision" tab (DecisionStudio) only, next to the
                evaluations it's rendered from — not duplicated here in the always-visible action bar. */}
            {actions.includes('MOVE_TO_PRODUCTION') ? (
              <Link
                to={`/admin/production?paperId=${paper.id}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-success-600 bg-success-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-success-700"
              >
                <BookOpen className="h-4 w-4" aria-hidden="true" /> Move to production
              </Link>
            ) : null}
            {paper.directPublish.available ? (
              <Button variant="secondary" onClick={() => setModal({ type: 'direct' })}>
                Publish directly (editorial)
              </Button>
            ) : null}
            {actions.includes('RESOLVE_WITHDRAWAL') ? (
              <Button variant="danger" onClick={() => setModal({ type: 'withdrawal' })}>
                Resolve withdrawal
              </Button>
            ) : null}
            {actions.includes('END_REVIEW') ? (
              <Button variant="ghost" size="sm" onClick={() => setModal({ type: 'endReview' })}>
                End review
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {paper.status === 'WITHDRAWAL_REQUESTED' ? (
        <Alert tone="warning" title="Withdrawal requested">
          The author asked to withdraw this manuscript. Reviewing is on hold until you resolve the
          request.
        </Alert>
      ) : null}
      {paper.status === 'REVISION_REQUIRED' && paper.revisionDeadline ? (
        <Alert tone="info">
          Waiting for the author’s revision — due {formatDate(paper.revisionDeadline)}.
        </Alert>
      ) : null}

      {paper.payment ? <PublicationFeeAlert paperId={paper.id} payment={paper.payment} /> : null}
      {paper.status === 'ACCEPTED' && paper.payment?.status === 'REQUESTED' ? (
        <AutomaticPublicationAlert paperId={paper.id} plan={paper.publicationPlan} />
      ) : null}

      <Tabs
        label="Submission sections"
        activeId={tab}
        onChange={setTab}
        tabs={[
          { id: 'overview', label: 'Overview', content: <PaperOverviewTab paper={paper} /> },
          {
            id: 'reviewers',
            label: 'Reviewers',
            badge:
              vacant.length > 0 ? <Badge tone="amber">{vacant.length} vacant</Badge> : undefined,
            content: (
              <ReviewersTab
                paper={paper}
                mutations={mutations}
                onAssign={() => setModal({ type: 'assign' })}
                onReplace={(slot) => setModal({ type: 'replace', slot })}
                onCancel={(assignmentId, name) => setModal({ type: 'cancel', assignmentId, name })}
                onContinuePanel={() => setModal({ type: 'continuePanel' })}
              />
            ),
          },
          {
            id: 'decision',
            label: 'Reviews & decision',
            content:
              paper.submissionTarget === 'CONFERENCE' ? (
                <ConferenceDecisionPanel paper={paper} mutations={mutations} />
              ) : (
                <DecisionStudio
                  paper={paper}
                  onRender={() => setModal({ type: 'decision' })}
                  onOverride={() => setModal({ type: 'override' })}
                  onEditorOnly={() => mutations.editorOnlyRound.mutate()}
                  editorOnlyPending={mutations.editorOnlyRound.isPending}
                />
              ),
          },
          { id: 'activity', label: 'Activity', content: <PaperActivityTab paperId={paper.id} /> },
        ]}
      />

      {modal.type === 'direct' ? <DirectPublishDialog paper={paper} onClose={close} /> : null}
      <ScreeningModal open={modal.type === 'screening'} onClose={close} mutations={mutations} />
      <AssignEvaluatorsModal
        open={modal.type === 'assign' || modal.type === 'replace'}
        onClose={close}
        paperId={paper.id}
        mutations={mutations}
        mode={modal.type === 'replace' ? { type: 'replace', slot: modal.slot } : { type: 'assign' }}
      />
      <CancelAssignmentModal
        open={modal.type === 'cancel'}
        onClose={close}
        mutations={mutations}
        assignmentId={modal.type === 'cancel' ? modal.assignmentId : null}
        evaluatorName={modal.type === 'cancel' ? modal.name : undefined}
      />
      <DecisionModal
        open={modal.type === 'decision'}
        onClose={close}
        mutations={mutations}
        mode="render"
        reviewRoundCap={paper.reviewRoundCap}
      />
      <DecisionModal
        open={modal.type === 'override'}
        onClose={close}
        mutations={mutations}
        mode="override"
        currentType={currentDecision?.decisionType}
        reviewRoundCap={paper.reviewRoundCap}
      />
      <WithdrawalModal
        open={modal.type === 'withdrawal'}
        onClose={close}
        mutations={mutations}
        reason={paper.withdrawalReason}
      />
      <ContinuePanelDialog
        open={modal.type === 'continuePanel'}
        onClose={close}
        paperId={paper.id}
        mutations={mutations}
        onReplaceSlot={(slot) => setModal({ type: 'replace', slot })}
      />
      <EndReviewModal
        open={modal.type === 'endReview'}
        onClose={close}
        mutations={mutations}
        expectedUpdatedAt={paper.updatedAt}
      />
    </div>
  );
};
