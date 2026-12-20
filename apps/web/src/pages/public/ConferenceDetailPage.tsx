import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Calendar, Clock, FileText, MapPin } from 'lucide-react';
import { conferencesPublicApi } from '../../services/conferences-public.api.js';
import { Alert, Badge, Button, Card, Skeleton } from '../../components/ui/index.js';
import { formatDate, formatDateTime } from '../../utils/format.js';

export const ConferenceDetailPage: React.FC = () => {
  const { slug = '' } = useParams();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['public', 'conference', slug],
    queryFn: () => conferencesPublicApi.get(slug),
    enabled: Boolean(slug),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <Alert tone="error">This conference could not be found.</Alert>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-serif text-2xl font-bold text-slate-900">{data.name}</h1>
          {data.isOpenForSubmission ? (
            <Badge tone="emerald">Open for submission</Badge>
          ) : (
            <Badge tone="slate">Submissions closed</Badge>
          )}
        </div>
        <p className="mt-1 text-sm text-slate-600">
          {data.acronym} {data.editionYear}
        </p>
      </div>

      <Card className="space-y-3 p-5 text-sm text-slate-700">
        <p>{data.description}</p>
        <div className="flex flex-wrap gap-4 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" /> Submission deadline{' '}
            {formatDateTime(data.submissionDeadline)} ({data.timezone})
          </span>
          {data.startDate ? (
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5" /> {formatDate(data.startDate)}
              {data.endDate ? ` – ${formatDate(data.endDate)}` : ''}
            </span>
          ) : null}
          {data.city || data.country ? (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5" />{' '}
              {[data.venue, data.city, data.country].filter(Boolean).join(', ')} (
              {data.attendanceMode.replace('_', ' ').toLowerCase()})
            </span>
          ) : null}
        </div>
      </Card>

      {data.tracks.length > 0 ? (
        <Card className="p-5">
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Tracks</h2>
          <ul className="space-y-2">
            {data.tracks.map((t) => (
              <li key={t.id} className="text-sm text-slate-700">
                <span className="font-medium">{t.name}</span>
                {t.description ? <span className="text-slate-500"> — {t.description}</span> : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {data.files.length > 0 ? (
        <Card className="p-5">
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Documents</h2>
          <ul className="space-y-1">
            {data.files.map((f) => (
              <li key={f.id}>
                <a
                  href={conferencesPublicApi.fileUrl(data.slug, f.id)}
                  className="inline-flex items-center gap-1.5 text-sm text-accent-700 hover:underline"
                >
                  <FileText className="h-3.5 w-3.5" /> {f.title}
                </a>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div>
        {data.isOpenForSubmission ? (
          <Link to={`/author/submit/conference?conference=${data.slug}`}>
            <Button type="button">Submit a paper</Button>
          </Link>
        ) : (
          <Button type="button" disabled title="Submissions are closed for this conference">
            Submit a paper
          </Button>
        )}
      </div>
    </div>
  );
};
