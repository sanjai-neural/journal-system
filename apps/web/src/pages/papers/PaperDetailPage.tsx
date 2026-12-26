import React, { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Edit3,
  FileText,
  GitCompare,
  Loader2,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { usePaperDetail, usePaperMutations } from '../../hooks/usePapers.js';
import { PaperStatusBadge } from '../../components/papers/PaperStatusBadge.js';
import { papersApi } from '../../services/papers.api.js';
import { JournalSubmissionWizard } from '../../components/papers/JournalSubmissionWizard.js';
import { ConferenceSubmissionWizard } from '../../components/papers/ConferenceSubmissionWizard.js';
import { DownloadButton } from '../../components/ui/DownloadButton.js';
import { ViewDocumentButton } from '../../components/ui/DocumentViewer.js';
import { toErrorMessage } from '../../utils/errors.js';
import { AuthorFeedbackSection } from '../../components/papers/AuthorFeedbackSection.js';
import { PublicationFeeSection } from '../../components/papers/PublicationFeeSection.js';
import { PaperTimeline } from '../../components/papers/PaperTimeline.js';
import { Alert, Button, ConfirmDialog, Modal, TextArea } from '../../components/ui/index.js';
import { Stepper } from '../../components/ui/Stepper.js';
import { useApiMutation } from '../../hooks/useApiMutation.js';
import { formatDate } from '../../utils/format.js';

const TRACKER_STEPS = ['Submitted', 'Under Review', 'Decision', 'Published'];

/** The paper's position on the simplified, author-facing lifecycle bar; absent entirely for statuses with
 * their own clear banner instead (DRAFT, DESK_REJECTED, REJECTED, WITHDRAWN, WITHDRAWAL_REQUESTED). */
const TRACKER_STEP_FOR_STATUS: Partial<Record<string, number>> = {
  SUBMITTED: 1,
  ADMIN_SCREENING: 1,
  AWAITING_REVIEWER_ASSIGNMENT: 2,
  UNDER_REVIEW: 2,
  REVIEWS_COMPLETED: 2,
  REVISION_SUBMITTED: 2,
  DECISION_PENDING: 3,
  REVISION_REQUIRED: 3,
  ACCEPTED: 4,
  PAID_AWAITING_PUBLICATION: 4,
  IN_PRODUCTION: 4,
  PUBLISHED: 4,
};

export const PaperDetailPage: React.FC = () => {
  const { paperId } = useParams<{ paperId: string }>();
  const navigate = useNavigate();
  const [isEditingDraft, setIsEditingDraft] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);

  const { data: paper, isLoading, error } = usePaperDetail(paperId || '');
  const { deleteDraft } = usePaperMutations(paperId);
  const withdraw = useApiMutation((reason: string) => papersApi.withdraw(paperId || '', reason), {
    invalidate: [['paper'], ['author']],
    success: 'Withdrawal requested. The editors will confirm shortly.',
  });

  const handleDelete = async () => {
    if (!paperId) return;
    try {
      await deleteDraft.mutateAsync(paperId);
      navigate('/author/papers');
    } catch (err: unknown) {
      alert(toErrorMessage(err, 'Failed to delete draft.'));
    }
  };

  if (isLoading) {
    return (
      <div className="p-16 text-center">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-600 mx-auto mb-2" />
        <p className="text-sm text-slate-500">Loading manuscript details...</p>
      </div>
    );
  }

  if (error || !paper) {
    return (
      <div className="p-8 text-center bg-white rounded-xl border border-slate-200">
        <p className="text-sm font-semibold text-danger-600">Failed to load manuscript</p>
        <p className="text-xs text-slate-500 mt-1">
          The requested paper was not found or access was denied.
        </p>
        <Link
          to="/author"
          className="mt-4 inline-block px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-lg"
        >
          Return to Dashboard
        </Link>
      </div>
    );
  }

  // If in edit mode for a DRAFT paper, show the matching submission wizard
  if (isEditingDraft && paper.status === 'DRAFT') {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setIsEditingDraft(false)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Exit Edit Mode
        </button>
        {paper.submissionTarget === 'CONFERENCE' ? (
          <ConferenceSubmissionWizard initialPaper={paper} />
        ) : (
          <JournalSubmissionWizard initialPaper={paper} />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <Link
            to="/author/papers"
            className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors"
            aria-label="Back to my submissions"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded border border-indigo-200">
                {paper.paperCode}
              </span>
              <PaperStatusBadge status={paper.status} />
            </div>
            <h1 className="text-xl font-serif font-bold text-slate-900 mt-1">{paper.title}</h1>
          </div>
        </div>

        {paper.status === 'DRAFT' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsEditingDraft(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold rounded-lg transition-colors border border-indigo-200"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Continue Editing
            </button>
            <button
              type="button"
              onClick={() => setDeleteOpen(true)}
              className="p-1.5 text-slate-500 hover:text-danger-600 rounded-lg hover:bg-danger-50 transition-colors"
              title="Delete draft"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Lifecycle progress tracker: hidden for drafts and terminal/negative statuses, which have their
          own banner below instead */}
      {TRACKER_STEP_FOR_STATUS[paper.status] && (
        <Stepper steps={TRACKER_STEPS} current={TRACKER_STEP_FOR_STATUS[paper.status]!} />
      )}

      {/* Editorial status banners & author actions */}
      {paper.status === 'DESK_REJECTED' && paper.screeningNotes && (
        <Alert tone="error" title="Not selected for peer review">
          {paper.screeningNotes}
        </Alert>
      )}
      {paper.reviewPath === 'EDITORIAL_DIRECT' && (
        <Alert tone="info" title="Accepted by editorial decision">
          The editors accepted this manuscript without external peer review. Wherever it is
          published, it is labelled “Editorially accepted — not externally peer reviewed”.
        </Alert>
      )}
      {paper.submissionTarget === 'JOURNAL' &&
        ['ACCEPTED', 'PAID_AWAITING_PUBLICATION', 'IN_PRODUCTION', 'PUBLISHED'].includes(
          paper.status,
        ) && <PublicationFeeSection paperId={paper.id} />}
      {paper.status === 'REVISION_REQUIRED' && (
        <Alert tone="warning" title="A revision has been requested">
          Please read the editors’ letter and reviewer feedback below, then submit a revised
          manuscript
          {paper.revisionDeadline ? (
            <>
              {' '}
              by <strong>{formatDate(paper.revisionDeadline)}</strong>
            </>
          ) : null}
          .
          <div className="mt-2">
            <Link
              to={`/author/papers/${paper.id}/revision`}
              className="inline-flex items-center rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Submit revision
            </Link>
          </div>
        </Alert>
      )}
      {paper.status === 'WITHDRAWAL_REQUESTED' && (
        <Alert tone="info" title="Withdrawal requested">
          Your request is awaiting editorial confirmation. The editorial process is on hold.
        </Alert>
      )}
      {[
        'SUBMITTED',
        'ADMIN_SCREENING',
        'AWAITING_REVIEWER_ASSIGNMENT',
        'UNDER_REVIEW',
        'REVIEWS_COMPLETED',
        'DECISION_PENDING',
        'REVISION_REQUIRED',
        'REVISION_SUBMITTED',
        'ACCEPTED',
        'PAID_AWAITING_PUBLICATION',
      ].includes(paper.status) && (
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={() => setWithdrawOpen(true)}>
            Request withdrawal
          </Button>
        </div>
      )}

      {/* Grid: Main Info + Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Abstract */}
          <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-xs">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Abstract
            </h2>
            <p className="text-sm text-slate-700 leading-relaxed font-serif whitespace-pre-line">
              {paper.abstract}
            </p>

            <div className="mt-4 pt-4 border-t border-slate-100">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Indexing Keywords
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {paper.keywords?.map((k) => (
                  <span
                    key={k}
                    className="px-2.5 py-1 bg-slate-100 text-slate-700 text-xs rounded-md"
                  >
                    {k}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Author Roster */}
          <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-xs">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3 flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-500" />
              Author Roster ({paper.authors?.length || 0})
            </h2>
            <div className="space-y-3">
              {paper.authors?.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between p-3 border border-slate-100 rounded-lg bg-slate-50/50"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-6 h-6 rounded-full bg-slate-200 text-slate-700 font-bold flex items-center justify-center text-xs">
                      {a.authorOrder}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">
                          {a.firstName} {a.lastName}
                        </span>
                        {a.isCorresponding && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-success-50 text-success-800 border border-success-200">
                            <UserCheck className="w-3 h-3" />
                            Corresponding Author
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500">
                        {a.email} &bull; {a.affiliation}, {a.country}
                        {a.orcid && (
                          <span className="ml-2 font-mono text-xs">ORCID: {a.orcid}</span>
                        )}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Sidebar Info */}
        <div className="space-y-6">
          {/* Metadata Card */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-3 text-xs">
            <h3 className="font-semibold uppercase tracking-wider text-slate-500">
              Manuscript Information
            </h3>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-500">Subject Category</span>
              <span className="font-medium text-slate-800">{paper.subjectCategory}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-500">Current Version</span>
              <span className="font-medium text-slate-800">Version {paper.currentVersion}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-500">Created At</span>
              <span className="font-medium text-slate-800">
                {new Date(paper.createdAt).toLocaleDateString()}
              </span>
            </div>
            {paper.submittedAt && (
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Submitted At</span>
                <span className="font-medium text-slate-800">
                  {new Date(paper.submittedAt).toLocaleDateString()}
                </span>
              </div>
            )}
          </div>

          {/* Versions & Downloads */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-slate-500" />
              Manuscript Versions
            </h3>
            {(paper.versions?.length ?? 0) >= 2 && (
              <Link
                to={`/author/papers/${paper.id}/compare`}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:underline"
              >
                <GitCompare className="w-3.5 h-3.5" aria-hidden="true" />
                Compare versions
              </Link>
            )}
            {paper.versions?.map((v) => (
              <div
                key={v.id}
                className="p-3 bg-slate-50 rounded-lg border border-slate-200 flex justify-between items-center text-xs"
              >
                <div>
                  <span className="font-bold text-slate-900">Version {v.versionNumber}</span>
                  <p className="text-xs text-slate-500 font-mono mt-0.5">
                    SHA256: {v.fileChecksum.slice(0, 16)}...
                  </p>
                </div>
                <div className="flex flex-wrap justify-end gap-1.5">
                  <ViewDocumentButton
                    label="Manuscript"
                    ariaLabel={`View manuscript version ${v.versionNumber}`}
                    fetchFile={() => papersApi.downloadVersion(paper.id, v.id)}
                  />
                  <DownloadButton
                    label="Manuscript"
                    fetchFile={() => papersApi.downloadVersion(paper.id, v.id)}
                  />
                  {v.hasBlindedManuscript && (
                    <>
                      <ViewDocumentButton
                        label="Blinded"
                        ariaLabel={`View blinded manuscript version ${v.versionNumber}`}
                        fetchFile={() => papersApi.downloadVersion(paper.id, v.id, 'blinded')}
                      />
                      <DownloadButton
                        label="Blinded"
                        fetchFile={() => papersApi.downloadVersion(paper.id, v.id, 'blinded')}
                      />
                    </>
                  )}
                  {v.hasRebuttalLetter && (
                    <>
                      <ViewDocumentButton
                        label="Response letter"
                        ariaLabel={`View response letter for version ${v.versionNumber}`}
                        fetchFile={() => papersApi.downloadVersion(paper.id, v.id, 'rebuttal')}
                      />
                      <DownloadButton
                        label="Response letter"
                        fetchFile={() => papersApi.downloadVersion(paper.id, v.id, 'rebuttal')}
                      />
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <AuthorFeedbackSection
        paperId={paper.id}
        enabled={[
          'REVISION_REQUIRED',
          'REVISION_SUBMITTED',
          'ACCEPTED',
          'PAID_AWAITING_PUBLICATION',
          'REJECTED',
          'IN_PRODUCTION',
          'PUBLISHED',
          'UNDER_REVIEW',
          'DECISION_PENDING',
          'WITHDRAWAL_REQUESTED',
          'WITHDRAWN',
        ].includes(paper.status)}
      />
      <PaperTimeline paperId={paper.id} enabled={paper.status !== 'DRAFT'} />

      <Modal
        open={withdrawOpen}
        onClose={() => setWithdrawOpen(false)}
        size="sm"
        title="Request withdrawal"
        description="The editors must confirm your request. Pending reviews are put on hold."
        footer={
          <>
            <Button variant="secondary" onClick={() => setWithdrawOpen(false)}>
              Keep my submission
            </Button>
            <Button
              variant="danger"
              disabled={withdrawReason.trim().length < 10}
              loading={withdraw.isPending}
              onClick={() =>
                withdraw.mutate(withdrawReason.trim(), {
                  onSuccess: () => {
                    setWithdrawOpen(false);
                    setWithdrawReason('');
                  },
                })
              }
            >
              Request withdrawal
            </Button>
          </>
        }
      >
        <TextArea
          label="Reason for withdrawal"
          value={withdrawReason}
          onChange={(e) => setWithdrawReason(e.target.value)}
          rows={4}
          maxLength={2000}
          required
          help="At least 10 characters."
        />
      </Modal>

      <ConfirmDialog
        open={deleteOpen}
        title="Delete draft manuscript"
        message="This permanently deletes this draft and its uploaded files. This cannot be undone."
        confirmLabel="Delete draft"
        tone="danger"
        loading={deleteDraft.isPending}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={async () => {
          await handleDelete();
          setDeleteOpen(false);
        }}
      />
    </div>
  );
};
