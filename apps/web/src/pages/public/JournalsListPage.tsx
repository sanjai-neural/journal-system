import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BookOpen } from 'lucide-react';
import { journalsApi } from '../../services/journals.api.js';
import { Alert, Card, EmptyState, Skeleton } from '../../components/ui/index.js';

/** Multi-journal support (AGENTS.md §3.6, chunk 2): the minimal public journal list. */
export const JournalsListPage: React.FC = () => {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['public', 'journals'],
    queryFn: () => journalsApi.list(),
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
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
        <ul className="space-y-3">
          {data.map((j) => (
            <li key={j.id}>
              <Card className="p-5">
                <Link to={`/journals/${j.slug}/archive`} className="block">
                  <h2 className="font-serif text-lg font-bold text-slate-900">{j.name}</h2>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    {j.shortName}
                  </p>
                </Link>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
