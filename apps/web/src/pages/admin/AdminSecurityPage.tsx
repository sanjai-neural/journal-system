import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, KeyRound } from 'lucide-react';
import { adminApi } from '../../services/admin.api.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  PageHeader,
  Skeleton,
  TextInput,
} from '../../components/ui/index.js';
import { toErrorMessage } from '../../utils/errors.js';
import { formatDateTime } from '../../utils/format.js';

/** The administrator's own two-factor settings: status and fresh recovery codes (guarded by a current code). */
export const AdminSecurityPage: React.FC = () => {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ['admin', '2fa'],
    queryFn: () => adminApi.twoFactorStatus(),
  });
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const regenerate = useMutation({
    mutationFn: (value: string) => adminApi.regenerateRecoveryCodes(value),
    onSuccess: (data) => {
      setCodes(data.recoveryCodes);
      setCode('');
      void queryClient.invalidateQueries({ queryKey: ['admin', '2fa'] });
    },
  });

  const download = (list: string[]) => {
    const url = URL.createObjectURL(
      new Blob([`Recovery codes. Each code works once.\n\n${list.join('\n')}\n`], {
        type: 'text/plain',
      }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  const remaining = status.data?.recoveryCodesRemaining ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Security"
        subtitle="Two-factor authentication is required for every administrator."
      />

      <Card as="section">
        <CardHeader
          title="Two-factor authentication"
          icon={<KeyRound className="h-4 w-4 text-slate-500" aria-hidden="true" />}
        />
        <div className="space-y-2 p-5 text-sm">
          {status.isError ? (
            <Alert tone="error">Your two-factor status could not be loaded.</Alert>
          ) : null}
          {status.isLoading ? <Skeleton className="h-10 w-full" /> : null}
          {status.data ? (
            <>
              <p className="flex items-center gap-2">
                <span className="font-semibold text-slate-900">Authenticator app</span>
                <Badge tone={status.data.status === 'ACTIVE' ? 'emerald' : 'amber'}>
                  {status.data.status === 'ACTIVE' ? 'On' : 'Not set up'}
                </Badge>
              </p>
              {status.data.enrolledAt ? (
                <p className="text-slate-600">Set up {formatDateTime(status.data.enrolledAt)}.</p>
              ) : null}
              <p className="text-slate-800">
                Recovery codes left: <strong>{remaining}</strong>
                {remaining <= 3 ? (
                  <span className="text-amber-800"> (consider generating new ones)</span>
                ) : null}
              </p>
            </>
          ) : null}
          <p className="text-xs text-slate-600">
            Lost your device and your codes? Another administrator can reset your setup from the
            Users page, or run <span className="font-mono">npm run admin:2fa-reset</span> on the
            server.
          </p>
        </div>
      </Card>

      <Card as="section">
        <CardHeader title="New recovery codes" subtitle="Replaces all earlier codes" />
        <form
          className="space-y-3 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            regenerate.mutate(code);
          }}
        >
          {regenerate.isError ? (
            <Alert tone="error">
              {toErrorMessage(regenerate.error, 'That code was not accepted.')}
            </Alert>
          ) : null}
          <TextInput
            label="Current authenticator code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            help="Needed so that a stolen session alone cannot issue recovery codes."
          />
          <Button
            type="submit"
            loading={regenerate.isPending}
            disabled={status.data?.status !== 'ACTIVE'}
          >
            Generate new recovery codes
          </Button>
        </form>

        {codes ? (
          <div className="space-y-3 border-t border-slate-100 p-5">
            <p className="text-sm font-semibold text-slate-900">
              Your new recovery codes (shown only now)
            </p>
            <ol
              aria-label="New recovery codes"
              className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-4 font-mono text-sm font-semibold text-slate-900"
            >
              {codes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ol>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                icon={<Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => void navigator.clipboard?.writeText(codes.join('\n'))}
              >
                Copy codes
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => download(codes)}
              >
                Download codes
              </Button>
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  );
};
