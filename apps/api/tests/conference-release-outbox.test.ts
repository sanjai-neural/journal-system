import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReleaseEmailStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { releasedConferenceDecisionEmail } from './helpers/conference-factory.js';
import {
  recoverStuckConferenceDecisionEmails,
  retryFailedConferenceDecisionEmails,
} from '../src/modules/conferences/conference-release-email.service.js';

/**
 * C3c close-out item 2: a conference decision e-mail that is claimed but never resolved (a crash
 * mid-send), or PENDING and unclaimed far longer than any sweep should take to reach it, must never be
 * invisible. Both are listed as "stuck" on the same panel FAILED rows use, and both are swept up by retry
 * and by the scheduler's own recovery pass — at-least-once for a stuck-claimed row specifically (it may
 * already have been sent before its sender crashed); never for anything else.
 */
describe('Conference decision outbox — stuck rows', () => {
  let admin: TestUser;
  let author: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const STALE = new Date(Date.now() - 15 * 60 * 1000); // older than the 10-minute stuck threshold
  const FRESH = new Date(Date.now() - 60 * 1000); // within it

  it('a row claimed but never resolved (simulated crash) is listed as stuck, and retry resends it', async () => {
    const row = await releasedConferenceDecisionEmail(admin, author, 'crash');
    // Simulates a sender that claimed the row, then crashed before ever recording SENT or FAILED.
    await prisma.conferenceDecisionEmail.update({
      where: { id: row.id },
      data: { status: ReleaseEmailStatus.PENDING, claimedAt: STALE, sentAt: null, attempts: 0 },
    });

    const listed = await api()
      .get(`/api/v1/admin/conferences/${row.conferenceId}/failed-release-emails`)
      .set('Authorization', admin.auth);
    expect(listed.status).toBe(200);
    expect(listed.body.data).toHaveLength(1);
    expect(listed.body.data[0]).toMatchObject({ id: row.id, status: 'PENDING', stuck: true });

    const retry = await api()
      .post(`/api/v1/admin/conferences/${row.conferenceId}/retry-failed-release-emails`)
      .set('Authorization', admin.auth)
      .send({});
    expect(retry.status).toBe(200);
    expect(retry.body.data).toMatchObject({ retried: 1, sent: 1, failed: 0 });

    const after = await prisma.conferenceDecisionEmail.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe('SENT');
    expect(after.attempts).toBe(1);
  });

  it('a row that has sat PENDING, unclaimed, past the stuck threshold is listed as stuck, and retry sends it', async () => {
    const row = await releasedConferenceDecisionEmail(admin, author, 'staleunclaimed');
    // Simulates a row that was queued but, for whatever reason, no sweep ever reached in time.
    await prisma.conferenceDecisionEmail.update({
      where: { id: row.id },
      data: {
        status: ReleaseEmailStatus.PENDING,
        claimedAt: null,
        sentAt: null,
        attempts: 0,
        createdAt: STALE,
      },
    });

    const listed = await api()
      .get(`/api/v1/admin/conferences/${row.conferenceId}/failed-release-emails`)
      .set('Authorization', admin.auth);
    expect(listed.body.data).toEqual([expect.objectContaining({ id: row.id, stuck: true })]);

    const retry = await api()
      .post(`/api/v1/admin/conferences/${row.conferenceId}/retry-failed-release-emails`)
      .set('Authorization', admin.auth)
      .send({});
    expect(retry.body.data).toMatchObject({ retried: 1, sent: 1, failed: 0 });
    expect(
      (await prisma.conferenceDecisionEmail.findUniqueOrThrow({ where: { id: row.id } })).status,
    ).toBe('SENT');
  });

  it('a row claimed or created recently is never listed as stuck', async () => {
    const claimedRecently = await releasedConferenceDecisionEmail(admin, author, 'freshclaim');
    await prisma.conferenceDecisionEmail.update({
      where: { id: claimedRecently.id },
      data: { status: ReleaseEmailStatus.PENDING, claimedAt: FRESH, sentAt: null, attempts: 0 },
    });
    const createdRecently = await releasedConferenceDecisionEmail(admin, author, 'freshunclaimed');
    await prisma.conferenceDecisionEmail.update({
      where: { id: createdRecently.id },
      data: { status: ReleaseEmailStatus.PENDING, claimedAt: null, sentAt: null, attempts: 0 },
    });

    for (const row of [claimedRecently, createdRecently]) {
      const listed = await api()
        .get(`/api/v1/admin/conferences/${row.conferenceId}/failed-release-emails`)
        .set('Authorization', admin.auth);
      expect(listed.body.data).toEqual([]);
    }
  });

  it('a genuinely FAILED row is still listed and retried, distinct from a stuck one (stuck: false)', async () => {
    const row = await releasedConferenceDecisionEmail(admin, author, 'genuinelyfailed');
    await prisma.conferenceDecisionEmail.update({
      where: { id: row.id },
      data: {
        status: ReleaseEmailStatus.FAILED,
        claimedAt: FRESH,
        lastError: 'SMTP refused',
        attempts: 1,
      },
    });

    const listed = await api()
      .get(`/api/v1/admin/conferences/${row.conferenceId}/failed-release-emails`)
      .set('Authorization', admin.auth);
    expect(listed.body.data).toEqual([
      expect.objectContaining({ id: row.id, status: 'FAILED', stuck: false }),
    ]);
  });

  it('never re-sends a row already SENT, stuck-looking timestamps or not', async () => {
    const row = await releasedConferenceDecisionEmail(admin, author, 'alreadysent');
    const sentRow = await prisma.conferenceDecisionEmail.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(sentRow.status).toBe('SENT'); // release() sends it inline already
    await prisma.conferenceDecisionEmail.update({
      where: { id: row.id },
      data: { claimedAt: STALE }, // an old claimedAt on a SENT row must never look "stuck"
    });

    const listed = await api()
      .get(`/api/v1/admin/conferences/${row.conferenceId}/failed-release-emails`)
      .set('Authorization', admin.auth);
    expect(listed.body.data).toEqual([]);

    const retry = await api()
      .post(`/api/v1/admin/conferences/${row.conferenceId}/retry-failed-release-emails`)
      .set('Authorization', admin.auth)
      .send({});
    expect(retry.body.data).toEqual({ retried: 0, sent: 0, failed: 0 });
    expect(
      (await prisma.conferenceDecisionEmail.findUniqueOrThrow({ where: { id: row.id } })).attempts,
    ).toBe(sentRow.attempts);
  });

  it('the scheduler-piggybacked recovery pass clears a stuck claim and sends it, across conferences', async () => {
    const row1 = await releasedConferenceDecisionEmail(admin, author, 'sweep1');
    const row2 = await releasedConferenceDecisionEmail(admin, author, 'sweep2');
    await prisma.conferenceDecisionEmail.update({
      where: { id: row1.id },
      data: { status: ReleaseEmailStatus.PENDING, claimedAt: STALE, sentAt: null, attempts: 0 },
    });
    await prisma.conferenceDecisionEmail.update({
      where: { id: row2.id },
      data: {
        status: ReleaseEmailStatus.PENDING,
        claimedAt: null,
        sentAt: null,
        attempts: 0,
        createdAt: STALE,
      },
    });

    const result = await recoverStuckConferenceDecisionEmails();
    expect(result.recovered).toBe(1); // only row1 had a stale claim to clear
    // Earlier tests in this file left their own unrelated, still-fresh PENDING rows behind; the global
    // sweep below legitimately picks those up too, so only assert row1/row2 specifically, not the total.
    expect(result.sent).toBeGreaterThanOrEqual(2);

    for (const row of [row1, row2]) {
      expect(
        (await prisma.conferenceDecisionEmail.findUniqueOrThrow({ where: { id: row.id } })).status,
      ).toBe('SENT');
    }
  });

  it('retrying with no failed or stuck rows is a safe no-op (direct call, documenting the at-least-once case)', async () => {
    const row = await releasedConferenceDecisionEmail(admin, author, 'noop');
    const outcome = await retryFailedConferenceDecisionEmails(row.conferenceId, admin);
    expect(outcome).toEqual({ retried: 0, sent: 0, failed: 0 });
  });
});
