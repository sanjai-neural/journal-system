import crypto from 'node:crypto';
import fs from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole, type PaymentMode } from '@prisma/client';
import type { PaymentSettingsDTO } from '@journal/shared-types';
import { env } from '../src/config/env.js';
import { runReleaseSweep } from '../src/jobs/release-scheduler.js';
import { FileStorageService } from '../src/modules/papers/file-storage.service.js';
import { sealKeySecret, sealWebhookSecret } from '../src/modules/payments/payment-config.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, outbox, submitPaperViaApi, type TestUser } from './helpers/factory.js';
import { acceptedPaper, DECISION_LETTER, type FlowActors } from './helpers/flow.js';
import { stepUpAdmin } from './helpers/two-factor.js';

/** Publication fees (AGENTS.md Rule 14, §3.7), against a pretend Razorpay: no key, network call or money is real. */
interface FakePayment {
  id: string;
  order_id: string;
  status: string;
  amount: number;
  currency: string;
}
interface FakeOrder {
  id: string;
  amount: number;
  payments: FakePayment[];
}
const orders = new Map<string, FakeOrder>();
let paymentCount = 0;
let razorpayDown = false;
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

const fakeRazorpay = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
  if (razorpayDown) throw new TypeError('fetch failed');
  if (String(url).includes('/v1/payments?')) {
    const sent = String((init!.headers as Record<string, string>).Authorization).slice(6);
    return Buffer.from(sent, 'base64').toString().endsWith(':wrong-secret')
      ? reply(401, { error: { description: 'Authentication failed' } })
      : reply(200, { items: [] });
  }
  const [id] = String(url).split('/v1/orders')[1].split('/').filter(Boolean);
  if (!id) {
    const { amount } = JSON.parse(String(init!.body)) as { amount: number };
    const created = { id: `order_${orders.size + 1}`, amount, payments: [] };
    orders.set(created.id, created);
    return reply(200, created);
  }
  const order = orders.get(id);
  return order
    ? reply(200, { items: order.payments })
    : reply(400, { error: { description: 'The id provided does not exist' } });
});
const createCalls = () =>
  fakeRazorpay.mock.calls.filter(([url]) => String(url).endsWith('/v1/orders'));
const payAtRazorpay = (order: FakeOrder, given: Partial<FakePayment> = {}) => {
  paymentCount += 1;
  const payment = {
    id: `pay_${paymentCount}`,
    order_id: order.id,
    status: 'captured',
    amount: order.amount,
    currency: 'INR',
    ...given,
  };
  order.payments.push(payment);
  return payment;
};
const KEY_SECRET = 'pretend-secret';
const WEBHOOK_SECRET = 'pretend-webhook-secret';
const hmac = (secret: string, text: string) =>
  crypto.createHmac('sha256', secret).update(text).digest('hex');
const ENCRYPTION_SECRET = 'payment-test-encryption-secret-0123456789';
const useKeys = (mode: PaymentMode, keyId: string) =>
  prisma.paymentCredential.create({
    data: {
      mode,
      keyId,
      keySecretCiphertext: sealKeySecret(mode, KEY_SECRET),
      webhookSecretCiphertext: sealWebhookSecret(mode, WEBHOOK_SECRET),
    },
  });
const lastOrder = () => [...orders.values()].at(-1)!;

describe('publication fees', () => {
  let ctx: FlowActors;
  let journalId: string;

  const setFee = async (publicationFeeInr: number | null) => {
    const { version } = await prisma.journal.findUniqueOrThrow({ where: { id: journalId } });
    return api()
      .patch(`/api/v1/admin/journals/${journalId}`)
      .set('Authorization', ctx.admin.auth)
      .send({ expectedVersion: version, publicationFeeInr });
  };
  const start = (paperId: string, user: TestUser = ctx.author) =>
    api().post(`/api/v1/papers/${paperId}/payment`).set('Authorization', user.auth);
  const status = (paperId: string, user: TestUser = ctx.author) =>
    api().get(`/api/v1/papers/${paperId}/payment`).set('Authorization', user.auth);
  const verify = (
    paperId: string,
    payment: { id: string; order_id: string },
    signature = hmac(KEY_SECRET, `${payment.order_id}|${payment.id}`),
    user: TestUser = ctx.author,
  ) =>
    api().post(`/api/v1/papers/${paperId}/payment/verify`).set('Authorization', user.auth).send({
      razorpayOrderId: payment.order_id,
      razorpayPaymentId: payment.id,
      razorpaySignature: signature,
    });
  const webhook = (
    orderId: string,
    eventId: string,
    { mode = 'test', secret = WEBHOOK_SECRET, event = 'payment.captured' } = {},
  ) => {
    // spaces: the signature covers the bytes sent, not the JSON they mean
    const body = JSON.stringify(
      {
        event,
        payload: { payment: { entity: { order_id: orderId, email: 'payer@example.test' } } },
      },
      null,
      2,
    );
    return api()
      .post(`/api/v1/webhooks/razorpay/${mode}`)
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', hmac(secret, body))
      .set('X-Razorpay-Event-Id', eventId)
      .send(body);
  };
  const paperStatus = async (id: string) =>
    (await prisma.paper.findUniqueOrThrow({ where: { id } })).status;
  const waive = (paperId: string, reason = 'Invited paper, no fee applies') =>
    api()
      .post(`/api/v1/admin/papers/${paperId}/payment/waive`)
      .set('Authorization', ctx.admin.auth)
      .send({ reason });
  const toProduction = (paperId: string) =>
    api().post('/api/v1/admin/publications').set('Authorization', ctx.admin.auth).send({ paperId });
  const audits = (action: string, paperId: string) =>
    prisma.auditLog.count({
      where: { action, details: { path: ['paperId'], equals: paperId } },
    });

  beforeAll(async () => {
    await resetDatabase();
    vi.stubGlobal('fetch', fakeRazorpay);
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({ role: UserRole.AUTHOR }),
      e1: await createUser({ role: UserRole.EVALUATOR }),
      e2: await createUser({ role: UserRole.EVALUATOR }),
    };
    await stepUpAdmin(ctx.admin);
    journalId = (await prisma.journal.findFirstOrThrow()).id;
  });
  beforeEach(async () => {
    env.PAYMENT_ENCRYPTION_SECRET = ENCRYPTION_SECRET;
    razorpayDown = false;
    await prisma.paymentCredential.deleteMany();
    await prisma.paymentSettings.deleteMany();
    await useKeys('TEST', 'rzp_test_pretend');
    await prisma.paymentSettings.create({ data: { enabled: true } });
    await prisma.journal.update({ where: { id: journalId }, data: { publicationFeeInr: 1500 } });
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    delete env.PAYMENT_ENCRYPTION_SECRET;
    await prisma.$disconnect();
  });

  it('charges nothing while the journal has no fee, and never charges a paper accepted before one was set', async () => {
    expect((await setFee(null)).status).toBe(200);
    const paper = await acceptedPaper(ctx);
    expect((await setFee(2000)).body.data.publicationFeeInr).toBe(2000);
    expect((await status(paper.id)).body.data).toBeNull();
    expect((await start(paper.id)).status).toBe(404);
    expect((await toProduction(paper.id)).status).toBe(201);
  });

  it('refuses a fee nobody could pay: no keys, zero, or a fraction', async () => {
    expect((await setFee(0)).status).toBe(400);
    expect((await setFee(99.5)).status).toBe(400);
    await prisma.paymentCredential.deleteMany();
    const refused = await setFee(3000);
    expect(refused.status).toBe(422);
    expect(refused.body.error.details[0].field).toBe('publicationFeeInr');
    expect((await setFee(1500)).status).toBe(200); // saving other details keeps working
  });

  it('requests the fee on acceptance and holds the paper until Razorpay itself confirms the payment', async () => {
    outbox.clear();
    const paper = await acceptedPaper(ctx);
    expect((await status(paper.id)).body.data).toMatchObject({
      status: 'REQUESTED',
      amountInr: 1500,
      canPay: true,
    });
    const letter = outbox.all().find((m) => m.subject.startsWith('Editorial decision'))!;
    expect(letter.text).toContain('₹1,500');

    // the fee is fixed at acceptance
    await setFee(9000);
    expect((await status(paper.id)).body.data.amountInr).toBe(1500);

    const held = await toProduction(paper.id);
    expect(held.status).toBe(409);
    expect(held.body.error.code).toBe('PAYMENT_REQUIRED');
    // the database refuses it too, whatever the code does
    await expect(
      prisma.paper.update({ where: { id: paper.id }, data: { status: 'IN_PRODUCTION' } }),
    ).rejects.toThrow(/neither paid nor waived/);

    const before = createCalls().length;
    const opened = await Promise.all([start(paper.id), start(paper.id), start(paper.id)]);
    expect(new Set(opened.map((r) => r.body.data.orderId))).toEqual(new Set([lastOrder().id]));
    expect(createCalls().length - before).toBe(1); // a double click cannot make two orders
    expect(opened[0].body.data).toMatchObject({ keyId: 'rzp_test_pretend', amountInr: 1500 });
    expect(JSON.stringify(opened[0].body)).not.toContain(KEY_SECRET);
    const sent = JSON.parse(String(createCalls().at(-1)![1]!.body));
    expect(sent).toMatchObject({ amount: 150_000, currency: 'INR' });
    expect(sent.receipt.length).toBeLessThanOrEqual(40);
    expect(JSON.stringify(sent)).not.toContain(paper.title);

    // a perfectly signed message about a payment Razorpay does not have changes nothing
    const claimed = await verify(paper.id, { id: 'pay_claimed', order_id: lastOrder().id });
    expect(claimed.body.data.status).toBe('REQUESTED');
    payAtRazorpay(lastOrder(), { status: 'authorized' }); // not captured yet
    expect((await webhook(lastOrder().id, 'evt_early')).status).toBe(200);
    expect(await paperStatus(paper.id)).toBe('ACCEPTED');

    const payment = payAtRazorpay(lastOrder());
    const answers = await Promise.all([
      verify(paper.id, payment),
      webhook(payment.order_id, 'evt_1'),
      webhook(payment.order_id, 'evt_1'),
      webhook(payment.order_id, 'evt_2', { event: 'order.paid' }),
      status(paper.id),
      runReleaseSweep(),
    ]);
    expect(answers.slice(0, 5).map((a) => a && a.status)).toEqual([200, 200, 200, 200, 200]);
    expect((await status(paper.id)).body.data).toMatchObject({ status: 'PAID', isTest: true });
    expect(await paperStatus(paper.id)).toBe('PAID_AWAITING_PUBLICATION'); // Manual mode: it waits
    expect(await audits('PAYMENT_RECEIVED', paper.id)).toBe(1);
    expect(JSON.stringify(await prisma.paymentWebhookEvent.findMany())).not.toContain('payer@');
    expect((await start(paper.id)).status).toBe(409);
    expect((await waive(paper.id)).status).toBe(409);
    expect((await toProduction(paper.id)).status).toBe(201);
  });

  it('refuses false signatures, and payments of another paper or amount', async () => {
    const paper = await acceptedPaper(ctx);
    await start(paper.id);
    const order = lastOrder();
    const other = await acceptedPaper(ctx);
    await start(other.id);

    const wrong = await verify(paper.id, { id: 'pay_x', order_id: order.id }, 'a'.repeat(64));
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('PAYMENT_SIGNATURE_INVALID');
    expect((await verify(paper.id, { id: 'pay_x', order_id: order.id }, 'nonsense')).status).toBe(
      400,
    );
    // a real payment for one paper cannot be used for another
    const elsewhere = payAtRazorpay(lastOrder());
    expect((await verify(paper.id, elsewhere)).status).toBe(404);

    const cheap = payAtRazorpay(order, { amount: 100 });
    expect((await verify(paper.id, cheap)).body.data.status).toBe('REQUESTED');
    order.payments = [];
    payAtRazorpay(order, { currency: 'USD' });
    expect((await status(paper.id)).body.data.status).toBe('REQUESTED');
    order.payments = [];

    payAtRazorpay(order);
    expect((await webhook(order.id, 'evt_bad', { secret: 'someone-else' })).status).toBe(400);
    expect((await webhook(order.id, 'evt_bad', { mode: 'live' })).status).toBe(400); // no live secret
    const unsigned = await api()
      .post('/api/v1/webhooks/razorpay/test')
      .send({ event: 'order.paid' });
    expect(unsigned.status).toBe(400);
    expect(await prisma.paymentWebhookEvent.count({ where: { eventId: 'evt_bad' } })).toBe(0);
    expect(await paperStatus(paper.id)).toBe('ACCEPTED');
    // the database itself refuses the status without a paid fee
    await expect(
      prisma.paper.update({
        where: { id: paper.id },
        data: { status: 'PAID_AWAITING_PUBLICATION' },
      }),
    ).rejects.toThrow(/not an accepted paper with a paid fee/);
  });

  it('lets Razorpay repeat a webhook that failed, even while payment is switched off', async () => {
    const paper = await acceptedPaper(ctx);
    await start(paper.id);
    payAtRazorpay(lastOrder());
    await prisma.paymentSettings.updateMany({ data: { enabled: false } });
    razorpayDown = true;
    expect((await webhook(lastOrder().id, 'evt_retry')).status).toBeGreaterThanOrEqual(500);
    razorpayDown = false;
    expect((await webhook(lastOrder().id, 'evt_retry')).status).toBe(200);
    expect(await paperStatus(paper.id)).toBe('PAID_AWAITING_PUBLICATION');
    expect((await webhook('order_unknown', 'evt_unknown')).status).toBe(200);
  });

  it('finds a payment that neither the browser nor a webhook reported', async () => {
    const paper = await acceptedPaper(ctx);
    await start(paper.id);
    const payment = payAtRazorpay(lastOrder());
    await runReleaseSweep();
    const row = await prisma.paperPayment.findUniqueOrThrow({ where: { paperId: paper.id } });
    expect(row).toMatchObject({ status: 'PAID', razorpayPaymentId: payment.id });
  });

  it('waives with a reason only an editor sees, and flags money that still arrives', async () => {
    await useKeys('LIVE', 'rzp_live_pretend');
    await prisma.paymentSettings.updateMany({ data: { mode: 'LIVE' } });
    const paper = await acceptedPaper(ctx);
    await start(paper.id);
    expect((await waive(paper.id, 'short')).status).toBe(400);
    razorpayDown = true;
    expect((await waive(paper.id)).status).toBe(502); // it may have been paid already
    razorpayDown = false;
    const waived = await waive(paper.id);
    expect(waived.status, JSON.stringify(waived.body)).toBe(200);
    const seen = await status(paper.id);
    expect(seen.body.data).toMatchObject({ status: 'WAIVED', canPay: false });
    expect(JSON.stringify(seen.body)).not.toContain('Invited paper');
    expect(await audits('PAYMENT_WAIVED', paper.id)).toBe(1);
    expect((await start(paper.id)).status).toBe(409);

    // the author still had Razorpay's window open
    const late = payAtRazorpay(lastOrder());
    expect((await webhook(late.order_id, 'evt_late', { mode: 'live' })).status).toBe(200);
    expect(await paperStatus(paper.id)).toBe('ACCEPTED');
    const list = await api().get('/api/v1/admin/payments').set('Authorization', ctx.admin.auth);
    expect(list.body.data[0]).toMatchObject({ status: 'WAIVED', refundsDue: [late.id] });
    expect((await toProduction(paper.id)).status).toBe(201);
  });

  it('counts one payment only, and flags the other, when a fee is paid through two orders', async () => {
    await useKeys('LIVE', 'rzp_live_pretend');
    await prisma.paymentSettings.updateMany({ data: { mode: 'LIVE' } });
    const paper = await acceptedPaper(ctx);
    await start(paper.id);
    const first = lastOrder();
    // the server lost sight of the first order, so the author gets a second one
    await prisma.paymentOrder.updateMany({
      where: { razorpayOrderId: first.id },
      data: { openedAt: null },
    });
    await start(paper.id);
    const second = lastOrder();
    expect(second.id).not.toBe(first.id);
    const payments = [payAtRazorpay(first), payAtRazorpay(second)];
    const answers = await Promise.all(
      [first, second, first, second].map((order, i) =>
        webhook(order.id, `evt_twice_${i}`, { mode: 'live' }),
      ),
    );
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200]);

    const fee = await prisma.paperPayment.findUniqueOrThrow({ where: { paperId: paper.id } });
    const extra = payments.find((p) => p.id !== fee.razorpayPaymentId)!;
    expect(fee.status).toBe('PAID');
    const list = await api().get('/api/v1/admin/payments').set('Authorization', ctx.admin.auth);
    expect(list.body.data[0].refundsDue).toEqual([extra.id]);
    expect(await audits('PAYMENT_RECEIVED', paper.id)).toBe(2); // both sums are on record
    const moves = await prisma.auditLog.count({
      where: {
        action: 'PAPER_STATUS_CHANGED',
        entityId: paper.id,
        details: { path: ['to'], equals: 'PAID_AWAITING_PUBLICATION' },
      },
    });
    expect(moves).toBe(1);
  });

  it('stops a direct publication at "accepted" until the fee is settled', async () => {
    const paper = await submitPaperViaApi(ctx.author);
    const { updatedAt } = await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } });
    const direct = await api()
      .post(`/api/v1/admin/papers/${paper.id}/direct-publish`)
      .set('Authorization', ctx.admin.auth)
      .send({
        reason: 'An editorial that does not need any peer review.',
        expectedUpdatedAt: updatedAt.toISOString(),
      });
    expect(direct.status, JSON.stringify(direct.body)).toBe(201);
    expect(direct.body.data).toMatchObject({ paperStatus: 'ACCEPTED', publicationId: null });

    const detail = () =>
      api().get(`/api/v1/admin/papers/${paper.id}`).set('Authorization', ctx.admin.auth);
    const held = (await detail()).body.data;
    expect(held.payment.status).toBe('REQUESTED');
    expect(held.availableActions).toEqual([]);
    expect((await waive(paper.id)).status).toBe(200);
    expect((await detail()).body.data.availableActions).toEqual(['MOVE_TO_PRODUCTION']);
    expect((await toProduction(paper.id)).status).toBe(201);
  });

  it('keeps a fee between its author and the editors', async () => {
    const paper = await acceptedPaper(ctx);
    const stranger = await createUser({ role: UserRole.AUTHOR });
    for (const user of [stranger, ctx.e1]) {
      expect((await status(paper.id, user)).status).toBe(403);
      expect((await start(paper.id, user)).status).toBe(403);
      const forged = await verify(paper.id, { id: 'pay_x', order_id: 'order_x' }, undefined, user);
      expect(forged.status).toBe(403);
    }
    const mine = await api().get('/api/v1/evaluator/assignments').set('Authorization', ctx.e1.auth);
    expect(JSON.stringify(mine.body)).not.toMatch(/payment|amountInr|feeUnpaid/i);
    const list = await api().get('/api/v1/admin/payments').set('Authorization', ctx.admin.auth);
    expect(list.body.data[0]).toMatchObject({ paperId: paper.id, status: 'REQUESTED' });
  });

  it('still shows the fee when Razorpay is down, and gives a plain message instead of its details', async () => {
    const paper = await acceptedPaper(ctx);
    razorpayDown = true;
    const refused = await start(paper.id);
    expect(refused.status).toBe(502);
    expect(refused.body.error.message).toContain('try again');
    expect(JSON.stringify(refused.body)).not.toContain('pretend');
    expect((await status(paper.id)).body.data.status).toBe('REQUESTED');
  });

  describe('a paper that leaves acceptance', () => {
    const override = (paperId: string, newDecisionType: string) =>
      api()
        .post(`/api/v1/admin/papers/${paperId}/decisions/override`)
        .set('Authorization', ctx.admin.auth)
        .send({
          newDecisionType,
          overrideReason: 'A serious problem was found after acceptance.',
          decisionLetter: DECISION_LETTER,
        });
    const withdraw = (paperId: string) =>
      api()
        .post(`/api/v1/papers/${paperId}/withdraw`)
        .set('Authorization', ctx.author.auth)
        .send({ reason: 'We found an error in our data.' });
    const answer = (paperId: string, action: 'APPROVE' | 'REJECT') =>
      api()
        .post(`/api/v1/admin/papers/${paperId}/withdrawal`)
        .set('Authorization', ctx.admin.auth)
        .send({ action });
    const row = (paperId: string) => prisma.paperPayment.findUniqueOrThrow({ where: { paperId } });
    const refundNotices = (paperCode: string) =>
      prisma.notification.count({
        where: { title: 'A refund may be due', message: { startsWith: paperCode } },
      });

    it('cancels the fee when the acceptance is overridden, and asks the same fee if accepted again', async () => {
      const paper = await acceptedPaper(ctx);
      await start(paper.id);
      expect((await override(paper.id, 'REJECT')).status).toBe(200);
      expect((await row(paper.id)).status).toBe('CANCELLED');
      expect((await start(paper.id)).status).toBe(409);
      expect((await waive(paper.id)).status).toBe(409);

      await setFee(9000);
      expect((await override(paper.id, 'ACCEPT')).status).toBe(200);
      expect((await status(paper.id)).body.data).toMatchObject({
        status: 'REQUESTED',
        amountInr: 1500,
        canPay: true,
      });
      expect((await toProduction(paper.id)).status).toBe(409);
      expect((await start(paper.id)).body.data.orderId).toBe(lastOrder().id);
    });

    it('takes no payment while a withdrawal waits, then keeps or cancels the fee with the answer', async () => {
      const paper = await acceptedPaper(ctx);
      expect((await withdraw(paper.id)).status).toBe(200);
      expect((await row(paper.id)).status).toBe('REQUESTED');
      expect((await start(paper.id)).status).toBe(409);
      expect((await answer(paper.id, 'REJECT')).status).toBe(200);
      expect((await start(paper.id)).status).toBe(200);
      expect((await withdraw(paper.id)).status).toBe(200);
      expect((await answer(paper.id, 'APPROVE')).status).toBe(200);
      expect((await row(paper.id)).status).toBe('CANCELLED');
    });

    it('returns a paper as paid when the money came during a withdrawal that is declined', async () => {
      const paper = await acceptedPaper(ctx);
      await start(paper.id);
      await withdraw(paper.id);
      payAtRazorpay(lastOrder());
      await runReleaseSweep();
      expect((await row(paper.id)).status).toBe('PAID');
      expect(await paperStatus(paper.id)).toBe('WITHDRAWAL_REQUESTED');
      expect((await answer(paper.id, 'REJECT')).status).toBe(200);
      expect(await paperStatus(paper.id)).toBe('PAID_AWAITING_PUBLICATION');
      // and a paid paper can be withdrawn too
      expect((await withdraw(paper.id)).status).toBe(200);
      expect((await answer(paper.id, 'APPROVE')).status).toBe(200);
      expect(await paperStatus(paper.id)).toBe('WITHDRAWN');
    });

    it('records money that arrives after the rejection, asks for a refund, and counts it if accepted again', async () => {
      await useKeys('LIVE', 'rzp_live_pretend');
      await prisma.paymentSettings.updateMany({ data: { mode: 'LIVE' } });
      const { id } = await acceptedPaper(ctx);
      await start(id);
      expect((await override(id, 'REJECT')).status).toBe(200);
      const late = payAtRazorpay(lastOrder());
      await runReleaseSweep();

      expect((await row(id)).status).toBe('PAID');
      const paper = await prisma.paper.findUniqueOrThrow({ where: { id } });
      expect(paper.status).toBe('REJECTED'); // late money never revives a paper
      expect(await refundNotices(paper.paperCode)).toBe(1);
      const list = await api().get('/api/v1/admin/payments').set('Authorization', ctx.admin.auth);
      expect(list.body.data[0]).toMatchObject({ paperId: id, refundsDue: [late.id] });

      expect((await override(id, 'ACCEPT')).status).toBe(200);
      expect(await paperStatus(id)).toBe('PAID_AWAITING_PUBLICATION');
      expect((await row(id)).cancelledAt).toBeNull();
      expect((await toProduction(id)).status).toBe(201);
    });

    it('tells the editors when a paper whose fee was paid is rejected afterwards', async () => {
      await useKeys('LIVE', 'rzp_live_pretend');
      await prisma.paymentSettings.updateMany({ data: { mode: 'LIVE' } });
      const { id } = await acceptedPaper(ctx);
      await start(id);
      payAtRazorpay(lastOrder());
      await status(id);
      expect((await override(id, 'REJECT')).status).toBe(200);
      const paper = await prisma.paper.findUniqueOrThrow({ where: { id } });
      expect((await row(id)).status).toBe('PAID');
      expect(await refundNotices(paper.paperCode)).toBe(1);
    });
  });

  describe('automatic publication', () => {
    const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Page>>endobj\ntrailer<<>>\n%%EOF');
    const approve = (paperId: string, doi = '', admin: TestUser = ctx.admin) =>
      api()
        .put(`/api/v1/admin/papers/${paperId}/automatic-publication`)
        .set('Authorization', admin.auth)
        .field('doi', doi)
        .field('articleNumber', '')
        .attach('cameraReadyPdf', PDF, 'final.pdf');
    const revoke = (paperId: string) =>
      api()
        .delete(`/api/v1/admin/papers/${paperId}/automatic-publication`)
        .set('Authorization', ctx.admin.auth);
    const pay = async (paperId: string) => {
      await start(paperId);
      const payment = payAtRazorpay(lastOrder());
      return Promise.all([
        verify(paperId, payment),
        webhook(payment.order_id, `evt_${payment.id}`),
        runReleaseSweep(),
      ]);
    };
    const failures = (paperCode: string) =>
      prisma.notification.count({
        where: {
          userId: ctx.admin.id,
          title: 'A paid paper was not published',
          message: { startsWith: paperCode },
        },
      });
    beforeEach(async () => {
      await prisma.paymentSettings.updateMany({ data: { publicationMode: 'AUTOMATIC' } });
    });

    it('publishes the approved PDF once, as soon as the payment is confirmed', async () => {
      const paper = await acceptedPaper(ctx);
      expect((await approve(paper.id, 'not a doi')).status).toBe(400);
      const approved = await approve(paper.id, '10.1234/auto.1');
      expect(approved.status, JSON.stringify(approved.body)).toBe(200);
      expect(await paperStatus(paper.id)).toBe('ACCEPTED'); // approval alone publishes nothing
      await runReleaseSweep();
      expect(await paperStatus(paper.id)).toBe('ACCEPTED');

      await pay(paper.id);
      expect(await paperStatus(paper.id)).toBe('PUBLISHED');
      const published = await prisma.publication.findMany({ where: { paperId: paper.id } });
      expect(published).toHaveLength(1);
      expect(published[0]).toMatchObject({ doi: '10.1234/auto.1', isOnlineFirst: true });
      // what readers and citation tools see, found by its DOI
      const byDoi = `/api/v1/public/archive/papers/${encodeURIComponent('10.1234/auto.1')}`;
      const article = await api().get(byDoi);
      expect(article.status).toBe(200);
      expect(article.body.data.doi).toBe('10.1234/auto.1');
      const page = await api().get(`/articles/${published[0].id}`);
      expect(page.text).toMatch(/citation_doi"[^>]*10\.1234\/auto\.1/);
      const file = FileStorageService.getAbsolutePath(published[0].cameraReadyFileKey!);
      expect(fs.readFileSync(file).equals(PDF)).toBe(true);
      expect(await prisma.publicationPlan.count({ where: { paperId: paper.id } })).toBe(0);
      const audit = await prisma.auditLog.findMany({
        where: { action: 'PAPER_PUBLISHED_AUTOMATICALLY', entityId: paper.id },
      });
      expect(audit).toHaveLength(1);
      expect(audit[0].details).toMatchObject({ approvedById: ctx.admin.id });
      expect((await status(paper.id)).body.data.status).toBe('PAID');
    });

    it('waits for an editor without an approval, after it is taken back, and in Manual mode', async () => {
      const none = await acceptedPaper(ctx);
      await pay(none.id);
      expect(await paperStatus(none.id)).toBe('PAID_AWAITING_PUBLICATION');

      const taken = await acceptedPaper(ctx);
      await approve(taken.id);
      expect((await revoke(taken.id)).status).toBe(200);
      await pay(taken.id);
      expect(await paperStatus(taken.id)).toBe('PAID_AWAITING_PUBLICATION');

      const manual = await acceptedPaper(ctx);
      await approve(manual.id);
      await prisma.paymentSettings.updateMany({ data: { publicationMode: 'MANUAL' } });
      expect((await approve(manual.id)).status).toBe(409);
      await pay(manual.id);
      await prisma.paymentSettings.updateMany({ data: { publicationMode: 'AUTOMATIC' } });
      await runReleaseSweep(); // the mode at payment counts, not a later one
      expect(await paperStatus(manual.id)).toBe('PAID_AWAITING_PUBLICATION');
    });

    it('may be approved only by an uninvolved administrator with a recent code, before payment', async () => {
      const paper = await acceptedPaper(ctx);
      const other = await createUser({ role: UserRole.ADMIN });
      expect((await approve(paper.id, '', other)).body.error.code).toBe('STEP_UP_REQUIRED');
      expect((await approve(paper.id, '', ctx.author)).status).toBe(403);
      expect((await approve(paper.id, '', ctx.e1)).status).toBe(403);
      await prisma.paperAuthor.updateMany({
        where: { paperId: paper.id, isCorresponding: true },
        data: { email: ctx.admin.email },
      });
      expect((await approve(paper.id)).status).toBe(403);
      expect(await prisma.publicationPlan.count({ where: { paperId: paper.id } })).toBe(0);
      await pay(paper.id);
      expect((await approve(paper.id)).status).toBeGreaterThanOrEqual(400);
    });

    it('keeps the payment and tells the editors when the approved paper cannot be published', async () => {
      const first = await acceptedPaper(ctx);
      const second = await acceptedPaper(ctx);
      await approve(first.id, '10.1234/auto.same');
      expect((await approve(second.id, '10.1234/auto.same')).status).toBe(200); // not taken yet
      await pay(first.id);
      expect((await pay(second.id))[0].status).toBe(200);
      const { status: now, paperCode } = await prisma.paper.findUniqueOrThrow({
        where: { id: second.id },
      });
      expect(now).toBe('PAID_AWAITING_PUBLICATION');
      expect(await failures(paperCode)).toBe(1);
      await runReleaseSweep();
      expect(await failures(paperCode)).toBe(1);
      expect((await toProduction(second.id)).status).toBe(201);
    });

    it('keeps the DOI of the latest approval, and leaves a paper an editor has taken over alone', async () => {
      const paper = await acceptedPaper(ctx);
      await approve(paper.id, '10.1234/auto.old');
      await approve(paper.id, '10.1234/Auto.New');
      await pay(paper.id);
      const { doi } = await prisma.publication.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(doi).toBe('10.1234/Auto.New');

      const mine = await acceptedPaper(ctx);
      await approve(mine.id, '10.1234/auto.mine');
      expect((await waive(mine.id)).status).toBe(200);
      expect((await toProduction(mine.id)).status).toBe(201);
      await runReleaseSweep();
      expect(await paperStatus(mine.id)).toBe('IN_PRODUCTION');
      expect(await prisma.publicationPlan.count({ where: { paperId: mine.id } })).toBe(0);
    });

    it('forgets the approval when the paper leaves acceptance', async () => {
      const paper = await acceptedPaper(ctx);
      await approve(paper.id);
      await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions/override`)
        .set('Authorization', ctx.admin.auth)
        .send({
          newDecisionType: 'REJECT',
          overrideReason: 'A serious problem was found after acceptance.',
          decisionLetter: DECISION_LETTER,
        });
      expect(await prisma.publicationPlan.count({ where: { paperId: paper.id } })).toBe(0);
    });
  });

  describe('settings', () => {
    const URL = '/api/v1/admin/payment-settings';
    const read = async () =>
      (await api().get(URL).set('Authorization', ctx.admin.auth)).body.data as PaymentSettingsDTO;
    const change = async (body: object) =>
      api()
        .put(URL)
        .set('Authorization', ctx.admin.auth)
        .send({ expectedVersion: (await read()).version, ...body });
    const saveKeys = (mode: string, keyId: string, keySecret = 'a-secret-from-razorpay') =>
      api()
        .put(`${URL}/keys/${mode}`)
        .set('Authorization', ctx.admin.auth)
        .send({ keyId, keySecret });
    const saveWebhook = (mode: string, webhookSecret = WEBHOOK_SECRET) =>
      api()
        .put(`${URL}/keys/${mode}/webhook-secret`)
        .set('Authorization', ctx.admin.auth)
        .send({ webhookSecret });
    const removeKeys = (mode: string) =>
      api().delete(`${URL}/keys/${mode}`).set('Authorization', ctx.admin.auth);

    it('checks keys with Razorpay, stores them encrypted and never gives the secret back', async () => {
      expect((await saveKeys('LIVE', 'rzp_test_abc')).body.error.details[0].field).toBe('keyId');
      expect((await saveKeys('LIVE', 'rzp_live_abc', 'wrong-secret')).status).toBe(422);
      expect(await prisma.paymentCredential.count({ where: { mode: 'LIVE' } })).toBe(0);
      const saved = await saveKeys('LIVE', 'rzp_live_abc');
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      expect(saved.body.data.keys.LIVE).toMatchObject({ keyId: 'rzp_live_abc', readable: true });

      expect((await saveWebhook('LIVE', 'short')).status).toBe(400);
      expect((await saveWebhook('LIVE', 'a-secret-from-razorpay')).status).toBe(422); // the key secret
      const hooked = await saveWebhook('LIVE');
      expect(hooked.body.data.keys.LIVE).toMatchObject({ webhookReady: true });

      const stored = await prisma.paymentCredential.findUniqueOrThrow({ where: { mode: 'LIVE' } });
      const traces = JSON.stringify([
        saved.body,
        hooked.body,
        await read(),
        stored,
        await prisma.auditLog.findMany({ where: { entityType: 'PaymentSettings' } }),
        await prisma.notification.findMany({ where: { title: 'Payment settings changed' } }),
      ]);
      expect(traces).toContain('PAYMENT_KEYS_SAVED');
      expect(traces).not.toMatch(/a-secret-from-razorpay|wrong-secret|pretend-webhook-secret/);

      // moved to the other mode, or read with another encryption secret, it is useless
      await prisma.paymentCredential.update({
        where: { mode: 'TEST' },
        data: { keySecretCiphertext: stored.keySecretCiphertext },
      });
      expect((await read()).keys).toMatchObject({
        TEST: { readable: false },
        LIVE: { readable: true },
      });
      env.PAYMENT_ENCRYPTION_SECRET = `${ENCRYPTION_SECRET}-changed`;
      expect((await read()).keys.LIVE?.readable).toBe(false);
      env.PAYMENT_ENCRYPTION_SECRET = 'too short';
      expect((await read()).encryptionReady).toBe(false);
      expect((await saveKeys('LIVE', 'rzp_live_abc')).status).toBe(422);
      await expect(
        prisma.paymentCredential.update({ where: { mode: 'TEST' }, data: { keyId: 'rzp_live_x' } }),
      ).rejects.toThrow(/chk_payment_credential_key_mode/);
    });

    it('needs a recent two-factor confirmation for every change', async () => {
      const other = await createUser({ role: UserRole.ADMIN });
      for (const call of [
        api().put(URL).send({ expectedVersion: 1, enabled: false }),
        api().put(`${URL}/keys/TEST`).send({ keyId: 'rzp_test_x', keySecret: 'something-long' }),
        api().put(`${URL}/keys/TEST/webhook-secret`).send({ webhookSecret: WEBHOOK_SECRET }),
        api().delete(`${URL}/keys/TEST`),
      ]) {
        const res = await call.set('Authorization', other.auth);
        expect(res.body.error.code).toBe('STEP_UP_REQUIRED');
      }
      expect((await read()).enabled).toBe(true);
    });

    it('pauses payment without forgiving any fee', async () => {
      expect((await change({ enabled: false })).status).toBe(200);
      const paper = await acceptedPaper(ctx);
      expect((await status(paper.id)).body.data).toMatchObject({
        status: 'REQUESTED',
        canPay: false,
      });
      expect((await start(paper.id)).status).toBe(503);
      expect((await toProduction(paper.id)).status).toBe(409);
      expect((await change({ enabled: true })).status).toBe(200);
      expect((await start(paper.id)).status).toBe(200);
      expect((await change({ expectedVersion: 1, enabled: false })).body.error.code).toBe(
        'STALE_VERSION',
      );
    });

    it('goes live only with live keys and the typed word, and pretend payments stop counting', async () => {
      const paid = await acceptedPaper(ctx);
      await start(paid.id);
      payAtRazorpay(lastOrder());
      expect((await status(paid.id)).body.data).toMatchObject({ status: 'PAID', isTest: true });
      const open = await acceptedPaper(ctx);
      await start(open.id);
      const testOrder = lastOrder();

      expect((await change({ mode: 'LIVE', confirmation: 'LIVE' })).status).toBe(409); // no keys
      await saveKeys('LIVE', 'rzp_live_abc');
      expect((await change({ mode: 'LIVE' })).status).toBe(422);
      expect((await change({ mode: 'LIVE', confirmation: 'LIVE' })).status).toBe(409); // no webhook
      await saveWebhook('LIVE');
      expect((await change({ mode: 'LIVE', confirmation: 'LIVE' })).body.data.mode).toBe('LIVE');

      expect((await status(paid.id)).body.data).toMatchObject({
        status: 'REQUESTED',
        isTest: false,
        testMode: false,
      });
      expect(await paperStatus(paid.id)).toBe('ACCEPTED');
      expect((await toProduction(paid.id)).status).toBe(409);
      expect(await audits('PAYMENT_TEST_DISCARDED', paid.id)).toBe(1);

      payAtRazorpay(testOrder); // pretend money on an order made before the switch
      expect((await webhook(testOrder.id, 'evt_pretend')).status).toBe(200);
      await verify(open.id, testOrder.payments[0]);
      await runReleaseSweep();
      expect((await status(open.id)).body.data.status).toBe('REQUESTED');
      expect((await start(open.id)).body.data.orderId).not.toBe(testOrder.id);
      payAtRazorpay(lastOrder());
      expect((await status(open.id)).body.data).toMatchObject({ status: 'PAID', isTest: false });
    });

    it('never loses sight of a live order that can still take money', async () => {
      await saveKeys('LIVE', 'rzp_live_abc');
      await saveWebhook('LIVE');
      await change({ mode: 'LIVE', confirmation: 'LIVE' });
      const paper = await acceptedPaper(ctx);
      await start(paper.id);
      const liveOrder = lastOrder();
      expect((await removeKeys('LIVE')).status).toBe(409); // in use
      expect((await change({ mode: 'TEST' })).status).toBe(200);
      expect((await removeKeys('LIVE')).status).toBe(409); // an order is open
      orders.delete(liveOrder.id); // as another Razorpay account would answer
      expect((await saveKeys('LIVE', 'rzp_live_other')).status).toBe(409);
      orders.set(liveOrder.id, liveOrder);
      expect((await saveKeys('LIVE', 'rzp_live_new')).status).toBe(200); // same account, new key
      expect((await read()).keys.LIVE).toMatchObject({ webhookReady: true });

      payAtRazorpay(liveOrder); // real money counts, even in Test mode
      expect((await status(paper.id)).body.data).toMatchObject({ status: 'PAID', isTest: false });
      expect((await removeKeys('LIVE')).status).toBe(200);
      expect((await read()).keys.LIVE).toBeNull();
    });

    it('switches between automatic and manual publication, on record', async () => {
      expect((await read()).publicationMode).toBe('MANUAL');
      const changed = await change({ publicationMode: 'AUTOMATIC' });
      expect(changed.body.data).toMatchObject({ publicationMode: 'AUTOMATIC', enabled: true });
      const last = await prisma.auditLog.findFirstOrThrow({
        where: { entityType: 'PaymentSettings' },
        orderBy: { createdAt: 'desc' },
      });
      expect(JSON.stringify(last.details)).toContain('AUTOMATIC');
    });
  });
});
