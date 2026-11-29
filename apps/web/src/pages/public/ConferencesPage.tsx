import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Clock, MapPin } from 'lucide-react';
import { conferencesPublicApi } from '../../services/conferences-public.api.js';
import { Alert, Badge, Card, EmptyState, Skeleton } from '../../components/ui/index.js';
import { formatDate } from '../../utils/format.js';

export const ConferencesPage: React.FC = () => {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['public', 'conferences'],
    queryFn: () => conferencesPublicApi.list(),
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div>
        <h1 className="font-serif text-2xl font-bold text-slate-900">Conferences</h1>
        <p className="mt-1 text-sm text-slate-600">
          Conferences open for submission are shown first, then upcoming, then past.
        </p>
      </div>

      {isError ? (
        <Alert tone="error">Conferences could not be loaded.</Alert>
      ) : isLoading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : !data || data.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-8 w-8" />}
          title="No conferences yet"
          description="Check back later for upcoming conferences."
        />
      ) : (
        <ul className="space-y-3">
          {data.map((c) => (
            <li key={c.id}>
              <Card className="p-5">
                <Link to={`/conferences/${c.slug}`} className="block">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-serif text-lg font-bold text-slate-900">{c.name}</h2>
                    <span className="text-sm text-slate-500">
                      {c.acronym} {c.editionYear}
                    </span>
                    {c.isOpenForSubmission ? (
                      <Badge tone="emerald">Open for submission</Badge>
                    ) : (
                      <Badge tone="slate">Submissions closed</Badge>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" /> Deadline {formatDate(c.submissionDeadline)}
                    </span>
                    {c.city || c.country ? (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" />{' '}
                        {[c.city, c.country].filter(Boolean).join(', ')}
                      </span>
                    ) : null}
                  </div>
                </Link>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
