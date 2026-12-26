import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import type { VerifyPaymentPayload } from '@journal/shared-types';
import { papersApi } from '../../services/papers.api.js';
import { useApiMutation } from '../../hooks/useApiMutation.js';
import { Alert, Button, Card, PageHeader, Skeleton } from '../../components/ui/index.js';
import { formatInr } from '../../utils/format.js';
import { toErrorMessage } from '../../utils/errors.js';

/** https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/ */
interface RazorpayResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

const loadRazorpay = () =>
  new Promise<void>((resolve, reject) => {
    if (window.Razorpay) return resolve();
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('Razorpay could not be loaded. Check your connection and try again.'));
    };
    document.head.append(script);
  });

/**
 * The one page that loads Razorpay's code (the server's page policy allows it nowhere else), so it is entered and left
 * with full page loads. "Paid" is shown only once the server has confirmed it with Razorpay.
 */
export const PublicationFeePage: React.FC = () => {
  const { paperId = '' } = useParams<{ paperId: string }>();
  const paperUrl = `/author/papers/${paperId}`;
  const [confirming, setConfirming] = useState(false);
  const {
    data: payment,
    error,
    refetch,
  } = useQuery({
    queryKey: ['paper', paperId, 'payment'],
    queryFn: () => papersApi.getPayment(paperId),
    refetchInterval: (query) =>
      confirming && query.state.data?.status === 'REQUESTED' ? 5000 : false,
  });
  const refresh = [['paper', paperId, 'payment']];
  const verify = useApiMutation(
    (body: VerifyPaymentPayload) => papersApi.verifyPayment(paperId, body),
    { invalidate: refresh, silentError: true },
  );
  const pay = useApiMutation(
    async () => {
      const [order] = await Promise.all([papersApi.checkout(paperId), loadRazorpay()]).catch(
        async (reason: unknown) => {
          await refetch(); // it may have been paid or waived in the meantime
          throw reason;
        },
      );
      new window.Razorpay!({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amountInr * 100,
        currency: 'INR',
        name: order.journalName,
        description: order.description,
        prefill: order.payer,
        handler: (response: RazorpayResponse) => {
          setConfirming(true);
          verify.mutate({
            razorpayOrderId: response.razorpay_order_id,
            razorpayPaymentId: response.razorpay_payment_id,
            razorpaySignature: response.razorpay_signature,
          });
        },
      }).open();
    },
    { silentError: true },
  );
  const back = (
    <a href={paperUrl} className="text-sm font-semibold text-indigo-700 hover:underline">
      Back to the paper
    </a>
  );

  let content: React.ReactNode;
  if (error) {
    content = <Alert tone="error">{toErrorMessage(error)}</Alert>;
  } else if (payment === undefined) {
    content = <Skeleton className="h-24 w-full" />;
  } else if (payment === null || payment.status === 'CANCELLED') {
    content = <Alert tone="info">No publication fee is due for this paper.</Alert>;
  } else if (payment.status === 'PAID') {
    content = (
      <Alert tone="success" title="Publication fee paid">
        We received {formatInr(payment.amountInr)}. Thank you.
      </Alert>
    );
  } else if (payment.status === 'WAIVED') {
    content = <Alert tone="success">The fee was waived. You do not need to pay.</Alert>;
  } else if (confirming) {
    content = (
      <Alert tone="info" title="Confirming your payment">
        Please wait: we are checking your payment with Razorpay. Do not pay again. You can also
        close this page, and the payment will still be recorded.
      </Alert>
    );
  } else if (!payment.canPay) {
    content = (
      <Alert tone="warning">
        The fee cannot be paid online right now. Please contact the editorial office.
      </Alert>
    );
  } else {
    content = (
      <Card>
        <div className="space-y-4 p-5 text-sm">
          <p className="text-2xl font-semibold text-slate-900">{formatInr(payment.amountInr)}</p>
          <p className="text-slate-600">
            Razorpay’s secure window opens on this page. Pay by UPI, card or net banking. We never
            see your card or bank details.
          </p>
          {payment.testMode ? (
            <strong className="block">Test mode: no real money is taken.</strong>
          ) : null}
          {pay.error ? <Alert tone="error">{toErrorMessage(pay.error)}</Alert> : null}
          <Button loading={pay.isPending} onClick={() => pay.mutate()}>
            Pay {formatInr(payment.amountInr)}
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <PageHeader title="Publication fee" />
      <div aria-live="polite">{content}</div>
      <p>{back}</p>
    </div>
  );
};
