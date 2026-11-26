import React, { useRef } from 'react';
import type { IssueDetailDTO } from '@journal/shared-types';
import { useArchiveAction } from '../../../hooks/useArchiveAdmin.js';
import { archiveAdminApi } from '../../../services/archive-admin.api.js';
import { Button, Card, CardHeader } from '../../ui/index.js';

export const CoverPanel: React.FC<{
  issue: IssueDetailDTO;
  coverUrl: string | null;
  onStale: (message: string) => void;
}> = ({ issue, coverUrl, onStale }) => {
  const input = useRef<HTMLInputElement>(null);
  const upload = useArchiveAction(
    (file: File) => archiveAdminApi.setCover(issue.id, issue.version, file),
    { success: 'Cover saved.', onStale },
  );
  const remove = useArchiveAction(() => archiveAdminApi.removeCover(issue.id, issue.version), {
    success: 'Cover removed.',
    onStale,
  });
  const closed = issue.status === 'CLOSED';
  return (
    <Card as="section">
      <CardHeader title="Cover image" subtitle="PNG or JPEG, up to 5 MB. Public after release." />
      <div className="space-y-3 p-4">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={`Current cover of issue ${issue.number}`}
            className="h-52 w-36 rounded-lg border border-slate-200 object-cover"
          />
        ) : (
          <p className="text-sm text-slate-600">{issue.hasCover ? 'Loading…' : 'No cover yet.'}</p>
        )}
        {!closed ? (
          <div className="flex flex-wrap gap-2">
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg"
              className="sr-only"
              tabIndex={-1}
              aria-label="Cover image file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload.mutate(file);
                e.target.value = '';
              }}
            />
            <Button
              size="sm"
              variant="secondary"
              loading={upload.isPending}
              onClick={() => input.current?.click()}
            >
              {issue.hasCover ? 'Replace cover' : 'Upload cover'}
            </Button>
            {issue.hasCover ? (
              <Button
                size="sm"
                variant="ghost"
                loading={remove.isPending}
                onClick={() => remove.mutate(undefined)}
              >
                Remove cover
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
};
