import React from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useCurrentIssue } from '../../hooks/useArchive.js';
import { Alert, Button, Card, EmptyState, Spinner } from '../../components/ui/index.js';
import { journalBasePath } from '../../utils/journal-path.js';

/** A stable address for "the latest issue": it forwards to that issue's own page. */
export const CurrentIssuePage: React.FC = () => {
  const { journalSlug } = useParams<{ journalSlug?: string }>();
  const base = journalBasePath(journalSlug);
  const { data, isLoading, isError, refetch } = useCurrentIssue(journalSlug);
  if (isLoading) return <Spinner label="Loading the current issue…" />;
  if (isError) {
    return (
      <div className="mx-auto max-w-xl space-y-3">
        <Alert tone="error">The current issue could not be loaded.</Alert>
        <Button variant="secondary" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (data) return <Navigate to={`${base}/archive/issues/${data.id}`} replace />;
  return (
    <div className="mx-auto max-w-xl">
      <Card>
        <EmptyState
          title="No issue has been released yet"
          description="Articles published ahead of an issue are listed under Online First."
          action={
            <Link
              to={`${base}/archive/online-first`}
              className="font-semibold text-indigo-700 underline underline-offset-2"
            >
              Online First articles
            </Link>
          }
        />
      </Card>
    </div>
  );
};
