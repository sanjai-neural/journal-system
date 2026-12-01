import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { usePublicIssue } from '../../hooks/useArchive.js';
import { archiveApi } from '../../services/archive.api.js';
import { IssueContents } from '../../components/archive/IssueContents.js';
import { Alert, Spinner } from '../../components/ui/index.js';
import { Seo } from '../../components/layout/Seo.js';
import { journalBasePath } from '../../utils/journal-path.js';

/** One released issue: cover, editorial note, special-issue banner, retraction notice and table of contents. */
export const IssuePage: React.FC = () => {
  const { issueId = '', journalSlug } = useParams<{ issueId: string; journalSlug?: string }>();
  const base = journalBasePath(journalSlug);
  const { data, isLoading, isError } = usePublicIssue(issueId, journalSlug);

  if (isLoading) return <Spinner label="Loading issue…" />;
  if (isError || !data) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <Alert tone="error" title="Issue not found">
          It may not have been released yet, or the link is incorrect.
        </Alert>
        <Link
          to={`${base}/archive`}
          className="text-sm font-semibold text-indigo-700 hover:underline"
        >
          Browse the archive
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Seo title={`Volume ${data.volume}, Issue ${data.issue}`} />
      <Link
        to={`${base}/archive`}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-900"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Archive
      </Link>
      <IssueContents
        issue={data}
        coverUrl={data.hasCover ? archiveApi.coverUrl(data.id, journalSlug) : null}
        journalSlug={journalSlug}
      />
    </div>
  );
};
