import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { papersApi } from '../../services/papers.api.js';
import { Alert } from '../ui/index.js';
import { formatDate, formatInr } from '../../utils/format.js';

/** The author's publication fee. Reading it makes the server ask Razorpay. */
export const PublicationFeeSection: React.FC<{ paperId: string }> = ({ paperId }) => {
  const { data: payment } = useQuery({
    queryKey: ['paper', paperId, 'payment'],
    queryFn: () => papersApi.getPayment(paperId),
  });
  if (!payment || payment.status === 'CANCELLED') return null;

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
          Your paper is accepted. It moves on to publication once the fee is paid. You pay in
          Razorpay’s secure window by UPI, card or net banking.
          {payment.testMode ? (
            <strong className="mt-1 block">Test mode: no real money is taken.</strong>
          ) : null}
          <div className="mt-2">
            {/* a full page load, not a Link: only the payment page may load Razorpay's code */}
            <a
              href={`/author/papers/${paperId}/pay`}
              className="inline-flex items-center rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Pay {amount}
            </a>
          </div>
        </>
      ) : (
        'The fee cannot be paid online right now. Please contact the editorial office.'
      )}
    </Alert>
  );
};
