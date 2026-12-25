import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@prisma/client';
import { env } from '../src/config/env.js';
import { runReleaseSweep } from '../src/jobs/release-scheduler.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, outbox, submitPaperViaApi, type TestUser } from './helpers/factory.js';
import { acceptedPaper, type FlowActors } from './helpers/flow.js';
import { stepUpAdmin } from './helpers/two-factor.js';

/** Publication fees (AGENTS.md Rule 14, §3.7), against a pretend Razorpay: no key, network call or money is real. */
interface FakeLink {
  id: string;
  short_url: string;
  status: string;
  amount: number;
  currency: string;
  payments: Array<{ payment_id: string }> | null;
}
const links = new Map<string, FakeLink>();
let razorpayDown = false;
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

const fakeRazorpay = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
  if (razorpayDown) throw new TypeError('fetch failed');
  const [id, action] = String(url).split('/v1/payment_links')[1].split('/').filter(Boolean);
  if (!id) {
    const body = JSON.parse(String(init!.body)) as { amount: number; currency: string };
    const created: FakeLink = {
      id: `plink_${links.size + 1}`,
      short_url: `https://rzp.io/i/${links.size + 1}`,
      status: 'created',
      amount: body.amount,
      currency: body.currency,
      payments: null,
    };
    links.set(created.id, created);
    return reply(200, created);
  }
  const link = links.get(id);
  if (!link) return reply(400, { error: { description: 'The id provided does not exist' } });
  if (action === 'cancel') link.status = 'cancelled';
  return reply(200, link);
});
const createCalls = () =>
  fakeRazorpay.mock.calls.filter(([url]) => String(url).endsWith('/payment_links'));
const payAtRazorpay = (link: FakeLink) => {
  link.status = 'paid';
  link.payments = [{ payment_id: `pay_${link.id}` }];
};
const lastLink = () => [...links.values()].at(-1)!;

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
    env.RAZORPAY_KEY_ID = 'rzp_test_pretend';
    env.RAZORPAY_KEY_SECRET = 'pretend-secret';
    razorpayDown = false;
    await prisma.journal.update({ where: { id: journalId }, data: { publicationFeeInr: 1500 } });
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    delete env.RAZORPAY_KEY_ID;
    delete env.RAZORPAY_KEY_SECRET;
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
    delete env.RAZORPAY_KEY_SECRET;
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
    const urls = await Promise.all([start(paper.id), start(paper.id), start(paper.id)]);
    expect(new Set(urls.map((r) => r.body.data.url))).toEqual(new Set([lastLink().short_url]));
    expect(createCalls().length - before).toBe(1); // a double click cannot open two payment pages
    const sent = JSON.parse(String(createCalls().at(-1)![1]!.body));
    expect(sent).toMatchObject({ amount: 150_000, currency: 'INR', accept_partial: false });
    expect(JSON.stringify(sent)).not.toContain(paper.title);

    // what the browser says on the way back is ignored
    await api()
      .get(`/api/v1/papers/${paper.id}/payment?razorpay_payment_link_status=paid`)
      .set('Authorization', ctx.author.auth);
    expect((await status(paper.id)).body.data.status).toBe('REQUESTED');

    payAtRazorpay(lastLink());
    await Promise.all([status(paper.id), status(paper.id), runReleaseSweep()]);
    expect((await status(paper.id)).body.data).toMatchObject({ status: 'PAID', isTest: true });
    expect(await audits('PAYMENT_RECEIVED', paper.id)).toBe(1);
    expect((await start(paper.id)).status).toBe(409);
    expect((await waive(paper.id)).status).toBe(409);
    expect((await toProduction(paper.id)).status).toBe(201);
  });

  it('finds a payment whose author never came back, and replaces an expired link', async () => {
    const paper = await acceptedPaper(ctx);
    await start(paper.id);
    lastLink().status = 'expired';
    const first = lastLink().id;
    expect((await start(paper.id)).body.data.url).toBe(lastLink().short_url);
    expect(lastLink().id).not.toBe(first);
    payAtRazorpay(lastLink());
    await runReleaseSweep();
    const row = await prisma.paperPayment.findUniqueOrThrow({ where: { paperId: paper.id } });
    expect(row).toMatchObject({ status: 'PAID', razorpayPaymentId: `pay_${lastLink().id}` });
  });

  it('does not accept a payment of a different amount', async () => {
    const paper = await acceptedPaper(ctx);
    await start(paper.id);
    lastLink().amount = 100;
    payAtRazorpay(lastLink());
    expect((await status(paper.id)).body.data.status).toBe('REQUESTED');
  });

  it('waives with a reason only an editor sees, and closes the payment page', async () => {
    const paper = await acceptedPaper(ctx);
    await start(paper.id);
    expect((await waive(paper.id, 'short')).status).toBe(400);
    razorpayDown = true;
    expect((await waive(paper.id)).status).toBe(502); // the open page could still take money
    razorpayDown = false;
    const waived = await waive(paper.id);
    expect(waived.status, JSON.stringify(waived.body)).toBe(200);
    expect(lastLink().status).toBe('cancelled');
    const seen = await status(paper.id);
    expect(seen.body.data).toMatchObject({ status: 'WAIVED', canPay: false });
    expect(JSON.stringify(seen.body)).not.toContain('Invited paper');
    expect(await audits('PAYMENT_WAIVED', paper.id)).toBe(1);
    expect((await start(paper.id)).status).toBe(409);
    expect((await toProduction(paper.id)).status).toBe(201);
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
});
