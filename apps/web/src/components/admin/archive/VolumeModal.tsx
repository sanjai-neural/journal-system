import React, { useEffect, useState } from 'react';
import type { VolumeDTO } from '@journal/shared-types';
import { useArchiveAction } from '../../../hooks/useArchiveAdmin.js';
import { archiveAdminApi } from '../../../services/archive-admin.api.js';
import { Alert, Button, Modal, SelectInput, TextInput } from '../../ui/index.js';

interface Props {
  open: boolean;
  onClose: () => void;
  /** The volume to edit, or null to create one starting from `suggested`. */
  volume: VolumeDTO | null;
  suggested: { number: number; year: number };
}

export const VolumeModal: React.FC<Props> = ({ open, onClose, volume, suggested }) => {
  const [number, setNumber] = useState('');
  const [year, setYear] = useState('');
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState<'DRAFT' | 'OPEN'>('OPEN');
  useEffect(() => {
    if (!open) return;
    setNumber(String(volume?.number ?? suggested.number));
    setYear(String(volume?.year ?? suggested.year));
    setTitle(volume?.title ?? '');
    setStatus(volume?.status === 'DRAFT' ? 'DRAFT' : 'OPEN');
    // start from the values at the moment of opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, volume?.id]);

  const save = useArchiveAction(
    () => {
      if (!volume) {
        return archiveAdminApi.createVolume({
          number: Number(number),
          year: Number(year),
          title: title.trim() || null,
          status,
        });
      }
      const closed = volume.status === 'CLOSED';
      const fixed = volume.hasReleasedIssue;
      return archiveAdminApi.updateVolume(volume.id, {
        expectedVersion: volume.version,
        title: title.trim() || null,
        ...(closed || fixed ? {} : { number: Number(number), year: Number(year) }),
        ...(closed || volume.status === status ? {} : { status }),
      });
    },
    { success: volume ? 'Volume saved.' : 'Volume created.', onDone: onClose, onStale: onClose },
  );

  const identityLocked = Boolean(volume && (volume.hasReleasedIssue || volume.status === 'CLOSED'));
  const valid =
    Number.isInteger(Number(number)) &&
    Number(number) >= 1 &&
    Number(year) >= 1800 &&
    Number(year) <= 2999;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={volume ? `Edit volume ${volume.number}` : 'New volume'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate(undefined)}>
            {volume ? 'Save volume' : 'Create volume'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextInput
          label="Volume number"
          type="number"
          min={1}
          value={number}
          disabled={identityLocked}
          onChange={(e) => setNumber(e.target.value)}
          required
        />
        <TextInput
          label="Year"
          type="number"
          min={1800}
          value={year}
          disabled={identityLocked}
          onChange={(e) => setYear(e.target.value)}
          required
        />
        <TextInput
          containerClassName="sm:col-span-2"
          label="Title (optional)"
          value={title}
          maxLength={255}
          onChange={(e) => setTitle(e.target.value)}
        />
        {volume?.status !== 'CLOSED' ? (
          <SelectInput
            label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'OPEN')}
          >
            {!volume || volume.status === 'DRAFT' ? <option value="DRAFT">Draft</option> : null}
            <option value="OPEN">Open</option>
          </SelectInput>
        ) : null}
      </div>
      {identityLocked ? (
        <div className="mt-4">
          <Alert tone="info">
            {volume?.status === 'CLOSED'
              ? 'A closed volume can only have its title corrected.'
              : 'This volume has released issues. Its number and year are part of their citations.'}
          </Alert>
        </div>
      ) : null}
    </Modal>
  );
};
