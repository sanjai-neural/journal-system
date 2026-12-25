import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AdminPaymentDTO, AuthorPaymentDTO } from '@journal/shared-types';
import { ToastProvider } from '../src/components/ui/Toast.js';
import { PublicationFeeSection } from '../src/components/papers/PublicationFeeSection.js';
import { PublicationFeeAlert } from '../src/components/admin/PublicationFeeAlert.js';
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
};

describe('publication fee screens', () => {
  const assign = vi.fn();
  beforeEach(() => {
    assign.mockReset();
    vi.stubGlobal('location', { ...window.location, assign });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sends the author to the payment page', async () => {
    vi.spyOn(papersApi, 'getPayment').mockResolvedValue(due);
    vi.spyOn(papersApi, 'startPayment').mockResolvedValue({ url: 'https://rzp.io/i/x' });
    show(<PublicationFeeSection paperId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pay ₹1,50,000' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://rzp.io/i/x'));
  });

  it('offers no button when paying is not possible, and shows nothing without a fee', async () => {
    const get = vi.spyOn(papersApi, 'getPayment').mockResolvedValue({ ...due, canPay: false });
    show(<PublicationFeeSection paperId="p1" />);
    expect(await screen.findByText(/contact the editorial office/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
    cleanup();
    get.mockResolvedValue(null);
    show(<PublicationFeeSection paperId="p1" />);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Publication fee/)).toBeNull();
  });

  it('lets an editor waive only with a reason', async () => {
    const payment: AdminPaymentDTO = { ...due, razorpayPaymentId: null, waiverReason: null };
    const waive = vi.spyOn(adminApi, 'waivePayment').mockResolvedValue(payment);
    show(<PublicationFeeAlert paperId="p1" payment={payment} />);
    fireEvent.click(screen.getByRole('button', { name: 'Waive fee' }));
    const confirm = screen.getAllByRole('button', { name: 'Waive fee' }).at(-1)!;
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Invited paper' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(waive).toHaveBeenCalledWith('p1', 'Invited paper'));
  });
});
