import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { papersApi } from '../../services/papers.api.js';
import { useApiMutation } from '../../hooks/useApiMutation.js';
import { Alert, Button } from '../ui/index.js';
import { formatDate, formatInr } from '../../utils/format.js';

/** The author's publication fee. Reading it makes the server ask Razorpay, so coming back from paying updates it. */
export const PublicationFeeSection: React.FC<{ paperId: string }> = ({ paperId }) => {
  const { data: payment } = useQuery({
    queryKey: ['paper', paperId, 'payment'],
    queryFn: () => papersApi.getPayment(paperId),
  });
  const pay = useApiMutation(() => papersApi.startPayment(paperId), {
    invalidate: [['paper', paperId, 'payment']],
    onSuccess: ({ url }) => {
      if (url) window.location.assign(url);
    },
  });
  if (!payment) return null;

  const amount = formatInr(payment.amountInr);
  if (payment.status === 'PAID') {
    return (
      <Alert tone="success" title="Publication fee paid">
        We received {amount} on {formatDate(payment.paidAt)}. Thank you.
      </Alert>
    );
  }
  if (payment.status === 'WAIVED') {
    return (
      <Alert tone="success" title="Publication fee waived">
        You do not need to pay anything for this paper.
      </Alert>
    );
  }
  return (
    <Alert tone="warning" title={`Publication fee due: ${amount}`}>
      {payment.canPay ? (
        <>
          Your paper is accepted. It moves on to publication once the fee is paid. You pay on
          Razorpay’s secure page by UPI, card or net banking.
          <div className="mt-2">
            <Button size="sm" loading={pay.isPending} onClick={() => pay.mutate()}>
              Pay {amount}
            </Button>
          </div>
        </>
      ) : (
        'The fee cannot be paid online right now. Please contact the editorial office.'
      )}
    </Alert>
  );
};
