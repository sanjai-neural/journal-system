import React, { useState } from 'react';
import type { ConferenceDetailDTO } from '@journal/shared-types';
import {
  useConferenceAction,
  useConferenceExtensions,
} from '../../../hooks/useConferencesAdmin.js';
import { conferencesAdminApi } from '../../../services/conferences-admin.api.js';
import { formatDateTime } from '../../../utils/format.js';
import { toFieldErrors } from '../../../utils/errors.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Skeleton,
  TextArea,
  TextInput,
} from '../../ui/index.js';

export const ExtensionsTab: React.FC<{ conference: ConferenceDetailDTO }> = ({ conference }) => {
  const extensions = useConferenceExtensions(conference.id);
  const [authorUserId, setAuthorUserId] = useState('');
  const [newDeadline, setNewDeadline] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const create = useConferenceAction(
    () =>
      conferencesAdminApi.createExtension(conference.id, {
        authorUserId: authorUserId.trim() || null,
        newSubmissionDeadline: new Date(newDeadline).toISOString(),
        reason: reason.trim(),
      }),
    {
      success: 'Extension created.',
      conferenceId: conference.id,
      showsValidationErrors: true,
      onDone: () => {
        setAuthorUserId('');
        setNewDeadline('');
        setReason('');
        setErrors({});
      },
      onError: (error) => setErrors(toFieldErrors(error)),
    },
  );
  const revoke = useConferenceAction(
    (extensionId: string) => conferencesAdminApi.revokeExtension(conference.id, extensionId),
    { success: 'Extension revoked.', conferenceId: conference.id },
  );

  const list = extensions.data ?? [];

  return (
    <div className="space-y-6">
      <Card className="p-5">
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setErrors({});
            create.mutate();
          }}
        >
          <TextInput
            label="Author account ID (leave empty for conference-wide)"
            value={authorUserId}
            onChange={(e) => setAuthorUserId(e.target.value)}
            error={errors.authorUserId ?? null}
          />
          <TextInput
            label="New submission deadline"
            type="datetime-local"
            value={newDeadline}
            onChange={(e) => setNewDeadline(e.target.value)}
            error={errors.newSubmissionDeadline ?? null}
            required
          />
          <TextArea
            label="Reason (at least 25 characters; shown only to administrators)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            error={errors.reason ?? null}
            required
          />
          <Button type="submit" loading={create.isPending}>
            Create extension
          </Button>
        </form>
      </Card>

      {extensions.isLoading ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : list.length === 0 ? (
        <EmptyState
          title="No deadline extensions"
          description="The base submission deadline applies to everyone."
        />
      ) : (
        <ul className="space-y-2">
          {list.map((ext) => (
            <li key={ext.id} className="rounded-lg border border-slate-200 p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <Badge tone={ext.authorUserId ? 'sky' : 'indigo'}>
                    {ext.authorUserId ? (ext.authorName ?? 'One author') : 'Conference-wide'}
                  </Badge>
                  <span className="ml-2 text-sm text-slate-800">
                    New deadline: {formatDateTime(ext.newSubmissionDeadline)}
                  </span>
                  {ext.revokedAt ? (
                    <Badge tone="rose" className="ml-2">
                      Revoked {formatDateTime(ext.revokedAt)}
                    </Badge>
                  ) : null}
                </div>
                {!ext.revokedAt ? (
                  <Button variant="danger" size="sm" onClick={() => revoke.mutate(ext.id)}>
                    Revoke
                  </Button>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-slate-500">{ext.reason}</p>
            </li>
          ))}
        </ul>
      )}
      {create.isError && !create.isPending ? (
        <Alert tone="error">That extension could not be created.</Alert>
      ) : null}
    </div>
  );
};
