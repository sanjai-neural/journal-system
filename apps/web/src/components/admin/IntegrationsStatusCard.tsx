import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plug } from 'lucide-react';
import { featuresApi } from '../../services/features.api.js';
import { Alert, Badge, Card, CardHeader, Skeleton } from '../ui/index.js';

const FEATURES = [
  { key: 'orcidSignIn', label: 'Sign in with ORCID' },
  { key: 'similarityCheck', label: 'Similarity check' },
] as const;

/** Honest status of the optional integrations. Both are off until real credentials and a verified adapter exist. */
export const IntegrationsStatusCard: React.FC = () => {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['public', 'features'],
    queryFn: () => featuresApi.flags(),
    staleTime: 60_000,
  });

  return (
    <Card as="section">
      <CardHeader
        title="Optional integrations"
        subtitle="They stay off until real credentials are supplied"
        icon={<Plug className="h-4 w-4 text-slate-500" aria-hidden="true" />}
      />
      <div className="space-y-3 p-5">
        {isError ? <Alert tone="error">The integration status could not be loaded.</Alert> : null}
        {isLoading ? <Skeleton className="h-10 w-full" /> : null}
        {data ? (
          <ul className="divide-y divide-slate-100" aria-label="Integration status">
            {FEATURES.map((f) => (
              <li key={f.key} className="flex items-center justify-between py-2 text-sm">
                <span className="text-slate-800">{f.label}</span>
                <Badge tone={data[f.key].enabled ? 'emerald' : 'slate'}>
                  {data[f.key].enabled ? 'Enabled' : 'Not configured'}
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-[11px] text-slate-600">
          Nothing is simulated: with no provider connected, no similarity score or ORCID
          verification is ever shown. See <span className="font-mono">docs/INTEGRATIONS.md</span>.
        </p>
      </div>
    </Card>
  );
};
