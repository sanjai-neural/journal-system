import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PublicationPlanDTO } from '@journal/shared-types';
import { adminApi } from '../../services/admin.api.js';
import { useApiMutation } from '../../hooks/useApiMutation.js';
import { Alert, Button, FileField, Modal, TextInput } from '../ui/index.js';
import { formatDate } from '../../utils/format.js';
import { DOI_REGEX } from './PublicationModals.js';

/** Before payment, in Automatic mode: the editor approves exactly what the payment will publish. */
export const AutomaticPublicationAlert: React.FC<{
  paperId: string;
  plan: PublicationPlanDTO | null;
}> = ({ paperId, plan }) => {
  const { data: settings } = useQuery({
    queryKey: ['admin', 'payment-settings'],
    queryFn: () => adminApi.paymentSettings(),
  });
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [doi, setDoi] = useState('');
  const [articleNumber, setArticleNumber] = useState('');
  const show = () => {
    setFile(null);
    setDoi(plan?.doi ?? '');
    setArticleNumber(plan?.articleNumber ?? '');
    setOpen(true);
  };
  const approve = useApiMutation(
    () => adminApi.approveAutomaticPublication(paperId, { file: file!, doi, articleNumber }),
    {
      invalidate: [['admin']],
      success: 'Approved. The paper is published when its fee is paid.',
      onSuccess: () => setOpen(false),
    },
  );
  const revoke = useApiMutation(() => adminApi.revokeAutomaticPublication(paperId), {
    invalidate: [['admin']],
    success: 'Approval taken back.',
  });
  if (settings?.publicationMode !== 'AUTOMATIC') return null;

  const fileError = file && !/\.pdf$/i.test(file.name) ? 'The file must be a PDF.' : null;
  const doiError = doi && !DOI_REGEX.test(doi) ? 'A DOI looks like 10.1000/journal.2026.1001' : '';
  return (
    <>
      {plan ? (
        <Alert tone="success" title="Approved for automatic publication">
          Approved on {formatDate(plan.approvedAt)}
          {plan.doi ? `, DOI ${plan.doi}` : ''}. The paper is published as Online First as soon as
          its fee is paid.
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="secondary" onClick={show}>
              Replace the PDF
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={revoke.isPending}
              onClick={() => revoke.mutate()}
            >
              Take back approval
            </Button>
          </div>
        </Alert>
      ) : (
        <Alert tone="info" title="Not approved for automatic publication">
          Approve the final PDF now and the paper is published as soon as its fee is paid. Otherwise
          it waits for you after payment.
          <div className="mt-2">
            <Button size="sm" onClick={show}>
              Approve for publication
            </Button>
          </div>
        </Alert>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Approve for publication after payment"
        description="This exact PDF becomes public, without another question, as soon as the fee is paid. It should show the authors’ names."
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!file || Boolean(fileError || doiError)}
              loading={approve.isPending}
              onClick={() => approve.mutate()}
            >
              Approve for publication
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FileField
            label="Camera-ready PDF"
            help="PDF only, up to 25 MB"
            accept="application/pdf,.pdf"
            file={file}
            onChange={setFile}
            error={fileError}
            required
          />
          <TextInput
            label="DOI (optional)"
            value={doi}
            onChange={(e) => setDoi(e.target.value.trim())}
            error={doiError}
          />
          <TextInput
            label="Article number (optional)"
            value={articleNumber}
            onChange={(e) => setArticleNumber(e.target.value)}
            maxLength={50}
          />
        </div>
      </Modal>
    </>
  );
};
