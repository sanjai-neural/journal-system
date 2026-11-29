import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { useConferenceAction, useConferenceTracks } from '../../../hooks/useConferencesAdmin.js';
import { conferencesAdminApi } from '../../../services/conferences-admin.api.js';
import { Alert, Badge, Button, EmptyState, Skeleton, TextInput } from '../../ui/index.js';

export const TracksTab: React.FC<{ conferenceId: string }> = ({ conferenceId }) => {
  const tracks = useConferenceTracks(conferenceId);
  const [name, setName] = useState('');

  const create = useConferenceAction(
    () => conferencesAdminApi.createTrack(conferenceId, { name: name.trim() }),
    { success: 'Track added.', conferenceId, onDone: () => setName('') },
  );
  const toggleActive = useConferenceAction(
    ({ trackId, isActive }: { trackId: string; isActive: boolean }) =>
      conferencesAdminApi.updateTrack(conferenceId, trackId, { isActive }),
    { conferenceId },
  );
  const remove = useConferenceAction(
    (trackId: string) => conferencesAdminApi.deleteTrack(conferenceId, trackId),
    { success: 'Track deleted.', conferenceId },
  );
  const reorder = useConferenceAction(
    (trackIds: string[]) => conferencesAdminApi.reorderTracks(conferenceId, trackIds),
    { conferenceId },
  );

  const list = tracks.data ?? [];
  const move = (index: number, dir: -1 | 1) => {
    const next = [...list];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    reorder.mutate(next.map((t) => t.id));
  };

  return (
    <div className="space-y-5">
      <form
        noValidate
        className="flex items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <TextInput
          label="New track name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="flex-1"
        />
        <Button
          type="submit"
          icon={<Plus className="h-4 w-4" />}
          loading={create.isPending}
          disabled={!name.trim()}
        >
          Add track
        </Button>
      </form>

      {tracks.isLoading ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : list.length === 0 ? (
        <EmptyState
          title="No tracks yet"
          description="At least one active track is required to publish."
        />
      ) : (
        <ul className="space-y-2">
          {list.map((t, index) => (
            <li
              key={t.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3"
            >
              <div className="flex items-center gap-2">
                <div className="flex flex-col">
                  <button
                    type="button"
                    aria-label={`Move ${t.name} up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                    className="rounded p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${t.name} down`}
                    disabled={index === list.length - 1}
                    onClick={() => move(index, 1)}
                    className="rounded p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div>
                  <span className="text-sm font-medium text-slate-800">{t.name}</span>
                  {!t.isActive ? (
                    <Badge tone="slate" className="ml-2">
                      Inactive
                    </Badge>
                  ) : null}
                  <span className="ml-2 text-xs text-slate-500">
                    {t.paperCount} submission{t.paperCount === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => toggleActive.mutate({ trackId: t.id, isActive: !t.isActive })}
                >
                  {t.isActive ? 'Deactivate' : 'Activate'}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={t.paperCount > 0}
                  onClick={() => remove.mutate(t.id)}
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {remove.isError ? <Alert tone="error">That track could not be deleted.</Alert> : null}
    </div>
  );
};
