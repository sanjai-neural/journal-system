import React from 'react';
import { FileText, ShieldAlert, Users } from 'lucide-react';
import type { AdminPaperDetailDTO } from '@journal/shared-types';
import { adminApi } from '../../services/admin.api.js';
import {
  Badge,
  Card,
  CardHeader,
  DownloadButton,
  EmptyState,
  ViewDocumentButton,
} from '../ui/index.js';
import { useAuditLogs } from '../../hooks/useAdmin.js';
import { formatDate, formatDateTime, humanize } from '../../utils/format.js';

export const PaperOverviewTab: React.FC<{ paper: AdminPaperDetailDTO }> = ({ paper }) => (
  <div className="grid gap-6 lg:grid-cols-3">
    <div className="space-y-6 lg:col-span-2">
      <Card>
        <CardHeader title="Abstract" />
        <div className="space-y-4 p-5">
          <p className="whitespace-pre-line font-serif text-sm leading-relaxed text-slate-700">
            {paper.abstract}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {paper.keywords.map((k) => (
              <Badge key={k} tone="slate">
                {k}
              </Badge>
            ))}
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title={`Authors (${paper.authors.length})`}
          icon={<Users className="h-4 w-4 text-slate-500" />}
          subtitle="Identities are visible to editors only — reviewers receive anonymised files"
          actions={<ShieldAlert className="h-4 w-4 text-amber-700" aria-label="Confidential" />}
        />
        <ul className="divide-y divide-slate-100">
          {paper.authors.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-5 py-3">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-200 text-xs font-bold text-slate-700">
                {a.authorOrder}
              </span>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {a.firstName} {a.lastName}{' '}
                  {a.isCorresponding ? (
                    <Badge tone="emerald" className="ml-1">
                      Corresponding
                    </Badge>
                  ) : null}
                </p>
                <p className="text-xs text-slate-500">
                  {a.email} · {a.affiliation}, {a.country}
                  {a.orcid ? ` · ORCID ${a.orcid}` : ''}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>

    <div className="space-y-6">
      <Card>
        <CardHeader title="Manuscript" />
        <dl className="divide-y divide-slate-100 text-xs">
          {[
            ['Subject', paper.subjectCategory],
            ['Submitted by', `${paper.submittingUser.name} (${paper.submittingUser.email})`],
            ['Submitted', formatDate(paper.submittedAt)],
            ['Current version', `v${paper.currentVersion}`],
            ...(paper.revisionDeadline
              ? [['Revision due', formatDate(paper.revisionDeadline)]]
              : []),
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 px-5 py-2.5">
              <dt className="text-slate-500">{k}</dt>
              <dd className="text-right font-medium text-slate-800">{v}</dd>
            </div>
          ))}
        </dl>
        {paper.screeningNotes ? (
          <p className="border-t border-slate-100 p-5 text-xs text-slate-600">
            <strong>Desk note:</strong> {paper.screeningNotes}
          </p>
        ) : null}
        {paper.withdrawalReason ? (
          <p className="border-t border-slate-100 p-5 text-xs text-danger-700">
            <strong>Withdrawal reason:</strong> {paper.withdrawalReason}
          </p>
        ) : null}
      </Card>

      <Card>
        <CardHeader
          title="Versions & files"
          icon={<FileText className="h-4 w-4 text-slate-500" />}
        />
        <ul className="divide-y divide-slate-100">
          {paper.versions.map((v) => (
            <li key={v.id} className="space-y-2 px-5 py-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Version {v.versionNumber}</span>
                <Badge tone={v.isLocked ? 'emerald' : 'amber'}>
                  {v.isLocked ? 'Locked' : 'Draft'}
                </Badge>
              </div>
              {v.changeSummary ? (
                <p className="text-xs italic text-slate-500">“{v.changeSummary}”</p>
              ) : null}
              <div className="flex flex-wrap gap-1.5">
                <ViewDocumentButton
                  label="Original"
                  ariaLabel={`View original manuscript version ${v.versionNumber}`}
                  fetchFile={() => adminApi.downloadVersion(paper.id, v.id, 'original')}
                />
                <DownloadButton
                  label="Original"
                  fetchFile={() => adminApi.downloadVersion(paper.id, v.id, 'original')}
                />
                {v.hasBlindedManuscript ? (
                  <>
                    <ViewDocumentButton
                      label="Blinded"
                      ariaLabel={`View blinded manuscript version ${v.versionNumber}`}
                      fetchFile={() => adminApi.downloadVersion(paper.id, v.id, 'blinded')}
                    />
                    <DownloadButton
                      label="Blinded"
                      fetchFile={() => adminApi.downloadVersion(paper.id, v.id, 'blinded')}
                    />
                  </>
                ) : null}
                {v.hasRebuttalLetter ? (
                  <>
                    <ViewDocumentButton
                      label="Response letter"
                      ariaLabel={`View response letter for version ${v.versionNumber}`}
                      fetchFile={() => adminApi.downloadVersion(paper.id, v.id, 'rebuttal')}
                    />
                    <DownloadButton
                      label="Response letter"
                      fetchFile={() => adminApi.downloadVersion(paper.id, v.id, 'rebuttal')}
                    />
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  </div>
);

export const PaperActivityTab: React.FC<{ paperId: string }> = ({ paperId }) => {
  const { data, isLoading } = useAuditLogs({
    entityType: 'Paper',
    entityId: paperId,
    pageSize: 50,
  });
  return (
    <Card>
      <CardHeader title="Paper activity" subtitle="Immutable audit entries for this manuscript" />
      {isLoading ? (
        <p className="p-5 text-sm text-slate-500">Loading…</p>
      ) : !data || data.items.length === 0 ? (
        <EmptyState title="No activity recorded" />
      ) : (
        <ol className="divide-y divide-slate-100">
          {data.items.map((e) => (
            <li
              key={e.id}
              className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="slate">{humanize(e.action)}</Badge>
                <span className="text-slate-600">{e.user?.email ?? e.userRole}</span>
                {(e.details as { from?: string; to?: string }).to ? (
                  <span className="text-slate-500">
                    {(e.details as { from?: string }).from
                      ? `${humanize((e.details as { from: string }).from)} → `
                      : ''}
                    <strong>{humanize((e.details as { to: string }).to)}</strong>
                  </span>
                ) : null}
              </div>
              <time dateTime={e.timestamp} className="text-slate-500">
                {formatDateTime(e.timestamp)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
};
