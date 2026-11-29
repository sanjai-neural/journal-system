import fs from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, outbox, type TestUser } from './helpers/factory.js';
import type { FlowActors } from './helpers/flow.js';
import { ARCHIVE, createIssue, getIssue, readyArticle, releaseIssue } from './helpers/archive.js';
import {
  MAX_ATTEMPTS,
  runReleaseSweep,
  startReleaseScheduler,
  stopReleaseScheduler,
} from '../src/jobs/release-scheduler.js';
import { lockIssue } from '../src/modules/archive/common.js';
import { releaseLockedIssue } from '../src/modules/archive/release.service.js';
import { sendPendingReleaseEmails } from '../src/modules/archive/release-email.service.js';
import { PaperStatusService } from '../src/modules/papers/paper-status.service.js';
import { FileStorageService } from '../src/modules/papers/file-storage.service.js';
import { emailService } from '../src/services/email/email.service.js';
import { stepUpAdmin } from './helpers/two-factor.js';

/** Scheduled release and the release e-mails, with an injected clock. */

let ctx: FlowActors;
let secondAdmin: TestUser;
let volume = 300;

const HOUR = 3_600_000;
const at = (offset: number) => () => new Date(Date.now() + offset);

/** An issue scheduled `hours` from now, with `articles` complete articles. */
const scheduled = async (hours: number, articles = 1, correspondingEmail?: string) => {
  const issueId = await createIssue(ctx.admin, ++volume, 1);
  const made = [];
  for (let i = 0; i < articles; i += 1) {
    made.push(
      await readyArticle(ctx, issueId, {
        title: `Scheduled Article ${volume} Number ${i + 1} For The Archive`,
        pages: [i * 10 + 1, i * 10 + 8],
        doi: `10.7777/sched.${volume}.${i}`,
      }),
    );
  }
  if (correspondingEmail) {
    await prisma.paperAuthor.updateMany({
      where: { paperId: made[0].paper.id, isCorresponding: true },
      data: { email: correspondingEmail, userId: null },
    });
  }
  const issue = await getIssue(ctx.admin, issueId);
  const res = await api()
    .post(`${ARCHIVE}/issues/${issueId}/schedule`)
    .set('Authorization', ctx.admin.auth)
    .send({
      expectedVersion: issue.version,
      scheduledReleaseAt: new Date(Date.now() + hours * HOUR).toISOString(),
    });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { issueId, articles: made };
};
const issueRow = (id: string) => prisma.issue.findUniqueOrThrow({ where: { id } });
const actions = async (entityId: string, action: string) =>
  prisma.auditLog.count({ where: { entityId, action } });
const releaseMails = () =>
  outbox.all().filter((m) => m.subject.startsWith('Your article is published in Volume'));

beforeAll(async () => {
  await resetDatabase();
  ctx = {
    admin: await createUser({ role: UserRole.ADMIN }),
    author: await createUser({ role: UserRole.AUTHOR, firstName: 'Ada', lastName: 'Lovelace' }),
    e1: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 500 }),
    e2: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 500 }),
  };
  secondAdmin = await createUser({ role: UserRole.ADMIN });
  await stepUpAdmin(ctx.admin);
});

beforeEach(() => outbox.clear());

afterEach(async () => {
  vi.restoreAllMocks();
  stopReleaseScheduler();
  // each test starts with nothing due
  await prisma.issue.updateMany({
    where: { status: 'SCHEDULED' },
    data: { status: 'OPEN', scheduledReleaseAt: null },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('the release sweep', () => {
  it('releases what is due, once, and leaves what is not', async () => {
    const due = await scheduled(1);
    const later = await scheduled(48);

    expect((await runReleaseSweep()).released).toEqual([]); // neither is due yet
    const first = await runReleaseSweep(at(2 * HOUR));
    expect(first.released).toEqual([due.issueId]);
    expect((await issueRow(due.issueId)).status).toBe('RELEASED');
    expect((await issueRow(later.issueId)).status).toBe('SCHEDULED');
    expect(
      (await prisma.paper.findUniqueOrThrow({ where: { id: due.articles[0].paper.id } })).status,
    ).toBe(PaperStatus.PUBLISHED);
    const row = await prisma.publication.findUniqueOrThrow({
      where: { id: due.articles[0].publicationId },
    });
    expect(row.publishedAt!.getTime()).toBe((await issueRow(due.issueId)).releasedAt!.getTime());
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: due.issueId, action: 'ISSUE_RELEASED' },
    });
    expect(audit).toMatchObject({ userId: null, userRole: 'SYSTEM' });
    expect(audit.details).toMatchObject({ automatic: true });

    const again = await runReleaseSweep(at(3 * HOUR));
    expect(again.released).toEqual([]);
    expect(await actions(due.issueId, 'ISSUE_RELEASED')).toBe(1);
    expect(releaseMails()).toHaveLength(1);
  });

  it('is safe when two instances run at the same moment: one release, one e-mail each', async () => {
    const issues = [await scheduled(1, 2), await scheduled(1, 1)];
    const [one, two] = await Promise.all([
      runReleaseSweep(at(2 * HOUR)),
      runReleaseSweep(at(2 * HOUR)),
    ]);
    expect([...one.released, ...two.released].sort()).toEqual(issues.map((i) => i.issueId).sort());
    expect([...one.errored, ...two.errored, ...one.failed, ...two.failed]).toEqual([]);
    for (const issue of issues) {
      expect(await actions(issue.issueId, 'ISSUE_RELEASED')).toBe(1);
      for (const article of issue.articles) {
        expect(await actions(article.publicationId, 'PUBLICATION_PUBLISHED')).toBe(1);
        expect(await actions(article.publicationId, 'ISSUE_RELEASE_EMAIL_SENT')).toBe(1);
      }
    }
    expect(releaseMails()).toHaveLength(3);
    expect(one.emails.sent + two.emails.sent).toBe(3);
  });

  it('lets only one of an editor and the sweep release an issue that is due', async () => {
    const due = await scheduled(1);
    const version = (await getIssue(ctx.admin, due.issueId)).version;
    const [sweep, manual] = await Promise.all([
      runReleaseSweep(at(2 * HOUR)),
      api()
        .post(`${ARCHIVE}/issues/${due.issueId}/release`)
        .set('Authorization', ctx.admin.auth)
        .send({ expectedVersion: version }),
    ]);
    expect(sweep.released.length + (manual.status === 200 ? 1 : 0)).toBe(1);
    expect(await actions(due.issueId, 'ISSUE_RELEASED')).toBe(1);
    expect(releaseMails()).toHaveLength(1);
  });

  it('runs the gate again: a failing issue goes back to open with the reason, admins are told, no retry', async () => {
    const broken = await scheduled(1);
    const publication = await prisma.publication.findUniqueOrThrow({
      where: { id: broken.articles[0].publicationId },
    });
    fs.rmSync(FileStorageService.getAbsolutePath(publication.cameraReadyFileKey!));

    const result = await runReleaseSweep(at(2 * HOUR));
    expect(result.failed).toEqual([broken.issueId]);
    const row = await issueRow(broken.issueId);
    expect(row).toMatchObject({ status: 'OPEN', scheduledReleaseAt: null, releasedAt: null });
    expect(row.releaseFailureReason).toContain('no camera-ready PDF');
    expect(row.releaseFailedAt).not.toBeNull();
    expect(
      (await prisma.publication.findUniqueOrThrow({ where: { id: publication.id } })).publishedAt,
    ).toBeNull();
    expect(await actions(broken.issueId, 'ISSUE_SCHEDULED_RELEASE_FAILED')).toBe(1);
    const notices = await prisma.notification.findMany({
      where: { type: 'ARCHIVE_UPDATE', actionUrl: `/admin/archive/issues/${broken.issueId}` },
    });
    expect(notices.map((n) => n.userId).sort()).toEqual([ctx.admin.id, secondAdmin.id].sort());
    expect((await getIssue(ctx.admin, broken.issueId)).releaseFailureReason).toContain('camera');

    expect((await runReleaseSweep(at(3 * HOUR))).failed).toEqual([]);
    expect(await actions(broken.issueId, 'ISSUE_SCHEDULED_RELEASE_FAILED')).toBe(1);
    expect(releaseMails()).toHaveLength(0);
  });

  it('retries an unexpected error a limited number of times, then gives up visibly', async () => {
    const unlucky = await scheduled(1);
    const healthy = await scheduled(1);
    const original = PaperStatusService.transition.bind(PaperStatusService);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(PaperStatusService, 'transition').mockImplementation(async (tx, paperId, to, ctx2) => {
      if (paperId === unlucky.articles[0].paper.id) throw new Error('disk on fire');
      return original(tx, paperId, to, ctx2);
    });
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
      const result = await runReleaseSweep(at(2 * HOUR));
      expect(result.errored, `attempt ${attempt}`).toEqual([unlucky.issueId]);
      expect((await issueRow(unlucky.issueId)).status).toBe('SCHEDULED');
      expect((await issueRow(unlucky.issueId)).releaseAttempts).toBe(attempt);
    }
    // the healthy issue was not held up by the failing one
    expect((await issueRow(healthy.issueId)).status).toBe('RELEASED');
    const last = await runReleaseSweep(at(2 * HOUR));
    expect(last.failed).toEqual([unlucky.issueId]);
    expect((await issueRow(unlucky.issueId)).releaseFailureReason).toContain('disk on fire');
    expect((await runReleaseSweep(at(2 * HOUR))).errored).toEqual([]);
  });

  it('catches up as soon as it starts', async () => {
    const overdue = await scheduled(1);
    const first = startReleaseScheduler({ enabled: true, intervalMs: HOUR, clock: at(5 * HOUR) });
    await first;
    expect((await issueRow(overdue.issueId)).status).toBe('RELEASED');
  });

  it('stays off unless enabled', async () => {
    const overdue = await scheduled(1);
    expect(startReleaseScheduler({ clock: at(5 * HOUR) })).toBeNull(); // tests: disabled by default
    expect((await issueRow(overdue.issueId)).status).toBe('SCHEDULED');
  });
});

describe('release e-mails', () => {
  it('go once to the corresponding author of each article, with the public link, and are recorded', async () => {
    const issue = await scheduled(1, 2, 'corresponding@elsewhere.example.test');
    await runReleaseSweep(at(2 * HOUR));
    await runReleaseSweep(at(3 * HOUR));
    await sendPendingReleaseEmails(issue.issueId);

    const mails = releaseMails();
    expect(mails.map((m) => m.to).sort()).toEqual(
      ['corresponding@elsewhere.example.test', ctx.author.email].sort(),
    );
    const first = mails.find((m) => m.to === 'corresponding@elsewhere.example.test')!;
    expect(first.text).toContain(
      `http://localhost:5173/archive/${issue.articles[0].publicationId}`,
    );
    expect(first.text).toContain('10.7777/sched');
    for (const article of issue.articles) {
      expect(await actions(article.publicationId, 'ISSUE_RELEASE_EMAIL_SENT')).toBe(1);
    }
    const rows = await prisma.releaseEmail.findMany({ where: { issueId: issue.issueId } });
    expect(rows.map((r) => r.status)).toEqual(['SENT', 'SENT']);
    expect((await getIssue(ctx.admin, issue.issueId)).releaseEmails).toEqual({
      sent: 2,
      pending: 0,
      failed: 0,
    });
    // in-app: the submitter is told once per article
    expect(
      await prisma.notification.count({
        where: {
          userId: ctx.author.id,
          actionUrl: `/archive/${issue.articles[1].publicationId}`,
        },
      }),
    ).toBe(1);
  });

  it('are also sent after "release now"', async () => {
    const issueId = await createIssue(ctx.admin, ++volume, 1);
    await readyArticle(ctx, issueId, { title: 'Released By Hand With E-mail', pages: [1, 2] });
    expect((await releaseIssue(ctx.admin, issueId)).status).toBe(200);
    expect(releaseMails()).toHaveLength(1);
  });

  it('never undo a release when they fail, and a failed one is not sent again', async () => {
    const issue = await scheduled(1);
    const send = vi
      .spyOn(emailService, 'sendMail')
      .mockRejectedValue(new Error('SMTP connection refused'));
    const result = await runReleaseSweep(at(2 * HOUR));
    expect(result.released).toEqual([issue.issueId]);
    expect(result.emails).toEqual({ sent: 0, failed: 1 });
    expect((await issueRow(issue.issueId)).status).toBe('RELEASED');
    const row = await prisma.releaseEmail.findFirstOrThrow({ where: { issueId: issue.issueId } });
    expect(row).toMatchObject({ status: 'FAILED', sentAt: null });
    expect(row.error).toContain('SMTP connection refused');
    expect(await actions(row.publicationId, 'ISSUE_RELEASE_EMAIL_FAILED')).toBe(1);
    const calls = send.mock.calls.length;
    send.mockRestore();
    await runReleaseSweep(at(3 * HOUR));
    expect(releaseMails()).toHaveLength(0);
    expect(calls).toBe(1);
  });

  it('queued but unsent when the process stops are sent by the next run, exactly once', async () => {
    const issue = await scheduled(1);
    // release WITHOUT the delivery step: what a crash right after the commit leaves behind
    await prisma.$transaction(async (tx) => {
      const locked = await lockIssue(tx, issue.issueId);
      await releaseLockedIssue(tx, locked, { id: null, role: 'SYSTEM' }, new Date());
    });
    expect(releaseMails()).toHaveLength(0);
    await Promise.all([sendPendingReleaseEmails(), sendPendingReleaseEmails()]);
    await runReleaseSweep();
    expect(releaseMails()).toHaveLength(1);
  });

  it('are not sent for a retracted article', async () => {
    const issueId = await createIssue(ctx.admin, ++volume, 1);
    const article = await readyArticle(ctx, issueId, {
      title: 'Retracted Before Release Mail',
      pages: [1, 2],
    });
    await prisma.$transaction(async (tx) => {
      const locked = await lockIssue(tx, issueId);
      await releaseLockedIssue(tx, locked, { id: null, role: 'SYSTEM' }, new Date());
    });
    await api()
      .post(`/api/v1/admin/publications/${article.publicationId}/unpublish`)
      .set('Authorization', ctx.admin.auth)
      .send({ unpublishReason: 'Withdrawn at once because of a serious error.' });
    await sendPendingReleaseEmails();
    expect(releaseMails()).toHaveLength(0);
  });
});
