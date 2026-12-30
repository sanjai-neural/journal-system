import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  AdminPaymentDTO,
  AuthorPaymentDTO,
  PaymentKeysDTO,
  PaymentSettingsDTO,
} from '@journal/shared-types';
import { ToastProvider } from '../src/components/ui/Toast.js';
import { PublicationFeeSection } from '../src/components/papers/PublicationFeeSection.js';
import { AutomaticPublicationAlert } from '../src/components/admin/AutomaticPublicationAlert.js';
import { PublicationFeePage } from '../src/pages/papers/PublicationFeePage.js';
import { PublicationFeeAlert } from '../src/components/admin/PublicationFeeAlert.js';
import { PaymentSettingsPanel } from '../src/components/admin/PaymentSettingsPanel.js';
import { papersApi } from '../src/services/papers.api.js';
import { adminApi } from '../src/services/admin.api.js';

const show = (element: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>{element}</ToastProvider>
    </QueryClientProvider>,
  );
const due: AuthorPaymentDTO = {
  status: 'REQUESTED',
  amountInr: 150000,
  isTest: false,
  requestedAt: '2026-12-25T06:00:00.000Z',
  paidAt: null,
  waivedAt: null,
  canPay: true,
  testMode: false,
};

const keys = (keyId: string): PaymentKeysDTO => ({
  keyId,
  readable: true,
  savedAt: '2026-12-26T06:00:00.000Z',
  webhookReady: true,
  lastWebhookAt: null,
});
const settings: PaymentSettingsDTO = {
  encryptionReady: true,
  enabled: true,
  mode: 'TEST',
  publicationMode: 'MANUAL',
  version: 4,
  keys: { TEST: keys('rzp_test_a'), LIVE: keys('rzp_live_a') },
};

describe('publication fee screens', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens the payment page with a full page load', async () => {
    vi.spyOn(papersApi, 'getPayment').mockResolvedValue(due);
    show(<PublicationFeeSection paperId="p1" />);
    expect(await screen.findByRole('link', { name: 'Pay ₹1,50,000' })).toHaveAttribute(
      'href',
      '/author/papers/p1/pay',
    );
  });

  it('says "paid" only after the server has confirmed it', async () => {
    const get = vi.spyOn(papersApi, 'getPayment').mockResolvedValue(due);
    vi.spyOn(papersApi, 'checkout').mockResolvedValue({
      keyId: 'rzp_test_a',
      orderId: 'order_1',
      amountInr: 150000,
      journalName: 'Journal',
      description: 'Publication fee',
      payer: { name: 'A', email: 'a@example.test' },
      testMode: true,
    });
    const verify = vi.spyOn(papersApi, 'verifyPayment').mockResolvedValue(due);
    let options: Record<string, unknown> = {};
    const open = vi.fn();
    window.Razorpay = vi.fn().mockImplementation(function (this: unknown, given: typeof options) {
      options = given;
      return { open };
    }) as unknown as typeof window.Razorpay;
    show(
      <MemoryRouter initialEntries={['/author/papers/p1/pay']}>
        <Routes>
          <Route path="/author/papers/:paperId/pay" element={<PublicationFeePage />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Pay ₹1,50,000' }));
    await waitFor(() => expect(open).toHaveBeenCalled());
    expect(options).toMatchObject({ key: 'rzp_test_a', order_id: 'order_1', amount: 15000000 });
    act(() =>
      (options.handler as (r: object) => void)({
        razorpay_order_id: 'order_1',
        razorpay_payment_id: 'pay_1',
        razorpay_signature: 'sig',
      }),
    );
    expect(await screen.findByText('Confirming your payment')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
    get.mockResolvedValue({ ...due, status: 'PAID', canPay: false });
    expect(
      await screen.findByText('Publication fee paid', {}, { timeout: 7000 }),
    ).toBeInTheDocument();
    expect(verify).toHaveBeenCalledWith('p1', {
      razorpayOrderId: 'order_1',
      razorpayPaymentId: 'pay_1',
      razorpaySignature: 'sig',
    });
    delete window.Razorpay;
  }, 10_000);

  it('offers no button when paying is not possible, and shows nothing without a fee', async () => {
    const get = vi.spyOn(papersApi, 'getPayment').mockResolvedValue({ ...due, canPay: false });
    show(<PublicationFeeSection paperId="p1" />);
    expect(await screen.findByText(/contact the editorial office/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Pay/ })).toBeNull();
    cleanup();
    get.mockResolvedValue(null);
    show(<PublicationFeeSection paperId="p1" />);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Publication fee/)).toBeNull();
  });

  it('lets an editor waive only with a reason', async () => {
    const payment: AdminPaymentDTO = {
      ...due,
      razorpayPaymentId: null,
      waiverReason: null,
      refundsDue: [],
    };
    const waive = vi.spyOn(adminApi, 'waivePayment').mockResolvedValue(payment);
    show(<PublicationFeeAlert paperId="p1" payment={payment} />);
    fireEvent.click(screen.getByRole('button', { name: 'Waive fee' }));
    const confirm = screen.getAllByRole('button', { name: 'Waive fee' }).at(-1)!;
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Invited paper' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(waive).toHaveBeenCalledWith('p1', 'Invited paper'));
  });

  it('needs the word LIVE before switching to real money', async () => {
    vi.spyOn(adminApi, 'paymentSettings').mockResolvedValue(settings);
    const update = vi.spyOn(adminApi, 'updatePaymentSettings').mockResolvedValue(settings);
    show(<PaymentSettingsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to Live mode' }));
    const confirm = screen.getByRole('button', { name: 'Switch to Live' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Type LIVE to confirm'), { target: { value: 'LIVE' } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        expectedVersion: 4,
        mode: 'LIVE',
        confirmation: 'LIVE',
      }),
    );
  });

  it('cannot take keys or payments until the server can protect the keys', async () => {
    vi.spyOn(adminApi, 'paymentSettings').mockResolvedValue({
      encryptionReady: false,
      enabled: false,
      mode: 'TEST',
      publicationMode: 'MANUAL',
      version: 1,
      keys: { TEST: null, LIVE: null },
    });
    show(<PaymentSettingsPanel />);
    expect(await screen.findByText('One server setting is missing')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Test key secret/)).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Turn payment on' })).toBeDisabled();
  });

  it('does not offer Live mode before the Live webhook secret is saved', async () => {
    vi.spyOn(adminApi, 'paymentSettings').mockResolvedValue({
      ...settings,
      keys: { ...settings.keys, LIVE: { ...keys('rzp_live_a'), webhookReady: false } },
    });
    show(<PaymentSettingsPanel />);
    expect(await screen.findByRole('button', { name: 'Switch to Live mode' })).toBeDisabled();
    expect(screen.getByText(/\/api\/v1\/webhooks\/razorpay\/live$/)).toBeInTheDocument();
  });

  it('keeps the DOI when the approved PDF is replaced', async () => {
    vi.spyOn(adminApi, 'paymentSettings').mockResolvedValue({
      ...settings,
      publicationMode: 'AUTOMATIC',
    });
    const plan = {
      doi: '10.1234/a.1',
      articleNumber: 'A7',
      approvedAt: '2026-12-26T06:00:00.000Z',
    };
    const approve = vi.spyOn(adminApi, 'approveAutomaticPublication').mockResolvedValue(plan);
    show(<AutomaticPublicationAlert paperId="p1" plan={plan} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Replace the PDF' }));
    const file = new File(['%PDF'], 'final-2.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/^Camera-ready PDF/), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve for publication' }));
    await waitFor(() =>
      expect(approve).toHaveBeenCalledWith('p1', { file, doi: '10.1234/a.1', articleNumber: 'A7' }),
    );
  });

  it('asks for approval before payment in Automatic mode only', async () => {
    const get = vi.spyOn(adminApi, 'paymentSettings').mockResolvedValue(settings);
    show(<AutomaticPublicationAlert paperId="p1" plan={null} />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByText(/automatic publication/)).toBeNull();
    cleanup();

    get.mockResolvedValue({ ...settings, publicationMode: 'AUTOMATIC' });
    const approve = vi.spyOn(adminApi, 'approveAutomaticPublication').mockResolvedValue({
      doi: null,
      articleNumber: null,
      approvedAt: settings.keys.TEST!.savedAt,
    });
    show(<AutomaticPublicationAlert paperId="p1" plan={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve for publication' }));
    const confirm = screen.getAllByRole('button', { name: 'Approve for publication' }).at(-1)!;
    expect(confirm).toBeDisabled();
    const file = new File(['%PDF'], 'final.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/^Camera-ready PDF/), { target: { files: [file] } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(approve).toHaveBeenCalledWith('p1', { file, doi: '', articleNumber: '' }),
    );
  });
});
