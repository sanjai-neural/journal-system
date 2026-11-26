import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import type { UnassignedPaperDTO } from '@journal/shared-types';
import { useArchiveAction, useIssues, useUnassigned } from '../../../hooks/useArchiveAdmin.js';
import { archiveAdminApi } from '../../../services/archive-admin.api.js';
import { adminApi } from '../../../services/admin.api.js';
import { PaperStatusBadge } from '../../../components/papers/PaperStatusBadge.js';
import {
  Alert,
  Button,
  Card,
  DataTable,
  EmptyState,
  FileField,
  Modal,
  PageHeader,
  SelectInput,
  TableSkeleton,
  Td,
  Th,
} from '../../../components/ui/index.js';

/** Assign a waiting paper to a draft or open issue. */
const AssignModal: React.FC<{ paper: UnassignedPaperDTO | null; onClose: () => void }> = ({
  paper,
  onClose,
}) => {
  const issues = useIssues({}, paper !== null);
  const [issueId, setIssueId] = useState('');
  useEffect(() => setIssueId(''), [paper?.paperId]);
  const open = (issues.data ?? []).filter((i) => i.status === 'DRAFT' || i.status === 'OPEN');
  const chosen = open.find((i) => i.id === issueId);
  const assign = useArchiveAction(
    () => archiveAdminApi.addArticle(chosen!.id, chosen!.version, paper!.paperId),
    {
      success: (i) => `Added to Volume ${i.volumeNumber}, Issue ${i.number}.`,
      onDone: onClose,
    },
  );
  return (
    <Modal
      open={paper !== null}
      onClose={onClose}
      title="Assign to an issue"
      description={paper ? `${paper.paperCode} · ${paper.title}` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!chosen}
            loading={assign.isPending}
            onClick={() => assign.mutate(undefined)}
          >
            Assign to issue
          </Button>
        </>
      }
    >
      {issues.isError ? (
        <Alert tone="error">Issues could not be loaded.</Alert>
      ) : !issues.isLoading && open.length === 0 ? (
        <Alert tone="info">
          There is no draft or open issue.{' '}
          <Link to="/admin/archive/issues" className="font-semibold underline">
            Create one under Volumes & issues
          </Link>
          .
        </Alert>
      ) : (
        <SelectInput label="Issue" value={issueId} onChange={(e) => setIssueId(e.target.value)}>
          <option value="">Choose an issue…</option>
          {open.map((i) => (
            <option key={i.id} value={i.id}>
              Volume {i.volumeNumber}, Issue {i.number}
              {i.title ? ` · ${i.title}` : ''} ({i.articleCount} article
              {i.articleCount === 1 ? '' : 's'})
            </option>
          ))}
        </SelectInput>
      )}
    </Modal>
  );
};

/** Publish a waiting paper now, ahead of any issue. */
const OnlineFirstModal: React.FC<{ paper: UnassignedPaperDTO | null; onClose: () => void }> = ({
  paper,
  onClose,
}) => {
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => setFile(null), [paper?.paperId]);
  const publish = useArchiveAction(
    async () => {
      // an accepted paper enters production first, through the same gate as everywhere else
      const publicationId =
        paper!.publicationId ??
        (await adminApi.createPublication({ paperId: paper!.paperId })).publicationId;
      return adminApi.publishOnlineFirst(publicationId, file);
    },
    { success: 'Published Online First.', onDone: onClose, onError: onClose },
  );
  const ready = Boolean(file) || Boolean(paper?.hasCameraReadyFile);
  return (
    <Modal
      open={paper !== null}
      onClose={onClose}
      title="Publish as Online First"
      description={paper ? `${paper.paperCode} · ${paper.title}` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="success"
            disabled={!ready}
            loading={publish.isPending}
            onClick={() => publish.mutate(undefined)}
          >
            Publish Online First
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Alert tone="warning">
          The article becomes public immediately, before any issue. You can add it to an issue
          later.
        </Alert>
        <FileField
          label={
            paper?.hasCameraReadyFile
              ? 'Camera-ready PDF (optional: one is already uploaded)'
              : 'Camera-ready PDF'
          }
          help="PDF only, up to 25 MB"
          accept="application/pdf,.pdf"
          file={file}
          onChange={setFile}
          required={!paper?.hasCameraReadyFile}
        />
      </div>
    </Modal>
  );
};

export const UnassignedPage: React.FC = () => {
  const { data, isLoading, isError, refetch } = useUnassigned();
  const [assigning, setAssigning] = useState<UnassignedPaperDTO | null>(null);
  const [online, setOnline] = useState<UnassignedPaperDTO | null>(null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Unassigned papers"
        subtitle="Accepted and in-production papers that are in no issue and not published Online First."
      />
      <Card>
        {isError ? (
          <div className="space-y-3 p-5">
            <Alert tone="error">The queue could not be loaded.</Alert>
            <Button variant="secondary" onClick={() => void refetch()}>
              Try again
            </Button>
          </div>
        ) : isLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : !data || data.length === 0 ? (
          <EmptyState
            icon={<Inbox className="h-7 w-7" aria-hidden="true" />}
            title="Nothing is waiting"
            description="Accepted papers appear here until they join an issue or are published Online First."
          />
        ) : (
          <DataTable caption="Papers waiting for an issue">
            <thead>
              <tr>
                <Th className="w-32">ID</Th>
                <Th>Paper</Th>
                <Th className="w-40">Status</Th>
                <Th className="w-56">
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((p) => (
                <tr key={p.paperId}>
                  <Td className="font-mono text-xs text-indigo-700">{p.paperCode}</Td>
                  <Td>
                    <Link
                      to={`/admin/papers/${p.paperId}`}
                      className="font-semibold hover:text-indigo-700 hover:underline"
                    >
                      {p.title}
                    </Link>
                    <p className="text-xs text-slate-600">
                      {p.authorsLabel}
                      {p.hasCameraReadyFile ? ' · camera-ready PDF uploaded' : ''}
                    </p>
                  </Td>
                  <Td>
                    <PaperStatusBadge status={p.paperStatus} />
                  </Td>
                  <Td>
                    <div className="flex flex-col items-stretch gap-1">
                      <Button size="sm" onClick={() => setAssigning(p)}>
                        Assign to issue<span className="sr-only">: {p.paperCode}</span>
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setOnline(p)}>
                        Publish as Online First<span className="sr-only">: {p.paperCode}</span>
                      </Button>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </Card>
      <AssignModal paper={assigning} onClose={() => setAssigning(null)} />
      <OnlineFirstModal paper={online} onClose={() => setOnline(null)} />
    </div>
  );
};
