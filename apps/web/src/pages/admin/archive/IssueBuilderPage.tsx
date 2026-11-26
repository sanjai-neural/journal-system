import React, { useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, Plus } from 'lucide-react';
import type { IssueArticleDTO, IssueDetailDTO, PublicationDTO } from '@journal/shared-types';
import {
  useArchiveAction,
  useIssue,
  useIssueCandidates,
  useRefreshArchive,
} from '../../../hooks/useArchiveAdmin.js';
import { usePublicationMutations } from '../../../hooks/useAdmin.js';
import { useCoverUrl } from '../../../hooks/useCoverUrl.js';
import { archiveAdminApi, type IssueTransition } from '../../../services/archive-admin.api.js';
import { adminApi } from '../../../services/admin.api.js';
import { useToast } from '../../../components/ui/Toast.js';
import { toErrorMessage } from '../../../utils/errors.js';
import { ArticleList } from '../../../components/admin/archive/ArticleList.js';
import { PageRangePanel } from '../../../components/admin/archive/PageRangePanel.js';
import { ReleaseChecklist } from '../../../components/admin/archive/ReleaseChecklist.js';
import { CoverPanel } from '../../../components/admin/archive/CoverPanel.js';
import { IssueModal } from '../../../components/admin/archive/IssueModal.js';
import { IssueStatusBadge } from '../../../components/admin/archive/StatusBadges.js';
import {
  fromLocalInput,
  scheduleProblem,
  toLocalInput,
} from '../../../components/admin/archive/logic.js';
import { ProductionModal } from '../../../components/admin/PublicationModals.js';
import { IssueContents } from '../../../components/archive/IssueContents.js';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Modal,
  SearchList,
  Skeleton,
  TextInput,
} from '../../../components/ui/index.js';
import { formatDateTime, humanize } from '../../../utils/format.js';

type Confirm = IssueTransition | 'delete' | null;

const CONFIRM: Record<
  Exclude<Confirm, null>,
  { title: string; label: string; danger?: boolean; message: (issue: IssueDetailDTO) => string }
> = {
  open: {
    title: 'Open the issue',
    label: 'Open issue',
    message: () => 'An open issue can be scheduled or released. It is still not public.',
  },
  unschedule: {
    title: 'Unschedule the issue',
    label: 'Unschedule',
    message: () => 'It will not be released by itself, and its contents can be edited again.',
  },
  release: {
    title: 'Release the issue now',
    label: 'Release now',
    danger: true,
    message: (i) =>
      `This publishes ${i.articles.length} article${i.articles.length === 1 ? '' : 's'} in Volume ${i.volumeNumber}, Issue ${i.number} for everyone, immediately. The contents and order can never change afterwards. Corresponding authors are e-mailed.`,
  },
  close: {
    title: 'Close the issue',
    label: 'Close issue',
    danger: true,
    message: (i) =>
      i.releasedAt
        ? 'The issue stays public and is marked closed. This cannot be undone.'
        : 'This empty issue ends without ever being published. This cannot be undone.',
  },
  delete: {
    title: 'Delete the issue',
    label: 'Delete issue',
    danger: true,
    message: () => 'This empty issue will be removed.',
  },
};

export const IssueBuilderPage: React.FC = () => {
  const { issueId = '' } = useParams<{ issueId: string }>();
  const query = useIssue(issueId);
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefreshArchive();
  const publicationMutations = usePublicationMutations();

  const [stale, setStale] = useState('');
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [editingDetails, setEditingDetails] = useState(false);
  const [adding, setAdding] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [when, setWhen] = useState('');
  const [editingArticle, setEditingArticle] = useState<PublicationDTO | null>(null);
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);

  const issue = query.data;
  const coverUrl = useCoverUrl(issueId, Boolean(issue?.hasCover), issue?.version ?? 0);
  const candidates = useIssueCandidates(issueId, adding);
  const preview = useArchivePreview(issueId, previewing, issue?.version ?? 0);

  const onStale = useCallback((message: string) => setStale(message), []);
  const closeEditor = useCallback(() => {
    setEditingArticle(null);
    refresh();
  }, [refresh]);

  const transition = useArchiveAction(
    (action: IssueTransition) => archiveAdminApi.transition(issueId, action, issue!.version),
    {
      success: (i) => `Issue is now ${humanize(i.status).toLowerCase()}.`,
      onDone: () => {
        setConfirm(null);
        setStale('');
      },
      onStale,
      onError: () => setConfirm(null),
    },
  );
  const remove = useArchiveAction(() => archiveAdminApi.deleteIssue(issueId, issue!.version), {
    success: 'Issue deleted.',
    onDone: () => navigate('/admin/archive/issues'),
    onStale,
    onError: () => setConfirm(null),
  });
  const schedule = useArchiveAction(
    (at: string) => archiveAdminApi.schedule(issueId, issue!.version, at),
    {
      success: 'Issue scheduled.',
      onDone: () => {
        setScheduling(false);
        setStale('');
      },
      onStale,
      onError: () => setScheduling(false),
    },
  );
  const reorder = useArchiveAction(
    (ids: string[]) => archiveAdminApi.reorder(issueId, issue!.version, ids),
    {
      onDone: () => setStale(''),
      onStale,
    },
  );
  const add = useArchiveAction(
    (paperId: string) => archiveAdminApi.addArticle(issueId, issue!.version, paperId),
    { success: 'Article added to the issue.', onStale },
  );
  const takeOut = useArchiveAction(
    (a: IssueArticleDTO) => archiveAdminApi.removeArticle(issueId, a.publicationId, issue!.version),
    { success: 'Article removed from the issue.', onStale },
  );
  const upload = useArchiveAction(
    ({ article, file }: { article: IssueArticleDTO; file: File }) =>
      adminApi.uploadCameraReady(article.publicationId, file),
    { success: 'Camera-ready PDF saved.', onStale },
  );

  if (query.isLoading) return <Skeleton className="h-96 w-full rounded-xl" />;
  if (query.isError || !issue) {
    return (
      <Alert tone="error" title="Issue not found">
        <Link to="/admin/archive/issues" className="font-semibold underline">
          Back to volumes and issues
        </Link>
      </Alert>
    );
  }

  const name = `Volume ${issue.volumeNumber}, Issue ${issue.number}`;
  const editable = issue.contentsEditable;
  const busy =
    reorder.isPending || add.isPending || takeOut.isPending || upload.isPending || query.isFetching;
  // the new order shows at once; the stored one replaces it when the server answers
  const articles = pendingOrder
    ? pendingOrder
        .map((id) => issue.articles.find((a) => a.publicationId === id))
        .filter((a): a is IssueArticleDTO => Boolean(a))
    : issue.articles;
  const canRelease = issue.status === 'OPEN' || issue.status === 'SCHEDULED';
  const gatePasses = issue.blockers.length === 0;

  const doReorder = (ids: string[]) => {
    setPendingOrder(ids);
    reorder.mutate(ids, { onSettled: () => setPendingOrder(null) });
  };

  const openArticleEditor = async (article: IssueArticleDTO) => {
    try {
      setEditingArticle(await adminApi.getPublication(article.publicationId));
    } catch (error) {
      toast.error(toErrorMessage(error));
    }
  };

  const options = (candidates.data ?? []).map((c) => ({
    value: c.paperId,
    label: `${c.paperCode} · ${c.title}`,
    detail: `${c.authorsLabel} · ${
      c.isOnlineFirst ? 'Online First' : humanize(c.paperStatus).toLowerCase()
    }`,
  }));

  return (
    <div className="space-y-5">
      <div>
        <Link
          to="/admin/archive/issues"
          className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Volumes & issues
        </Link>
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-serif text-2xl font-bold text-slate-900">{name}</h1>
              <IssueStatusBadge status={issue.status} />
            </div>
            <p className="mt-1 break-words text-sm text-slate-700">
              {issue.title ?? 'Untitled issue'}
              {issue.isSpecialIssue ? ' · Special issue' : ''}
            </p>
            <p className="text-xs text-slate-600">
              {issue.releasedAt
                ? `Released ${formatDateTime(issue.releasedAt)}`
                : issue.scheduledReleaseAt
                  ? `Scheduled for ${formatDateTime(issue.scheduledReleaseAt)}`
                  : issue.plannedReleaseAt
                    ? `Planned for ${formatDateTime(issue.plannedReleaseAt)}`
                    : 'No date set'}
            </p>
          </div>
          <div role="group" aria-label="Issue actions" className="flex flex-wrap gap-2">
            {issue.status !== 'CLOSED' ? (
              <Button variant="secondary" onClick={() => setEditingDetails(true)}>
                Edit details
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setPreviewing(true)}>
              Preview
            </Button>
            {issue.releasedAt ? (
              <Link
                to={`/archive/issues/${issue.id}`}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
              >
                Public page <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ) : null}
            {issue.status === 'DRAFT' ? (
              <Button onClick={() => setConfirm('open')}>Open issue</Button>
            ) : null}
            {canRelease ? (
              <>
                <Button
                  variant="secondary"
                  disabled={!gatePasses}
                  onClick={() => {
                    setWhen(toLocalInput(issue.scheduledReleaseAt ?? issue.plannedReleaseAt));
                    setScheduling(true);
                  }}
                >
                  {issue.status === 'SCHEDULED' ? 'Reschedule' : 'Schedule'}
                </Button>
                {issue.status === 'SCHEDULED' ? (
                  <Button variant="secondary" onClick={() => setConfirm('unschedule')}>
                    Unschedule
                  </Button>
                ) : null}
                <Button
                  variant="success"
                  disabled={!gatePasses}
                  onClick={() => setConfirm('release')}
                >
                  Release now
                </Button>
              </>
            ) : null}
            {issue.status === 'RELEASED' ||
            ((issue.status === 'DRAFT' || issue.status === 'OPEN') &&
              issue.articles.length === 0) ? (
              <Button variant="secondary" onClick={() => setConfirm('close')}>
                Close issue
              </Button>
            ) : null}
            {!issue.releasedAt && issue.status !== 'SCHEDULED' && issue.articles.length === 0 ? (
              <Button variant="danger" onClick={() => setConfirm('delete')}>
                Delete issue
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {stale ? <Alert tone="warning">{stale}</Alert> : null}
      {issue.releaseFailureReason ? (
        <Alert tone="error" title="The scheduled release did not happen">
          {issue.releaseFailureReason}
        </Alert>
      ) : null}
      {issue.status === 'SCHEDULED' ? (
        <Alert tone="info">
          A scheduled issue is locked, so that what you scheduled is what gets released. Unschedule
          it to make changes.
        </Alert>
      ) : null}
      {issue.releaseEmails ? (
        <p className="text-sm text-slate-700">
          Release e-mails to corresponding authors: {issue.releaseEmails.sent} sent,{' '}
          {issue.releaseEmails.pending} waiting, {issue.releaseEmails.failed} failed.
        </p>
      ) : null}

      {!issue.releasedAt && issue.status !== 'CLOSED' ? <ReleaseChecklist issue={issue} /> : null}

      <Card as="section">
        <CardHeader
          title="Articles"
          subtitle={
            editable ? 'Drag a row, or use Move up and Move down.' : 'The contents are fixed.'
          }
          actions={
            editable ? (
              <Button
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                disabled={busy}
                onClick={() => setAdding(true)}
              >
                Add paper
              </Button>
            ) : undefined
          }
        />
        {articles.length === 0 ? (
          <EmptyState
            title="No articles in this issue"
            description="Add accepted papers, then upload their camera-ready PDFs."
          />
        ) : (
          <ArticleList
            articles={articles}
            editable={editable}
            busy={busy}
            onReorder={doReorder}
            onRemove={(a) => takeOut.mutate(a)}
            onUpload={(article, file) => upload.mutate({ article, file })}
            onEdit={(a) => void openArticleEditor(a)}
          />
        )}
      </Card>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_260px]">
        {editable ? <PageRangePanel issue={issue} onStale={onStale} /> : <div />}
        <CoverPanel issue={issue} coverUrl={coverUrl} onStale={onStale} />
      </div>

      <Modal open={adding} onClose={() => setAdding(false)} title={`Add a paper to ${name}`}>
        <p className="mb-2 text-sm text-slate-700">
          Accepted and in-production papers that are in no issue, and Online First articles. Adding
          an accepted paper moves it into production.
        </p>
        <div className="rounded-lg border border-slate-200">
          <SearchList
            label="Search papers waiting for an issue"
            placeholder="Search by title, ID or author"
            options={options}
            loading={candidates.isLoading}
            error={candidates.isError ? 'Papers could not be loaded.' : null}
            onRetry={() => void candidates.refetch()}
            emptyText="No paper is waiting for an issue."
            onSelect={(paperId) => {
              setAdding(false);
              add.mutate(paperId);
            }}
          />
        </div>
      </Modal>

      <Modal
        open={previewing}
        onClose={() => setPreviewing(false)}
        size="xl"
        title="Preview: as readers will see it"
        description="Only editors can see this until the issue is released."
      >
        {preview.error ? (
          <Alert tone="error">{preview.error}</Alert>
        ) : preview.data ? (
          <IssueContents issue={preview.data} coverUrl={coverUrl} preview headingLevel="h3" />
        ) : (
          <Skeleton className="h-64 w-full" />
        )}
      </Modal>

      <Modal
        open={scheduling}
        onClose={() => setScheduling(false)}
        title={`Schedule ${name}`}
        description="The issue is released by itself at this time, if the release checks still pass."
        footer={
          <>
            <Button variant="secondary" onClick={() => setScheduling(false)}>
              Cancel
            </Button>
            <Button
              disabled={Boolean(scheduleProblem(when))}
              loading={schedule.isPending}
              onClick={() => schedule.mutate(fromLocalInput(when)!)}
            >
              Schedule release
            </Button>
          </>
        }
      >
        <TextInput
          label="Release date and time (your time zone)"
          type="datetime-local"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          error={when ? scheduleProblem(when) : null}
          required
        />
      </Modal>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm ? CONFIRM[confirm].title : ''}
        message={confirm ? CONFIRM[confirm].message(issue) : ''}
        confirmLabel={confirm ? CONFIRM[confirm].label : 'Confirm'}
        tone={confirm && CONFIRM[confirm].danger ? 'danger' : 'primary'}
        loading={transition.isPending || remove.isPending}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm === 'delete') remove.mutate(undefined);
          else if (confirm) transition.mutate(confirm);
        }}
      />

      <IssueModal
        open={editingDetails}
        onClose={() => setEditingDetails(false)}
        issue={issue}
        suggestion={null}
        onStale={onStale}
      />
      <ProductionModal
        open={editingArticle !== null}
        onClose={closeEditor}
        mutations={publicationMutations}
        editing={editingArticle}
      />
    </div>
  );
};

/** The public view of the issue, read again whenever the issue changes while the preview is open. */
function useArchivePreview(issueId: string, open: boolean, version: number) {
  const [state, setState] = useState<{
    data: Awaited<ReturnType<typeof archiveAdminApi.preview>> | null;
    error: string | null;
  }>({ data: null, error: null });
  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setState({ data: null, error: null });
    archiveAdminApi
      .preview(issueId)
      .then((data) => !cancelled && setState({ data, error: null }))
      .catch(
        (error) =>
          !cancelled &&
          setState({
            data: null,
            error: toErrorMessage(error, 'The preview could not be loaded.'),
          }),
      );
    return () => {
      cancelled = true;
    };
  }, [issueId, open, version]);
  return state;
}
