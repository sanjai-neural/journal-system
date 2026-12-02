import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BookOpen } from 'lucide-react';
import { journalsApi } from '../../services/journals.api.js';
import { Alert, Card, EmptyState, Skeleton } from '../../components/ui/index.js';

const JournalCard: React.FC<{ journal: { slug: string; name: string; shortName: string } }> = ({
  journal,
}) => (
  <Card className="p-5">
    <Link to={`/journals/${journal.slug}/archive`} className="block">
      <h2 className="font-serif text-lg font-bold text-slate-900">{journal.name}</h2>
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {journal.shortName}
      </p>
    </Link>
  </Card>
);

/**
 * Multi-journal support (AGENTS.md §3.6, chunk 3): active journals, plus archived ones in a separate
 * section — an archived journal keeps its public archive browsable, exactly as an archived conference does.
 */
export const JournalsListPage: React.FC = () => {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['public', 'journals'],
    queryFn: () => journalsApi.list(),
  });

  const active = data?.filter((j) => j.status === 'ACTIVE') ?? [];
  const archived = data?.filter((j) => j.status === 'ARCHIVED') ?? [];

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="space-y-2">
        <h1 className="font-serif text-3xl font-bold text-slate-900">Journals</h1>
        <p className="text-sm text-slate-600">Every journal published on this platform.</p>
      </header>

      {isError ? (
        <Alert tone="error">The journal list could not be loaded.</Alert>
      ) : isLoading ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : !data || data.length === 0 ? (
        <EmptyState icon={<BookOpen className="h-8 w-8" />} title="No journals yet" />
      ) : (
        <>
          <ul className="space-y-3">
            {active.map((j) => (
              <li key={j.id}>
                <JournalCard journal={j} />
              </li>
            ))}
          </ul>

          {archived.length > 0 ? (
            <section className="space-y-3">
              <h2 className="font-serif text-lg font-bold text-slate-900">Archived journals</h2>
              <ul className="space-y-3">
                {archived.map((j) => (
                  <li key={j.id}>
                    <JournalCard journal={j} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
};
