import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  PaymentKeysDTO,
  PaymentMode,
  PaymentSettingsDTO,
  UpdatePaymentSettingsPayload,
} from '@journal/shared-types';
import { adminApi } from '../../services/admin.api.js';
import { useApiMutation } from '../../hooks/useApiMutation.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Modal,
  TableSkeleton,
  TextInput,
} from '../ui/index.js';
import { formatDate, formatDateTime } from '../../utils/format.js';
import { toErrorMessage, toFieldErrors } from '../../utils/errors.js';

const KEY = ['admin', 'payment-settings'];
const NAME = { TEST: 'Test', LIVE: 'Live' } as const;

/** Turning payment on or off, Test or Live mode, and the Razorpay keys. A saved key secret is never shown again. */
export const PaymentSettingsPanel: React.FC = () => {
  const { data, isError } = useQuery({
    queryKey: KEY,
    queryFn: () => adminApi.paymentSettings(),
  });
  if (isError) return <Alert tone="error">The payment settings could not be loaded.</Alert>;
  if (!data) return <TableSkeleton rows={4} cols={2} />;
  return (
    <div className="space-y-6">
      {data.encryptionReady ? null : (
        <Alert tone="warning" title="One server setting is missing">
          Add <code>PAYMENT_ENCRYPTION_SECRET</code> to the server’s environment variables: at least
          32 random characters, used for nothing else. It protects your Razorpay keys, which can be
          saved here afterwards.
        </Alert>
      )}
      <Controls settings={data} />
      <KeysCard mode="TEST" settings={data} />
      <KeysCard mode="LIVE" settings={data} />
    </div>
  );
};

const Controls: React.FC<{ settings: PaymentSettingsDTO }> = ({ settings }) => {
  const [goingLive, setGoingLive] = useState(false);
  const [typed, setTyped] = useState('');
  const closeLive = () => {
    setGoingLive(false);
    setTyped('');
  };
  const update = useApiMutation(
    (change: Omit<UpdatePaymentSettingsPayload, 'expectedVersion'>) =>
      adminApi.updatePaymentSettings({ expectedVersion: settings.version, ...change }),
    { invalidate: [['admin']], success: 'Payment settings saved.', onSuccess: closeLive },
  );
  const live = settings.mode === 'LIVE';
  const usable = (mode: PaymentMode) => settings.keys[mode]?.readable === true;
  const readyForLive = usable('LIVE') && settings.keys.LIVE?.webhookReady === true;
  const automatic = settings.publicationMode === 'AUTOMATIC';

  return (
    <Card as="section">
      <CardHeader title="Online payment" />
      <div className="space-y-5 p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="max-w-xl">
            <p className="flex items-center gap-2 font-semibold text-slate-900">
              Payment is {settings.enabled ? 'on' : 'off'}
              <Badge tone={settings.enabled ? 'emerald' : 'slate'}>
                {settings.enabled ? 'On' : 'Off'}
              </Badge>
            </p>
            <p className="text-slate-600">
              {settings.enabled
                ? 'Authors can pay a fee that is due.'
                : 'Authors cannot pay now. Fees that are due stay due; to publish for free, empty the fee in the journal’s details.'}
            </p>
          </div>
          <Button
            variant={settings.enabled ? 'secondary' : 'primary'}
            disabled={!settings.enabled && !usable(settings.mode)}
            loading={update.isPending && !goingLive}
            onClick={() => update.mutate({ enabled: !settings.enabled })}
          >
            {settings.enabled ? 'Turn payment off' : 'Turn payment on'}
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
          <div className="max-w-xl">
            <p className="flex items-center gap-2 font-semibold text-slate-900">
              {NAME[settings.mode]} mode
              <Badge tone={live ? 'emerald' : 'amber'}>
                {live ? 'Real money' : 'No real money'}
              </Badge>
            </p>
            <p className="text-slate-600">
              {live
                ? 'Authors pay real money into your Razorpay account.'
                : 'Payments are pretend. Use this to try everything before going live.'}
            </p>
          </div>
          <Button
            variant="secondary"
            disabled={!live && !readyForLive}
            loading={update.isPending && live}
            onClick={() => (live ? update.mutate({ mode: 'TEST' }) : setGoingLive(true))}
          >
            Switch to {live ? 'Test' : 'Live'} mode
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
          <div className="max-w-xl">
            <p className="font-semibold text-slate-900">
              Publication after payment is {automatic ? 'automatic' : 'manual'}
            </p>
            <p className="text-slate-600">
              {automatic
                ? 'A paper you approved beforehand, with its final PDF, is published as Online First as soon as its fee is paid. Any other paid paper waits for you.'
                : 'Every paid paper waits until you publish it.'}
            </p>
          </div>
          <Button
            variant="secondary"
            loading={update.isPending && !goingLive}
            onClick={() => update.mutate({ publicationMode: automatic ? 'MANUAL' : 'AUTOMATIC' })}
          >
            Switch to {automatic ? 'manual' : 'automatic'}
          </Button>
        </div>
        {!live && !readyForLive ? (
          <p className="text-slate-600">Live mode needs your Live keys and Live webhook secret.</p>
        ) : null}
        {!usable(settings.mode) ? (
          <p className="text-slate-600">
            Save your {NAME[settings.mode]} keys below before turning payment on.
          </p>
        ) : null}
      </div>
      <Modal
        open={goingLive}
        onClose={closeLive}
        size="sm"
        title="Switch to Live mode"
        description="Authors will pay real money. Fees paid in Test mode become unpaid again, unless the paper is already in production."
        footer={
          <>
            <Button variant="secondary" onClick={closeLive}>
              Cancel
            </Button>
            <Button
              disabled={typed !== 'LIVE'}
              loading={update.isPending}
              onClick={() => update.mutate({ mode: 'LIVE', confirmation: typed })}
            >
              Switch to Live
            </Button>
          </>
        }
      >
        <TextInput
          label="Type LIVE to confirm"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
        />
      </Modal>
    </Card>
  );
};

const KeysCard: React.FC<{ mode: PaymentMode; settings: PaymentSettingsDTO }> = ({
  mode,
  settings,
}) => {
  const saved = settings.keys[mode];
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [keyId, setKeyId] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const close = () => {
    setEditing(false);
    setKeyId('');
    setKeySecret('');
    save.reset();
  };
  const save = useApiMutation(() => adminApi.savePaymentKeys(mode, { keyId, keySecret }), {
    invalidate: [KEY],
    success: `${NAME[mode]} keys saved. Razorpay accepted them.`,
    silentError: true,
    onSuccess: () => close(),
  });
  const remove = useApiMutation(() => adminApi.removePaymentKeys(mode), {
    invalidate: [KEY],
    success: `${NAME[mode]} keys removed.`,
    onSuccess: () => setRemoving(false),
  });
  const errors = toFieldErrors(save.error);
  const showForm = editing || !saved;

  return (
    <Card as="section">
      <CardHeader
        title={`${NAME[mode]} keys`}
        subtitle={
          mode === 'TEST'
            ? 'From Razorpay in Test Mode. They move no real money.'
            : 'From Razorpay in Live Mode. They take real money.'
        }
      />
      <div className="space-y-4 p-5 text-sm">
        {saved && !saved.readable ? (
          <Alert tone="warning" title="Enter these keys again">
            The server can no longer read them, because its encryption secret is missing or changed.
          </Alert>
        ) : null}
        {saved && !editing ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-slate-600">
              <span className="font-mono text-slate-900">{saved.keyId}</span>
              <span className="block">
                Saved on {formatDate(saved.savedAt)}. The secret is stored encrypted and is never
                shown again.
              </span>
            </p>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Replace ${NAME[mode]} keys`}
                onClick={() => setEditing(true)}
              >
                Replace
              </Button>
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Remove ${NAME[mode]} keys`}
                onClick={() => setRemoving(true)}
              >
                Remove
              </Button>
            </div>
          </div>
        ) : null}
        {saved?.readable && !editing ? <Webhook mode={mode} saved={saved} /> : null}
        {showForm ? (
          <form
            className="space-y-4"
            aria-label={`${NAME[mode]} keys`}
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            {save.error && !errors.keyId && !errors.keySecret ? (
              <Alert tone="error">{toErrorMessage(save.error)}</Alert>
            ) : null}
            <div className="grid gap-4 md:grid-cols-2">
              <TextInput
                label={`${NAME[mode]} key ID`}
                value={keyId}
                onChange={(e) => setKeyId(e.target.value.trim())}
                placeholder={`rzp_${mode.toLowerCase()}_…`}
                error={errors.keyId}
                autoComplete="off"
                spellCheck={false}
                disabled={!settings.encryptionReady}
                required
              />
              <TextInput
                label={`${NAME[mode]} key secret`}
                type="password"
                value={keySecret}
                onChange={(e) => setKeySecret(e.target.value.trim())}
                error={errors.keySecret}
                autoComplete="new-password"
                disabled={!settings.encryptionReady}
                required
              />
            </div>
            <div className="flex gap-2">
              <Button
                type="submit"
                size="sm"
                loading={save.isPending}
                disabled={!settings.encryptionReady || !keyId || !keySecret}
              >
                Check and save {NAME[mode]} keys
              </Button>
              {saved ? (
                <Button size="sm" variant="secondary" onClick={close}>
                  Cancel
                </Button>
              ) : null}
            </div>
          </form>
        ) : null}
      </div>
      <ConfirmDialog
        open={removing}
        title={`Remove the ${NAME[mode]} keys?`}
        message="They are deleted from this system only. To make them useless everywhere, deactivate them in Razorpay."
        confirmLabel="Remove keys"
        tone="danger"
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setRemoving(false)}
      />
    </Card>
  );
};

/** Razorpay's own messages about payments: how a payment is noticed when the author closes the browser too early. */
const Webhook: React.FC<{ mode: PaymentMode; saved: PaymentKeysDTO }> = ({ mode, saved }) => {
  const [secret, setSecret] = useState('');
  const save = useApiMutation(() => adminApi.savePaymentWebhookSecret(mode, secret), {
    invalidate: [KEY],
    success: `${NAME[mode]} webhook secret saved.`,
    onSuccess: () => setSecret(''),
  });
  return (
    <form
      className="space-y-3 border-t border-slate-100 pt-4"
      aria-label={`${NAME[mode]} webhook`}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <p className="flex items-center gap-2 font-semibold text-slate-900">
        Webhook
        <Badge tone={saved.webhookReady ? 'emerald' : 'amber'}>
          {saved.webhookReady ? 'Secret saved' : 'Not set up'}
        </Badge>
      </p>
      <p className="text-slate-600">
        In Razorpay ({NAME[mode]} Mode) add a webhook with this address, the events{' '}
        <code>payment.captured</code> and <code>order.paid</code>, and a secret you make up. Then
        enter the same secret here.
      </p>
      <p className="break-all font-mono text-xs text-slate-900">
        {`${window.location.origin}/api/v1/webhooks/razorpay/${mode.toLowerCase()}`}
      </p>
      <p className="text-slate-600">
        {saved.lastWebhookAt
          ? `Last message from Razorpay: ${formatDateTime(saved.lastWebhookAt)}.`
          : 'No message from Razorpay yet.'}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <TextInput
          label={`${NAME[mode]} webhook secret`}
          type="password"
          value={secret}
          onChange={(e) => setSecret(e.target.value.trim())}
          autoComplete="new-password"
          help="At least 16 characters, not the key secret."
          required
        />
        <Button type="submit" size="sm" loading={save.isPending} disabled={secret.length < 16}>
          Save {NAME[mode]} webhook secret
        </Button>
      </div>
    </form>
  );
};
