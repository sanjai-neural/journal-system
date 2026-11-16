import React from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, GitCompare } from 'lucide-react';
import type { RevisionVersionSummaryDTO } from '@journal/shared-types';
import { usePaperDetail, useRevisionComparison } from '../../hooks/usePapers.js';
import { papersApi } from '../../services/papers.api.js';
import { FeedbackRoundCard } from '../../components/papers/AuthorFeedbackSection.js';
import {
  Alert,
  Badge,
  Card,
  CardHeader,
  DataTable,
  DownloadButton,
  EmptyState,
  PageHeader,
  SelectInput,
  Skeleton,
  Th,
} from '../../components/ui/index.js';
import { toErrorStatus } from '../../utils/errors.js';
import { fileSizeLabel, formatDate } from '../../utils/format.js';

const toVersion = (value: string | null): number | undefined => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};

const sizeDelta = (bytes: number): string =>
  bytes === 0 ? 'no change' : `${bytes > 0 ? '+' : '−'}${fileSizeLabel(Math.abs(bytes))}`;

/** Row header + one cell per version, so screen readers announce "Version 2, File size, …". */
const Row: React.FC<{ label: string; from: React.ReactNode; to: React.ReactNode }> = ({
  label,
  from,
  to,
}) => (
  <tr>
    <th scope="row" className="px-4 py-3 text-left text-xs font-semibold text-slate-700">
      {label}
    </th>
    <td className="px-4 py-3 align-top text-sm text-slate-700">{from}</td>
    <td className="px-4 py-3 align-top text-sm text-slate-700">{to}</td>
  </tr>
);

const ResponseLetter: React.FC<{ paperId: string; version: RevisionVersionSummaryDTO }> = ({
  paperId,
  version,
}) =>
  version.hasResponseLetter ? (
    <span className="flex flex-wrap items-center gap-2">
      Provided
      <DownloadButton
        label="Download"
        ariaLabel={`Download the response letter for version ${version.versionNumber}`}
        fetchFile={() => papersApi.downloadVersion(paperId, version.versionId, 'rebuttal')}
      />
    </span>
  ) : (
    <span className="text-slate-600">None</span>
  );

/** The author's own comparison of two of their manuscript versions. Nothing about reviewers beyond /feedback. */
export const RevisionComparePage: React.FC = () => {
  const { paperId = '' } = useParams<{ paperId: string }>();
  const [params, setParams] = useSearchParams();
  const from = toVersion(params.get('from'));
  const to = toVersion(params.get('to'));
  const paper = usePaperDetail(paperId);
  const { data, isLoading, isError, error } = useRevisionComparison(paperId, from, to);

  const choose = (key: 'from' | 'to', value: number) => {
    if (!data) return;
    let nextFrom = key === 'from' ? value : data.from.versionNumber;
    let nextTo = key === 'to' ? value : data.to.versionNumber;
    if (nextFrom >= nextTo) {
      // keep the pair valid: move the other side to the nearest sensible neighbour
      if (key === 'from') nextTo = data.availableVersions.find((v) => v > nextFrom) ?? nextTo;
      else nextFrom = [...data.availableVersions].reverse().find((v) => v < nextTo) ?? nextFrom;
    }
    setParams({ from: String(nextFrom), to: String(nextTo) });
  };

  return (
    <div className="space-y-6">
      <Link
        to={`/author/papers/${paperId}`}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to the manuscript
      </Link>
      <PageHeader
        title="Compare versions"
        subtitle={paper.data ? `${paper.data.paperCode} · ${paper.data.title}` : undefined}
      />

      {isLoading ? (
        <Card>
          <div className="space-y-3 p-5">
            <Skeleton className="h-6 w-64" />
            <Skeleton className="h-32 w-full" />
          </div>
        </Card>
      ) : isError || !data ? (
        toErrorStatus(error) === 404 ? (
          <Card>
            <EmptyState
              icon={<GitCompare className="h-7 w-7" />}
              title="Nothing to compare yet"
              description="Once you submit a revision, you can compare it with the earlier version here."
            />
          </Card>
        ) : (
          <Alert tone="error">The comparison could not be loaded.</Alert>
        )
      ) : (
        <>
          <Card>
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <SelectInput
                label="Earlier version"
                value={data.from.versionNumber}
                onChange={(e) => choose('from', Number(e.target.value))}
              >
                {data.availableVersions.slice(0, -1).map((v) => (
                  <option key={v} value={v}>
                    Version {v}
                  </option>
                ))}
              </SelectInput>
              <SelectInput
                label="Later version"
                value={data.to.versionNumber}
                onChange={(e) => choose('to', Number(e.target.value))}
              >
                {data.availableVersions.slice(1).map((v) => (
                  <option key={v} value={v}>
                    Version {v}
                  </option>
                ))}
              </SelectInput>
            </div>
          </Card>

          <Card as="section">
            <CardHeader
              title="What changed"
              subtitle={`${data.differences.daysBetween} day${data.differences.daysBetween === 1 ? '' : 's'} between the two submissions`}
              actions={
                <Badge tone={data.differences.fileChanged ? 'emerald' : 'amber'}>
                  {data.differences.fileChanged
                    ? 'Manuscript file changed'
                    : 'Manuscript file is identical'}
                </Badge>
              }
            />
            <DataTable
              caption={`Comparison of version ${data.from.versionNumber} and version ${data.to.versionNumber}`}
            >
              <thead>
                <tr>
                  <Th>
                    <span className="sr-only">Property</span>
                  </Th>
                  <Th>Version {data.from.versionNumber}</Th>
                  <Th>Version {data.to.versionNumber}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <Row
                  label="Submitted"
                  from={formatDate(data.from.submittedAt)}
                  to={formatDate(data.to.submittedAt)}
                />
                <Row
                  label="File size"
                  from={fileSizeLabel(data.from.fileSizeBytes)}
                  to={
                    <>
                      {fileSizeLabel(data.to.fileSizeBytes)}{' '}
                      <span className="text-slate-600">
                        ({sizeDelta(data.differences.fileSizeDeltaBytes)})
                      </span>
                    </>
                  }
                />
                <Row
                  label="Anonymised copy"
                  from={data.from.hasBlindedManuscript ? 'Provided' : 'None'}
                  to={data.to.hasBlindedManuscript ? 'Provided' : 'None'}
                />
                <Row
                  label="Response letter"
                  from={<ResponseLetter paperId={paperId} version={data.from} />}
                  to={<ResponseLetter paperId={paperId} version={data.to} />}
                />
              </tbody>
            </DataTable>
          </Card>

          <Card as="section">
            <CardHeader title={`Your summary of the changes in version ${data.to.versionNumber}`} />
            <p className="whitespace-pre-wrap p-5 text-sm leading-relaxed text-slate-800">
              {data.to.changeSummary ?? 'No summary was provided.'}
            </p>
          </Card>

          <section aria-labelledby="responds-heading" className="space-y-3">
            <h2 id="responds-heading" className="font-serif text-lg font-bold text-slate-900">
              What version {data.to.versionNumber} responds to
            </h2>
            {data.respondsTo ? (
              <FeedbackRoundCard paperId={paperId} round={data.respondsTo} />
            ) : (
              <Alert tone="info">
                There is no recorded editorial decision for version {data.from.versionNumber}.
              </Alert>
            )}
          </section>
        </>
      )}
    </div>
  );
};
