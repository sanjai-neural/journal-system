import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { adminApi } from '../../services/admin.api.js';
import { Alert, Badge, Card, DataTable, EmptyState, TableSkeleton, Td, Th } from '../ui/index.js';
import { formatInr, formatTableDate, humanize } from '../../utils/format.js';

const TONE = { REQUESTED: 'amber', PAID: 'emerald', WAIVED: 'slate', CANCELLED: 'slate' } as const;

/** Every publication fee: asked, paid or waived. */
export const PaymentsTable: React.FC = () => {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin', 'payments'],
    queryFn: () => adminApi.payments(),
  });
  if (isError) return <Alert tone="error">The payments could not be loaded.</Alert>;
  return (
    <Card>
      {isLoading || !data ? (
        <TableSkeleton rows={4} cols={6} />
      ) : data.length === 0 ? (
        <EmptyState
          title="No publication fees yet"
          description="A fee appears here when a paper is accepted by a journal that charges one. Set the fee in the journal's details."
        />
      ) : (
        <DataTable caption="Publication fees">
          <thead>
            <tr>
              <Th>Paper</Th>
              <Th>Author</Th>
              <Th>Amount</Th>
              <Th>Status</Th>
              <Th>Date</Th>
              <Th>Razorpay payment</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.map((p) => (
              <tr key={p.paperId}>
                <Td className="max-w-md">
                  <Link
                    to={`/admin/papers/${p.paperId}`}
                    className="font-semibold hover:text-indigo-700 hover:underline"
                  >
                    {p.title}
                  </Link>
                  <span className="block font-mono text-xs text-slate-500">{p.paperCode}</span>
                </Td>
                <Td className="text-xs">{p.authorName}</Td>
                <Td className="whitespace-nowrap">{formatInr(p.amountInr)}</Td>
                <Td>
                  <Badge tone={TONE[p.status]}>
                    {p.status === 'REQUESTED' ? 'Not paid' : humanize(p.status)}
                  </Badge>
                  {p.refundsDue.length > 0 ? (
                    <Badge tone="rose" className="ml-1">
                      Refund may be due
                    </Badge>
                  ) : null}
                  {p.isTest ? (
                    <Badge tone="amber" className="ml-1">
                      Test
                    </Badge>
                  ) : null}
                </Td>
                <Td className="whitespace-nowrap text-xs">
                  {formatTableDate(p.paidAt ?? p.waivedAt ?? p.requestedAt)}
                </Td>
                <Td className="font-mono text-xs">{p.razorpayPaymentId ?? '—'}</Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </Card>
  );
};
