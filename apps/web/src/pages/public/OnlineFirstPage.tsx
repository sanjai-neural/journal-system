import React from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useOnlineFirst } from '../../hooks/useArchive.js';
import { ArticleCards } from '../../components/archive/ArticleCards.js';
import { Alert, Card, EmptyState, Pagination, Skeleton } from '../../components/ui/index.js';
import { Seo } from '../../components/layout/Seo.js';
import { journalBasePath } from '../../utils/journal-path.js';

export const OnlineFirstPage: React.FC = () => {
  const { journalSlug } = useParams<{ journalSlug?: string }>();
  const base = journalBasePath(journalSlug);
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const { data, isLoading, isError } = useOnlineFirst(page, 10, journalSlug);
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Seo title="Online First" />
      <Link
        to={`${base}/archive`}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-900"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Archive
      </Link>
      <header className="space-y-2">
        <h1 className="font-serif text-3xl font-bold text-slate-900">Online First</h1>
        <p className="text-sm text-slate-600">
          Peer-reviewed, accepted articles published ahead of their issue.
        </p>
      </header>
      {isError ? (
        <Alert tone="error">The articles could not be loaded right now.</Alert>
      ) : isLoading ? (
        <Skeleton className="h-48 w-full rounded-xl" />
      ) : data && data.items.length > 0 ? (
        <>
          <ArticleCards articles={data.items} journalSlug={journalSlug} />
          <Pagination
            page={data.meta.page}
            totalPages={data.meta.totalPages}
            totalCount={data.meta.totalCount}
            onPageChange={(n) => setParams({ page: String(n) })}
          />
        </>
      ) : (
        <Card>
          <EmptyState title="No article is waiting for an issue" />
        </Card>
      )}
    </div>
  );
};
