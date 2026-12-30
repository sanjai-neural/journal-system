import React, { useState } from 'react';
import type { AdminPaymentDTO } from '@journal/shared-types';
import { adminApi } from '../../services/admin.api.js';
import { useApiMutation } from '../../hooks/useApiMutation.js';
import { Alert, Button, Modal, TextArea } from '../ui/index.js';
import { formatDate, formatInr } from '../../utils/format.js';

/** The publication fee on the editors' paper page, with the waiver. */
export const PublicationFeeAlert: React.FC<{ paperId: string; payment: AdminPaymentDTO }> = ({
  paperId,
  payment,
}) => {
  const [waiving, setWaiving] = useState(false);
  const [reason, setReason] = useState('');
  const waive = useApiMutation(() => adminApi.waivePayment(paperId, reason.trim()), {
    invalidate: [['admin']],
    success: 'Publication fee waived.',
    onSuccess: () => setWaiving(false),
  });
  const amount = formatInr(payment.amountInr);

  if (payment.refundsDue.length > 0) {
    return (
      <Alert tone="warning" title={`A refund may be due: ${amount}`}>
        The author paid while no fee was due: the paper had left acceptance, the fee was waived, or
        it was paid twice. If the author should get it back, refund Razorpay payment{' '}
        {payment.refundsDue.join(' and ')} in the Razorpay dashboard.
      </Alert>
    );
  }
  if (payment.status === 'CANCELLED') {
    return (
      <Alert tone="info" title={`Publication fee cancelled: ${amount}`}>
        The paper left acceptance before the fee was paid. If it is accepted again, the same fee is
        due.
      </Alert>
    );
  }
  if (payment.status === 'PAID') {
    return (
      <Alert
        tone={payment.isTest ? 'warning' : 'success'}
        title={`Publication fee paid: ${amount}`}
      >
        {payment.isTest ? 'This was a test payment: no real money moved. ' : ''}
        Paid on {formatDate(payment.paidAt)}
        {payment.razorpayPaymentId ? `, Razorpay payment ${payment.razorpayPaymentId}` : ''}.
      </Alert>
    );
  }
  if (payment.status === 'WAIVED') {
    return (
      <Alert tone="info" title={`Publication fee waived: ${amount}`}>
        Waived on {formatDate(payment.waivedAt)}. Reason: {payment.waiverReason}
      </Alert>
    );
  }
  return (
    <>
      <Alert tone="warning" title={`Publication fee not paid yet: ${amount}`}>
        This paper cannot move to production until the author pays or you waive the fee.
        <div className="mt-2">
          <Button size="sm" variant="secondary" onClick={() => setWaiving(true)}>
            Waive fee
          </Button>
        </div>
      </Alert>
      <Modal
        open={waiving}
        onClose={() => setWaiving(false)}
        size="sm"
        title={`Waive the fee of ${amount}`}
        description="The author is told the fee is waived, but does not see your reason. This cannot be undone."
        footer={
          <>
            <Button variant="secondary" onClick={() => setWaiving(false)}>
              Cancel
            </Button>
            <Button
              disabled={reason.trim().length < 10}
              loading={waive.isPending}
              onClick={() => waive.mutate()}
            >
              Waive fee
            </Button>
          </>
        }
      >
        <TextArea
          label="Reason (only editors see it)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          maxLength={2000}
          required
          help="At least 10 characters."
        />
      </Modal>
    </>
  );
};
