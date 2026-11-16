import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Send } from 'lucide-react';
import { usePaperDetail } from '../../hooks/usePapers.js';
import { useApiMutation } from '../../hooks/useApiMutation.js';
import { papersApi } from '../../services/papers.api.js';
import { AuthorFeedbackSection } from '../../components/papers/AuthorFeedbackSection.js';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  FileField,
  PageHeader,
  Spinner,
  TextArea,
} from '../../components/ui/index.js';
import { formatDate } from '../../utils/format.js';

const MB = 1024 * 1024;
const ACCEPT_DOCS =
  '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function fileError(file: File | null, maxMb: number): string | null {
  if (!file) return null;
  if (!/\.(pdf|docx)$/i.test(file.name)) return 'Only PDF or DOCX files are accepted.';
  if (file.size > maxMb * MB) return `The file exceeds the ${maxMb} MB limit.`;
  return null;
}

export const RevisionSubmissionPage: React.FC = () => {
  const { paperId = '' } = useParams<{ paperId: string }>();
  const navigate = useNavigate();
  const { data: paper, isLoading } = usePaperDetail(paperId);
  const [manuscript, setManuscript] = useState<File | null>(null);
  const [blinded, setBlinded] = useState<File | null>(null);
  const [rebuttal, setRebuttal] = useState<File | null>(null);
  const [summary, setSummary] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [attempted, setAttempted] = useState(false);

  const submit = useApiMutation(
    () =>
      papersApi.submitRevision(
        paperId,
        { manuscript: manuscript!, blindedManuscript: blinded!, rebuttalLetter: rebuttal! },
        summary.trim(),
      ),
    {
      invalidate: [['paper'], ['author']],
      success: (d) => `Version ${d.versionNumber} submitted. The editors have been notified.`,
      onSuccess: () => navigate(`/author/papers/${paperId}`),
    },
  );

  if (isLoading) return <Spinner label="Loading manuscript…" />;
  if (!paper) return <Alert tone="error">Manuscript not found.</Alert>;
  if (paper.status !== 'REVISION_REQUIRED') {
    return (
      <div className="space-y-4">
        <Alert tone="info" title="No revision is currently requested">
          A revised manuscript can only be submitted after the editors request a revision.
        </Alert>
        <Link
          to={`/author/papers/${paperId}`}
          className="text-sm font-semibold text-indigo-600 hover:underline"
        >
          Back to the manuscript
        </Link>
      </div>
    );
  }

  const errors = {
    manuscript: !manuscript ? 'The revised manuscript is required.' : fileError(manuscript, 25),
    blinded: !blinded
      ? 'A blinded copy is required for anonymous re-review.'
      : fileError(blinded, 25),
    rebuttal: !rebuttal ? 'A point-by-point response letter is required.' : fileError(rebuttal, 10),
    summary:
      summary.trim().length < 50
        ? `Describe your changes in at least 50 characters (${summary.trim().length}/50).`
        : null,
    confirmed: confirmed ? null : 'Please confirm the blinded copy is anonymous.',
  };
  const valid = Object.values(errors).every((e) => !e);

  return (
    <div className="space-y-6">
      <Link
        to={`/author/papers/${paperId}`}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to {paper.paperCode}
      </Link>
      <PageHeader
        title="Submit revised manuscript"
        subtitle={`${paper.title}${paper.revisionDeadline ? ` · due ${formatDate(paper.revisionDeadline)}` : ''}`}
      />
      <Alert tone="info">
        A revision creates a new immutable version (v{paper.currentVersion + 1}); earlier versions
        are never overwritten.
      </Alert>

      <AuthorFeedbackSection paperId={paper.id} enabled />

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setAttempted(true);
          if (valid) submit.mutate();
        }}
        className="space-y-6"
      >
        <Card>
          <CardHeader title="Revision files" />
          <div className="space-y-5 p-5">
            <FileField
              label="Revised manuscript (with author details)"
              accept={ACCEPT_DOCS}
              file={manuscript}
              onChange={setManuscript}
              required
              help="PDF or DOCX, up to 25 MB"
              error={attempted ? errors.manuscript : fileError(manuscript, 25)}
            />
            <FileField
              label="Revised blinded manuscript (anonymised)"
              accept={ACCEPT_DOCS}
              file={blinded}
              onChange={setBlinded}
              required
              help="Remove names, affiliations and acknowledgments. PDF or DOCX, up to 25 MB"
              error={attempted ? errors.blinded : fileError(blinded, 25)}
            />
            <FileField
              label="Point-by-point response letter"
              accept={ACCEPT_DOCS}
              file={rebuttal}
              onChange={setRebuttal}
              required
              help="PDF or DOCX, up to 10 MB"
              error={attempted ? errors.rebuttal : fileError(rebuttal, 10)}
            />
            <label className="flex items-start gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-1"
              />
              <span>
                I confirm that the blinded document has been prepared for anonymous review.
              </span>
            </label>
            {attempted && errors.confirmed ? (
              <p role="alert" className="text-[11px] font-medium text-rose-600">
                {errors.confirmed}
              </p>
            ) : null}
          </div>
        </Card>

        <Card>
          <CardHeader title="Summary of changes" />
          <div className="p-5">
            <TextArea
              label="What did you change?"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              rows={5}
              maxLength={2000}
              counter
              required
              error={attempted ? errors.summary : null}
              help="At least 50 characters."
            />
          </div>
        </Card>

        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => navigate(`/author/papers/${paperId}`)}>
            Cancel
          </Button>
          <Button type="submit" loading={submit.isPending} icon={<Send className="h-4 w-4" />}>
            Submit revision
          </Button>
        </div>
      </form>
    </div>
  );
};
