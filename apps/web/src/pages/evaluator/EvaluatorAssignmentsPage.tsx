import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList } from 'lucide-react';
import type { EvaluatorAssignmentListItemDTO } from '@journal/shared-types';
import { useEvaluatorAssignments } from '../../hooks/useEvaluator.js';
import {
  Alert,
  Badge,
  Card,
  DataTable,
  EmptyState,
  PageHeader,
  TableSkeleton,
  Tabs,
  Td,
  Th,
} from '../../components/ui/index.js';
import { ASSIGNMENT_STATUS_TONE } from '../../utils/labels.js';
import { deadlineLabel, formatDate, humanize } from '../../utils/format.js';

const GROUPS: Array<{ id: string; label: string; statuses: string[]; empty: string }> = [
  {
    id: 'active',
    label: 'Active reviews',
    statuses: ['ACCEPTED', 'IN_PROGRESS'],
    empty: 'No active reviews. Accepted assignments appear here.',
  },
  { id: 'invited', label: 'Invitations', statuses: ['INVITED'], empty: 'No pending invitations.' },
  {
    id: 'completed',
    label: 'Completed',
    statuses: ['SUBMITTED'],
    empty: 'You have not submitted any reviews yet.',
  },
  {
    id: 'history',
    label: 'Declined / withdrawn',
    statuses: ['DECLINED', 'CANCELLED'],
    empty: 'Nothing here.',
  },
];

const Table: React.FC<{ items: EvaluatorAssignmentListItemDTO[]; empty: string }> = ({
  items,
  empty,
}) =>
  items.length === 0 ? (
    <Card>
      <EmptyState icon={<ClipboardList className="h-7 w-7" />} title={empty} />
    </Card>
  ) : (
    <Card>
      <DataTable caption="Review assignments">
        <thead>
          <tr>
            <Th>Manuscript</Th>
            <Th>Round</Th>
            <Th>Status</Th>
            <Th>Deadline</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((i) => {
            const linkable = !['DECLINED', 'CANCELLED'].includes(i.assignmentStatus);
            const d = deadlineLabel(i.deadlineAt);
            const live = ['INVITED', 'ACCEPTED', 'IN_PROGRESS'].includes(i.assignmentStatus);
            return (
              <tr key={i.assignmentId} className="hover:bg-slate-50/70">
                <Td className="max-w-md">
                  {linkable ? (
                    <Link
                      to={`/evaluator/assignments/${i.assignmentId}`}
                      className="font-semibold text-slate-900 hover:text-indigo-700 hover:underline"
                    >
                      {i.paperTitle}
                    </Link>
                  ) : (
                    <span className="font-semibold text-slate-500">{i.paperTitle}</span>
                  )}
                  <p className="text-[11px] text-slate-500">
                    {i.paperCode} · {i.subjectCategory}
                  </p>
                </Td>
                <Td className="text-xs">
                  Round {i.roundNumber} · v{i.versionNumber}
                </Td>
                <Td>
                  <Badge tone={ASSIGNMENT_STATUS_TONE[i.assignmentStatus]}>
                    {humanize(i.assignmentStatus)}
                  </Badge>
                </Td>
                <Td className="whitespace-nowrap text-xs">
                  {formatDate(i.deadlineAt)}
                  {live ? (
                    <span
                      className={`block text-[11px] ${d.overdue ? 'font-semibold text-rose-600' : d.soon ? 'text-amber-700' : 'text-slate-500'}`}
                    >
                      {d.text}
                    </span>
                  ) : null}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
    </Card>
  );

export const EvaluatorAssignmentsPage: React.FC = () => {
  const { data, isLoading, isError } = useEvaluatorAssignments();
  const [tab, setTab] = useState('active');

  return (
    <div className="space-y-6">
      <PageHeader
        title="My assignments"
        subtitle="Manuscripts you have been invited to evaluate under double-blind review."
      />
      {isError ? <Alert tone="error">Your assignments could not be loaded.</Alert> : null}
      {isLoading || !data ? (
        <Card>
          <TableSkeleton rows={4} cols={4} />
        </Card>
      ) : (
        <Tabs
          label="Assignment groups"
          activeId={tab}
          onChange={setTab}
          tabs={GROUPS.map((g) => {
            const items = data.filter((i) => g.statuses.includes(i.assignmentStatus));
            return {
              id: g.id,
              label: g.label,
              badge:
                items.length > 0 ? (
                  <Badge tone={g.id === 'invited' ? 'amber' : 'slate'}>{items.length}</Badge>
                ) : undefined,
              content: <Table items={items} empty={g.empty} />,
            };
          })}
        />
      )}
    </div>
  );
};
