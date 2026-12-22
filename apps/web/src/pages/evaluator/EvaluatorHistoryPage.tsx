import React from 'react';
import { History } from 'lucide-react';
import { useEvaluatorHistory } from '../../hooks/useEvaluator.js';
import { evaluatorApi } from '../../services/evaluator.api.js';
import {
  Alert,
  Badge,
  Card,
  DataTable,
  DownloadButton,
  EmptyState,
  PageHeader,
  StatCard,
  TableSkeleton,
  Td,
  Th,
  ViewDocumentButton,
} from '../../components/ui/index.js';
import { RECOMMENDATION_LABEL, RECOMMENDATION_TONE } from '../../utils/labels.js';
import { formatDate } from '../../utils/format.js';

export const EvaluatorHistoryPage: React.FC = () => {
  const { data, isLoading, isError } = useEvaluatorHistory();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Review history"
        subtitle="Reviews you have submitted. Download a certificate of reviewing for any of them."
      />
      {isError ? <Alert tone="error">Your review history could not be loaded.</Alert> : null}

      {data ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Reviews submitted" value={data.totalSubmitted} />
          <StatCard label="Submitted on time" value={data.onTimeCount} />
          <StatCard
            label="Average turnaround"
            value={data.averageTurnaroundDays === null ? '—' : `${data.averageTurnaroundDays} days`}
          />
        </div>
      ) : null}

      <Card>
        {isLoading || !data ? (
          <TableSkeleton rows={4} cols={5} />
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={<History className="h-7 w-7" />}
            title="No submitted reviews yet"
            description="Once you submit a review it appears here, together with its certificate."
          />
        ) : (
          <DataTable caption="Submitted reviews, newest first">
            <thead>
              <tr>
                <Th>Manuscript</Th>
                <Th>Round</Th>
                <Th>Your recommendation</Th>
                <Th>Submitted</Th>
                <Th>Certificate</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((i) => (
                <tr key={i.assignmentId}>
                  <Td className="max-w-md">
                    <span className="font-semibold text-slate-900">{i.paperTitle}</span>
                    <p className="text-xs text-slate-600">
                      {i.paperCode} · version {i.versionNumber}
                    </p>
                  </Td>
                  <Td>Round {i.roundNumber}</Td>
                  <Td>
                    <Badge tone={RECOMMENDATION_TONE[i.recommendation]}>
                      {RECOMMENDATION_LABEL[i.recommendation]}
                    </Badge>
                  </Td>
                  <Td>
                    {formatDate(i.submittedAt)}
                    <p className="text-xs text-slate-600">
                      {i.turnaroundDays} {i.turnaroundDays === 1 ? 'day' : 'days'} ·{' '}
                      {i.submittedOnTime ? 'on time' : 'after the deadline'}
                    </p>
                  </Td>
                  <Td>
                    <div className="flex flex-col items-start gap-1.5">
                      <div className="flex gap-1.5">
                        <ViewDocumentButton
                          label="View certificate"
                          ariaLabel={`View certificate of reviewing for ${i.paperCode}`}
                          fetchFile={() =>
                            evaluatorApi.downloadCertificate(i.assignmentId, i.paperCode)
                          }
                        />
                        <DownloadButton
                          label="Certificate (PDF)"
                          ariaLabel={`Download certificate of reviewing for ${i.paperCode}`}
                          fetchFile={() =>
                            evaluatorApi.downloadCertificate(i.assignmentId, i.paperCode)
                          }
                        />
                      </div>
                      {i.earlierDecisionLetterRounds.map((round) => (
                        <div key={round} className="flex gap-1.5">
                          <ViewDocumentButton
                            label={`View decision letter (round ${round})`}
                            ariaLabel={`View decision letter for round ${round} of ${i.paperCode}`}
                            fetchFile={() =>
                              evaluatorApi.downloadDecisionLetter(i.assignmentId, round)
                            }
                          />
                          <DownloadButton
                            label={`Decision letter (round ${round})`}
                            ariaLabel={`Download decision letter for round ${round} of ${i.paperCode}`}
                            fetchFile={() =>
                              evaluatorApi.downloadDecisionLetter(i.assignmentId, round)
                            }
                          />
                        </div>
                      ))}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </Card>
    </div>
  );
};
