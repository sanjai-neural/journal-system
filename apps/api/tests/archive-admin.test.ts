import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import { acceptedPaper, reviewedPaper, type FlowActors } from './helpers/flow.js';
import { pdfWithPages, samplePdf } from './helpers/files.js';
import {
  ARCHIVE,
  createIssue,
  ensureVolume,
  getIssue,
  readyArticle,
  releaseIssue,
  uploadCameraReady,
} from './helpers/archive.js';
import { FileStorageService } from '../src/modules/papers/file-storage.service.js';

/** The editors' side of the archive, through the real admin routes and a real database. */

let ctx: FlowActors;
let volumeNumber = 100;
const nextVolume = () => ++volumeNumber;

const send = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string, body?: object) => {
  const req = api()[method](url).set('Authorization', ctx.admin.auth);
  return body ? req.send(body) : req;
};
const code = (res: { body: { error?: { code: string } } }) => res.body.error?.code;
const issueAction = async (id: string, action: string, body: object = {}) => {
  const issue = await getIssue(ctx.admin, id);
  return send('post', `${ARCHIVE}/issues/${id}/${action}`, {
    expectedVersion: issue.version,
    ...body,
  });
};
const actionsFor = async (entityId: string) =>
  (await prisma.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: 'asc' } })).map(
    (a) => a.action,
  );
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();

beforeAll(async () => {
  await resetDatabase();
  ctx = {
    admin: await createUser({ role: UserRole.ADMIN }),
    author: await createUser({ role: UserRole.AUTHOR, firstName: 'Ada', lastName: 'Lovelace' }),
    e1: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 500 }),
    e2: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 500 }),
  };
  await stepUpAdmin(ctx.admin);
});

afterAll(async () => {
  await prisma.$disconnect();
});

// --------------------------------------------------------------------------------------------------------------
describe('access', () => {
  it('refuses authors, evaluators and anonymous callers, and changes nothing', async () => {
    const others: Array<[TestUser | null, number]> = [
      [ctx.author, 403],
      [ctx.e1, 403],
      [null, 401],
    ];
    for (const [who, status] of others) {
      for (const [method, url, body] of [
        ['get', `${ARCHIVE}/settings`, undefined],
        ['put', `${ARCHIVE}/settings`, { expectedVersion: 1, journalName: 'Hijacked' }],
        ['get', `${ARCHIVE}/unassigned`, undefined],
        ['post', `${ARCHIVE}/volumes`, { number: 1, year: 2026 }],
        ['get', `${ARCHIVE}/issues`, undefined],
      ] as const) {
        let req = api()[method](url).set('X-Requested-With', 'XMLHttpRequest');
        if (who) req = req.set('Authorization', who.auth);
        const res = await (body ? req.send(body) : req);
        expect(res.status, `${method} ${url}`).toBe(status);
      }
    }
    expect(await prisma.volume.count()).toBe(0);
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('journal details', () => {
  const details = {
    journalName: 'Journal of Careful Results',
    shortName: 'JCR',
    printIssn: '0378-5955',
    onlineIssn: '1050-124x',
    publisher: 'Example Society Press',
    doiPrefix: '10.12345',
    publicationFrequency: 'QUARTERLY',
    issuesPerVolumeHint: 4,
    licenseName: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    contactEmail: 'office@example.org',
  };

  it('is the default journal row, seeded by the multi-journal migration (AGENTS.md §3.6)', async () => {
    const [one, two] = await Promise.all([
      send('get', `${ARCHIVE}/settings`),
      send('get', `${ARCHIVE}/settings`),
    ]);
    expect([one.status, two.status]).toEqual([200, 200]);
    expect(one.body.data).toMatchObject({ version: 1, printIssn: null, isDefault: true });
    expect(await prisma.journal.count()).toBe(1);
  });

  it('saves valid details (ISSN normalised), audits the change and refuses a stale save', async () => {
    const saved = await send('put', `${ARCHIVE}/settings`, { expectedVersion: 1, ...details });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.data).toMatchObject({ ...details, onlineIssn: '1050-124X', version: 2 });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'JOURNAL_SETTINGS_UPDATED' },
    });
    expect(audit.details).toMatchObject({ changes: { shortName: { from: 'JRN', to: 'JCR' } } });

    const stale = await send('put', `${ARCHIVE}/settings`, {
      expectedVersion: 1,
      ...details,
      shortName: 'OLD',
    });
    expect(stale.status).toBe(409);
    expect(code(stale)).toBe('STALE_VERSION');
    expect((await prisma.journal.findUniqueOrThrow({ where: { slug: 'journal' } })).shortName).toBe(
      'JCR',
    );
  });

  it.each([
    ['an ISSN with a wrong check digit', { printIssn: '0378-5954' }],
    ['an ISSN without the hyphen', { onlineIssn: '03785955' }],
    ['a DOI prefix without 10.', { doiPrefix: '11.1234' }],
    ['a full DOI as the prefix', { doiPrefix: '10.1234/abc' }],
    ['an unknown frequency', { publicationFrequency: 'WEEKLY' }],
    ['a licence link that is not https', { licenseUrl: 'http://example.org/licence' }],
    ['a bad contact address', { contactEmail: 'office' }],
    ['no journal name', { journalName: '' }],
    ['an extra field', { secretKey: 'x' }],
  ])('refuses %s', async (_name, patch) => {
    const res = await send('put', `${ARCHIVE}/settings`, {
      expectedVersion: 2,
      ...details,
      ...patch,
    });
    expect(res.status).toBe(400);
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('volumes and issues: create, change, delete', () => {
  it('keeps volume and issue numbers unique and refuses stale changes', async () => {
    const number = nextVolume();
    const volumeId = await ensureVolume(ctx.admin, number);
    const twin = await send('post', `${ARCHIVE}/volumes`, { number, year: 2027 });
    expect([twin.status, code(twin)]).toEqual([409, 'VOLUME_NUMBER_TAKEN']);

    const renamed = await send('patch', `${ARCHIVE}/volumes/${volumeId}`, {
      expectedVersion: 1,
      title: 'Collected Works',
    });
    expect(renamed.body.data).toMatchObject({ title: 'Collected Works', version: 2 });
    const stale = await send('patch', `${ARCHIVE}/volumes/${volumeId}`, {
      expectedVersion: 1,
      title: 'Lost update',
    });
    expect([stale.status, code(stale)]).toEqual([409, 'STALE_VERSION']);

    const issueId = await createIssue(ctx.admin, number, 1);
    const clash = await send('post', `${ARCHIVE}/issues`, { volumeId, number: 1 });
    expect([clash.status, code(clash)]).toEqual([409, 'ISSUE_NUMBER_TAKEN']);
    const staleIssue = await send('patch', `${ARCHIVE}/issues/${issueId}`, {
      expectedVersion: 1,
      title: 'x',
    });
    expect([staleIssue.status, code(staleIssue)]).toEqual([409, 'STALE_VERSION']);
    for (const action of ['open', 'schedule', 'unschedule', 'release', 'close']) {
      const res = await send('post', `${ARCHIVE}/issues/${issueId}/${action}`, {
        expectedVersion: 999,
        ...(action === 'schedule' ? { scheduledReleaseAt: tomorrow() } : {}),
      });
      expect(code(res), action).toBe('STALE_VERSION');
    }
    const staleDelete = await send('delete', `${ARCHIVE}/issues/${issueId}?expectedVersion=1`);
    expect(code(staleDelete)).toBe('STALE_VERSION');
  });

  it('deletes only what is empty, and closes an unreleased issue only when empty', async () => {
    const number = nextVolume();
    const volumeId = await ensureVolume(ctx.admin, number);
    const issueId = await createIssue(ctx.admin, number, 1);
    const full = await send('delete', `${ARCHIVE}/volumes/${volumeId}?expectedVersion=1`);
    expect([full.status, code(full)]).toEqual([409, 'VOLUME_NOT_EMPTY']);

    const { publicationId } = await readyArticle(ctx, issueId, {
      title: 'An Article That Pins Its Issue',
    });
    let issue = await getIssue(ctx.admin, issueId);
    const deleteFull = await send(
      'delete',
      `${ARCHIVE}/issues/${issueId}?expectedVersion=${issue.version}`,
    );
    expect(code(deleteFull)).toBe('ISSUE_NOT_EMPTY');
    expect(code(await issueAction(issueId, 'close'))).toBe('ISSUE_NOT_EMPTY');

    issue = await getIssue(ctx.admin, issueId);
    const removed = await send(
      'delete',
      `${ARCHIVE}/issues/${issueId}/articles/${publicationId}?expectedVersion=${issue.version}`,
    );
    expect(removed.status).toBe(200);
    const gone = await send(
      'delete',
      `${ARCHIVE}/issues/${issueId}?expectedVersion=${removed.body.data.version}`,
    );
    expect(gone.status).toBe(200);
    expect((await send('delete', `${ARCHIVE}/volumes/${volumeId}?expectedVersion=1`)).status).toBe(
      200,
    );
    expect(await actionsFor(issueId)).toEqual(
      expect.arrayContaining([
        'ISSUE_CREATED',
        'ISSUE_OPENED',
        'ISSUE_ARTICLE_ADDED',
        'ISSUE_ARTICLE_REMOVED',
        'ISSUE_DELETED',
      ]),
    );
    expect(await actionsFor(volumeId)).toEqual(['VOLUME_CREATED', 'VOLUME_DELETED']);

    const empty = await createIssue(ctx.admin, nextVolume(), 1);
    const closed = await issueAction(empty, 'close');
    expect(closed.body.data).toMatchObject({ status: 'CLOSED', releasedAt: null });
    // closed for good: not reopened, not edited, not released
    expect(code(await issueAction(empty, 'open'))).toBe('ISSUE_STATE_CONFLICT');
    expect(code(await issueAction(empty, 'release'))).toBe('RELEASE_BLOCKED');
  });

  it('opens a draft once, and a closed volume refuses new issues and releases', async () => {
    const number = nextVolume();
    const draft = await createIssue(ctx.admin, number, 1, {}, { open: false });
    expect(code(await issueAction(draft, 'unschedule'))).toBe('ISSUE_STATE_CONFLICT');
    expect((await issueAction(draft, 'open')).body.data.status).toBe('OPEN');
    expect(code(await issueAction(draft, 'open'))).toBe('ISSUE_STATE_CONFLICT');
    await readyArticle(ctx, draft, { title: 'Trapped In A Closed Volume', pages: [1, 3] });

    const volume = (await send('get', `${ARCHIVE}/volumes`)).body.data.find(
      (v: { number: number }) => v.number === number,
    );
    const closed = await send('post', `${ARCHIVE}/volumes/${volume.id}/close`, {
      expectedVersion: volume.version,
    });
    expect(closed.body.data.status).toBe('CLOSED');
    const blocked = await releaseIssue(ctx.admin, draft);
    expect([blocked.status, code(blocked)]).toEqual([409, 'RELEASE_BLOCKED']);
    expect(blocked.body.error.details.map((d: { field: string }) => d.field)).toEqual([
      'VOLUME_CLOSED',
    ]);
    const another = await send('post', `${ARCHIVE}/issues`, { volumeId: volume.id, number: 2 });
    expect(code(another)).toBe('VOLUME_STATE_CONFLICT');
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('issue contents', () => {
  let issueId: string;
  let ids: string[];

  beforeAll(async () => {
    issueId = await createIssue(ctx.admin, nextVolume(), 1);
  });

  it('adds an accepted paper by moving it into production, and lists who is waiting', async () => {
    const accepted = await acceptedPaper(ctx, { title: 'Accepted And Waiting For A Home' });
    const early = await reviewedPaper(ctx, { title: 'Still Waiting For A Decision' });
    const waiting = (await send('get', `${ARCHIVE}/unassigned`)).body.data;
    expect(waiting.map((p: { paperId: string }) => p.paperId)).toContain(accepted.id);
    expect(waiting.map((p: { paperId: string }) => p.paperId)).not.toContain(early.paper.id);

    const refused = await send('post', `${ARCHIVE}/issues/${issueId}/articles`, {
      expectedVersion: (await getIssue(ctx.admin, issueId)).version,
      paperId: early.paper.id,
    });
    expect([refused.status, code(refused)]).toEqual([409, 'PUBLICATION_GATE_VIOLATION']);

    ids = [];
    for (const paper of [
      accepted,
      await acceptedPaper(ctx, { title: 'Second Article Of The Contents Test' }),
      await acceptedPaper(ctx, { title: 'Third Article Of The Contents Test' }),
    ]) {
      const issue = await getIssue(ctx.admin, issueId);
      const added = await send('post', `${ARCHIVE}/issues/${issueId}/articles`, {
        expectedVersion: issue.version,
        paperId: paper.id,
      });
      expect(added.status, JSON.stringify(added.body)).toBe(200);
      expect(added.body.data.version).toBe(issue.version + 1);
      ids = added.body.data.articles.map((a: { publicationId: string }) => a.publicationId);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.IN_PRODUCTION,
      );
    }
    const detail = await getIssue(ctx.admin, issueId);
    expect(detail.articles.map((a: { position: number }) => a.position)).toEqual([1, 2, 3]);
    expect(
      (await send('get', `${ARCHIVE}/unassigned`)).body.data.map(
        (p: { paperId: string }) => p.paperId,
      ),
    ).not.toContain(accepted.id);

    const twice = await send('post', `${ARCHIVE}/issues/${issueId}/articles`, {
      expectedVersion: detail.version,
      paperId: accepted.id,
    });
    expect(code(twice)).toBe('ARTICLE_ALREADY_ASSIGNED');
  });

  it('reorders with the complete list only, refusing a stale version and a wrong list', async () => {
    const before = await getIssue(ctx.admin, issueId);
    const wanted = [ids[2], ids[0], ids[1]];
    const done = await send('put', `${ARCHIVE}/issues/${issueId}/order`, {
      expectedVersion: before.version,
      publicationIds: wanted,
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.data.articles.map((a: { publicationId: string }) => a.publicationId)).toEqual(
      wanted,
    );
    const stale = await send('put', `${ARCHIVE}/issues/${issueId}/order`, {
      expectedVersion: before.version,
      publicationIds: ids,
    });
    expect([stale.status, code(stale)]).toEqual([409, 'STALE_VERSION']);
    for (const wrong of [
      [ids[0], ids[1]],
      [ids[0], ids[0], ids[1]],
      [ids[0], ids[1], '00000000-0000-4000-8000-000000000001'],
    ]) {
      const res = await send('put', `${ARCHIVE}/issues/${issueId}/order`, {
        expectedVersion: done.body.data.version,
        publicationIds: wrong,
      });
      expect(code(res)).toBe('ORDER_MISMATCH');
    }
    expect(
      (await getIssue(ctx.admin, issueId)).articles.map(
        (a: { publicationId: string }) => a.publicationId,
      ),
    ).toEqual(wanted);
    ids = wanted;
  });

  it('computes page ranges from each PDF, shows overlaps, and changes nothing until applied', async () => {
    for (const [index, pages] of [5, 2, 9].entries()) {
      await uploadCameraReady(ctx.admin, ids[index], await pdfWithPages(pages));
    }
    // overlapping ranges typed by hand are reported, not fixed
    for (const [id, range] of [
      [ids[0], { startPage: 1, endPage: 10 }],
      [ids[1], { startPage: 10, endPage: 12 }],
    ] as const) {
      expect((await send('patch', `/api/v1/admin/publications/${id}`, range)).status).toBe(200);
    }
    const preview = await send('post', `${ARCHIVE}/issues/${issueId}/page-ranges/preview`, {
      firstPage: 41,
    });
    expect(preview.body.data.currentOverlaps).toHaveLength(1);
    expect(preview.body.data.canApply).toBe(true);
    expect(preview.body.data.rows.map((r: { proposed: unknown }) => r.proposed)).toEqual([
      { startPage: 41, endPage: 45 },
      { startPage: 46, endPage: 47 },
      { startPage: 48, endPage: 56 },
    ]);
    let detail = await getIssue(ctx.admin, issueId);
    expect(detail.articles[0]).toMatchObject({ startPage: 1, endPage: 10 });
    expect(detail.blockers.map((b: { code: string }) => b.code)).toEqual(
      expect.arrayContaining(['OVERLAPPING_PAGES', 'MISSING_PAGE_RANGE']),
    );

    const applied = await send('post', `${ARCHIVE}/issues/${issueId}/page-ranges/apply`, {
      expectedVersion: detail.version,
      firstPage: 41,
    });
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    detail = applied.body.data;
    expect(detail.articles.map((a: { startPage: number }) => a.startPage)).toEqual([41, 46, 48]);
    expect(detail.blockers).toEqual([]);
    expect(await actionsFor(issueId)).toContain('ISSUE_PAGES_RECOMPUTED');

    // a PDF whose pages cannot be counted stops the computation, and says which article
    await uploadCameraReady(ctx.admin, ids[1], Buffer.from('%PDF-1.7 damaged'));
    const broken = await send('post', `${ARCHIVE}/issues/${issueId}/page-ranges/apply`, {
      expectedVersion: (await getIssue(ctx.admin, issueId)).version,
      firstPage: 1,
    });
    expect([broken.status, code(broken)]).toEqual([409, 'PAGE_COUNT_UNKNOWN']);
    expect((await getIssue(ctx.admin, issueId)).articles[0].startPage).toBe(41);
    await uploadCameraReady(ctx.admin, ids[1], await pdfWithPages(2));
  });

  it('locks a scheduled issue, and unscheduling unlocks it', async () => {
    const past = await issueAction(issueId, 'schedule', {
      scheduledReleaseAt: new Date(Date.now() - 1000).toISOString(),
    });
    expect(past.status).toBe(400);
    const scheduled = await issueAction(issueId, 'schedule', { scheduledReleaseAt: tomorrow() });
    expect(scheduled.status, JSON.stringify(scheduled.body)).toBe(200);
    expect(scheduled.body.data).toMatchObject({ status: 'SCHEDULED', contentsEditable: false });
    const version = scheduled.body.data.version;

    const attempts = [
      send('put', `${ARCHIVE}/issues/${issueId}/order`, {
        expectedVersion: version,
        publicationIds: [...ids].reverse(),
      }),
      send('delete', `${ARCHIVE}/issues/${issueId}/articles/${ids[0]}?expectedVersion=${version}`),
      send('post', `${ARCHIVE}/issues/${issueId}/page-ranges/apply`, {
        expectedVersion: version,
        firstPage: 1,
      }),
      send('patch', `/api/v1/admin/publications/${ids[0]}`, { endPage: 99 }),
      api()
        .put(`/api/v1/admin/publications/${ids[0]}/camera-ready`)
        .set('Authorization', ctx.admin.auth)
        .attach('cameraReadyPdf', await samplePdf('swap'), 'swap.pdf'),
    ];
    for (const attempt of attempts) {
      const res = await attempt;
      expect([res.status, code(res)]).toEqual([409, 'ISSUE_STATE_CONFLICT']);
    }
    expect(code(await issueAction(issueId, 'close'))).toBe('ISSUE_STATE_CONFLICT');
    expect((await issueAction(issueId, 'unschedule')).body.data).toMatchObject({
      status: 'OPEN',
      scheduledReleaseAt: null,
      contentsEditable: true,
    });
  });

  it('refuses to schedule or release while the gate says no, with every reason', async () => {
    const bare = await createIssue(ctx.admin, nextVolume(), 1);
    for (const attempt of [
      issueAction(bare, 'schedule', { scheduledReleaseAt: tomorrow() }),
      issueAction(bare, 'release'),
    ]) {
      const res = await attempt;
      expect([res.status, code(res)]).toEqual([409, 'RELEASE_BLOCKED']);
      expect(res.body.error.details[0].field).toBe('NO_ARTICLES');
    }
    await readyArticle(ctx, bare, { title: 'Not Ready In Two Ways', pdf: null });
    const res = await releaseIssue(ctx.admin, bare);
    expect(res.body.error.details.map((d: { field: string }) => d.field)).toEqual([
      'MISSING_CAMERA_READY',
      'MISSING_PAGE_RANGE',
    ]);
    // a file that has vanished from storage counts as missing
    await readyArticle(ctx, await createIssue(ctx.admin, nextVolume(), 1), {
      title: 'Its File Disappears From Storage',
      pages: [1, 2],
    });
    const last = await prisma.publication.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    fs.rmSync(FileStorageService.getAbsolutePath(last.cameraReadyFileKey!));
    const missing = await releaseIssue(ctx.admin, last.issueId!);
    expect(missing.body.error.details.map((d: { field: string }) => d.field)).toEqual([
      'MISSING_CAMERA_READY',
    ]);
    expect(await prisma.publication.count({ where: { publishedAt: { not: null } } })).toBe(0);
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('release', () => {
  it('publishes every article in one step, keeps an Online First date, and is then fixed', async () => {
    const volume = nextVolume();
    const issueId = await createIssue(ctx.admin, volume, 3);
    const first = await readyArticle(ctx, issueId, {
      title: 'Released With Its Issue',
      pages: [1, 4],
    });
    // an article published Online First beforehand, then assigned to the issue
    const early = await acceptedPaper(ctx, { title: 'Online First Before Its Issue Existed' });
    const created = await send('post', '/api/v1/admin/publications', { paperId: early.id });
    const earlyId = created.body.data.publicationId as string;
    const online = await api()
      .post(`/api/v1/admin/publications/${earlyId}/publish-online-first`)
      .set('Authorization', ctx.admin.auth)
      .attach('cameraReadyPdf', await samplePdf('online-first'), 'of.pdf');
    expect(online.status, JSON.stringify(online.body)).toBe(200);
    expect(online.body.data.isOnlineFirst).toBe(true);
    const firstPublishedAt = online.body.data.publishedAt as string;

    const assigned = await send('post', `/api/v1/admin/publications/${earlyId}/assign-issue`, {
      issueId,
      expectedVersion: (await getIssue(ctx.admin, issueId)).version,
    });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect(assigned.body.data).toMatchObject({ issueId, orderInIssue: 2, isPublic: true });
    // its pages are set by recomputing while the issue is still editable
    const issue = await getIssue(ctx.admin, issueId);
    const paged = await send('post', `${ARCHIVE}/issues/${issueId}/page-ranges/apply`, {
      expectedVersion: issue.version,
      firstPage: 1,
    });
    expect(paged.status, JSON.stringify(paged.body)).toBe(200);

    const released = await releaseIssue(ctx.admin, issueId);
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    expect(released.body.data).toMatchObject({ status: 'RELEASED', blockers: [] });
    const rows = await prisma.publication.findMany({
      where: { issueId },
      orderBy: { orderInIssue: 'asc' },
      include: { paper: { select: { status: true } } },
    });
    expect(rows.map((r) => r.paper.status)).toEqual(['PUBLISHED', 'PUBLISHED']);
    expect(rows[0].publishedAt!.toISOString()).toBe(released.body.data.releasedAt);
    expect(rows[1].publishedAt!.toISOString()).toBe(firstPublishedAt);
    expect(await actionsFor(issueId)).toContain('ISSUE_RELEASED');
    expect(await actionsFor(first.publicationId)).toContain('PUBLICATION_PUBLISHED');
    expect(await actionsFor(first.paper.id)).toContain('PAPER_STATUS_CHANGED');

    // the released issue is fixed
    const version = released.body.data.version;
    for (const attempt of [
      send('put', `${ARCHIVE}/issues/${issueId}/order`, {
        expectedVersion: version,
        publicationIds: [earlyId, first.publicationId],
      }),
      send(
        'delete',
        `${ARCHIVE}/issues/${issueId}/articles/${first.publicationId}?expectedVersion=${version}`,
      ),
      send('delete', `${ARCHIVE}/issues/${issueId}?expectedVersion=${version}`),
      send('patch', `${ARCHIVE}/issues/${issueId}`, { expectedVersion: version, number: 9 }),
      send('post', `${ARCHIVE}/issues/${issueId}/unschedule`, { expectedVersion: version }),
    ]) {
      expect((await attempt).status).toBe(409);
    }
    const volumeRow = await prisma.volume.findFirstOrThrow({ where: { number: volume } });
    const renumber = await send('patch', `${ARCHIVE}/volumes/${volumeRow.id}`, {
      expectedVersion: volumeRow.version,
      number: 999,
    });
    expect(code(renumber)).toBe('VOLUME_STATE_CONFLICT');

    // retraction keeps the slot; closing a released issue is allowed
    const retracted = await send(
      'post',
      `/api/v1/admin/publications/${first.publicationId}/unpublish`,
      { unpublishReason: 'The data behind the main result could not be reproduced.' },
    );
    expect(retracted.status).toBe(200);
    const after = await getIssue(ctx.admin, issueId);
    expect(after.articles[0]).toMatchObject({ isRetracted: true, position: 1 });
    expect((await issueAction(issueId, 'close')).body.data.status).toBe('CLOSED');
  });

  it('publishes a late article into a released issue only through the ordinary publish step', async () => {
    // the legacy case the backfill produces: a released issue that still holds an article in production
    const issueId = await createIssue(ctx.admin, nextVolume(), 1);
    await readyArticle(ctx, issueId, { title: 'Published When The Issue Came Out', pages: [1, 2] });
    const late = await readyArticle(ctx, issueId, {
      title: 'Joined Later In Production',
      pages: [3, 4],
      pdf: null,
    });
    await prisma.issue.update({
      where: { id: issueId },
      data: { status: 'RELEASED', releasedAt: new Date() },
    });
    const published = await api()
      .post(`/api/v1/admin/publications/${late.publicationId}/publish`)
      .set('Authorization', ctx.admin.auth)
      .attach('cameraReadyPdf', await samplePdf('late'), 'late.pdf');
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect(published.body.data.isOnlineFirst).toBe(false);
    // and nothing new can be put into it
    const newPaper = await acceptedPaper(ctx, { title: 'Too Late To Join A Released Issue' });
    const add = await send('post', `${ARCHIVE}/issues/${issueId}/articles`, {
      expectedVersion: (await getIssue(ctx.admin, issueId)).version,
      paperId: newPaper.id,
    });
    expect(code(add)).toBe('ISSUE_STATE_CONFLICT');
    expect(await prisma.publication.count({ where: { paperId: newPaper.id } })).toBe(0);
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('two editors at once', () => {
  it('releases an issue exactly once', async () => {
    const issueId = await createIssue(ctx.admin, nextVolume(), 1);
    const { publicationId } = await readyArticle(ctx, issueId, {
      title: 'Released By Two Editors At Once',
      pages: [1, 2],
    });
    const version = (await getIssue(ctx.admin, issueId)).version;
    const attempts = await Promise.all(
      [1, 2].map(() =>
        send('post', `${ARCHIVE}/issues/${issueId}/release`, { expectedVersion: version }),
      ),
    );
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(code(attempts.find((r) => r.status === 409)!)).toBe('STALE_VERSION');
    for (const action of ['ISSUE_RELEASED']) {
      expect((await actionsFor(issueId)).filter((a) => a === action)).toHaveLength(1);
    }
    expect(
      (await actionsFor(publicationId)).filter((a) => a === 'PUBLICATION_PUBLISHED'),
    ).toHaveLength(1);
  });

  it('applies one of two reorders made from the same view', async () => {
    const issueId = await createIssue(ctx.admin, nextVolume(), 1);
    const a = await readyArticle(ctx, issueId, { title: 'Reorder Race Article A', pdf: null });
    const b = await readyArticle(ctx, issueId, { title: 'Reorder Race Article B', pdf: null });
    const c = await readyArticle(ctx, issueId, { title: 'Reorder Race Article C', pdf: null });
    const version = (await getIssue(ctx.admin, issueId)).version;
    const orders = [
      [b.publicationId, a.publicationId, c.publicationId],
      [c.publicationId, b.publicationId, a.publicationId],
    ];
    const results = await Promise.all(
      orders.map((publicationIds) =>
        send('put', `${ARCHIVE}/issues/${issueId}/order`, {
          expectedVersion: version,
          publicationIds,
        }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = orders[results.findIndex((r) => r.status === 200)];
    expect(
      (await getIssue(ctx.admin, issueId)).articles.map(
        (x: { publicationId: string }) => x.publicationId,
      ),
    ).toEqual(winner);
  });

  it('puts a paper into only one of two issues, whether it was accepted or already in production', async () => {
    for (const inProduction of [false, true]) {
      const issues = [
        await createIssue(ctx.admin, nextVolume(), 1),
        await createIssue(ctx.admin, nextVolume(), 1),
      ];
      const paper = await acceptedPaper(ctx, {
        title: `Wanted By Two Issues ${inProduction ? 'In Production' : 'As Accepted'}`,
      });
      if (inProduction) {
        await send('post', '/api/v1/admin/publications', { paperId: paper.id });
      }
      const results = await Promise.all(
        issues.map((id) =>
          send('post', `${ARCHIVE}/issues/${id}/articles`, {
            expectedVersion: 2,
            paperId: paper.id,
          }),
        ),
      );
      expect(results.map((r) => r.status).sort(), String(inProduction)).toEqual([200, 409]);
      expect(code(results.find((r) => r.status === 409)!)).toBe('ARTICLE_ALREADY_ASSIGNED');
      const row = await prisma.publication.findUniqueOrThrow({ where: { paperId: paper.id } });
      expect(row.issueId).toBe(issues[results.findIndex((r) => r.status === 200)]);
    }
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('cover images', () => {
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWMjWwAAAABJRU5ErkJggg==',
    'base64',
  );

  it('stores only real PNG or JPEG files, privately, and replaces and removes them', async () => {
    const issueId = await createIssue(ctx.admin, nextVolume(), 1);
    const put = (buffer: Buffer, name: string, version: number) =>
      api()
        .put(`${ARCHIVE}/issues/${issueId}/cover?expectedVersion=${version}`)
        .set('Authorization', ctx.admin.auth)
        .attach('cover', buffer, name);
    for (const [buffer, name] of [
      [Buffer.from('<svg onload="alert(1)"/>'), 'cover.png'],
      [await samplePdf('not an image'), 'cover.jpg'],
    ] as const) {
      const res = await put(buffer, name, 2);
      expect([res.status, code(res)]).toEqual([400, 'INVALID_FILE_TYPE']);
    }
    const saved = await put(PNG, '../../escape.png', 2);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.data.hasCover).toBe(true);
    const stored = (await prisma.issue.findUniqueOrThrow({ where: { id: issueId } }))
      .coverImageKey!;
    expect(stored).toMatch(/^covers\/[0-9a-f-]{36}\/cover-[0-9a-f-]{36}\.png$/);
    expect(JSON.stringify(saved.body)).not.toContain(stored);
    expect((await put(PNG, 'again.png', 2)).body.error.code).toBe('STALE_VERSION');

    const removed = await send('delete', `${ARCHIVE}/issues/${issueId}/cover?expectedVersion=3`);
    expect(removed.body.data.hasCover).toBe(false);
    expect(fs.existsSync(FileStorageService.getAbsolutePath(stored))).toBe(false);
    expect(await actionsFor(issueId)).toEqual(
      expect.arrayContaining(['ISSUE_COVER_UPDATED', 'ISSUE_COVER_REMOVED']),
    );
  });
});

// --------------------------------------------------------------------------------------------------------------
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWMjWwAAAABJRU5ErkJggg==',
  'base64',
);
const volumeByNumber = async (number: number) =>
  (await send('get', `${ARCHIVE}/volumes`)).body.data.find(
    (v: { number: number }) => v.number === number,
  );

describe('changes made from an old view', () => {
  it('are all refused with STALE_VERSION, and change nothing', async () => {
    const number = nextVolume();
    const issueId = await createIssue(ctx.admin, number, 1);
    const first = await readyArticle(ctx, issueId, { title: 'Seen From An Old View, Part One' });
    const second = await readyArticle(ctx, issueId, { title: 'Seen From An Old View, Part Two' });
    const loose = await acceptedPaper(ctx, { title: 'Still Waiting For Its Issue' });
    const volume = await volumeByNumber(number);
    const snapshot = async () => ({
      volume: await prisma.volume.findUniqueOrThrow({ where: { id: volume.id } }),
      issue: await prisma.issue.findUniqueOrThrow({ where: { id: issueId } }),
      articles: await prisma.publication.findMany({
        where: { issueId },
        orderBy: { orderInIssue: 'asc' },
      }),
      waiting: await prisma.paper.findUniqueOrThrow({ where: { id: loose.id } }),
      audits: await prisma.auditLog.count(),
    });
    const before = await snapshot();
    const old = 999;
    const base = `${ARCHIVE}/issues/${issueId}`;
    const attempts: Array<[string, () => PromiseLike<{ status: number; body: never }>]> = [
      [
        'volume edit',
        () =>
          send('patch', `${ARCHIVE}/volumes/${volume.id}`, { expectedVersion: old, title: 'no' }),
      ],
      [
        'volume close',
        () => send('post', `${ARCHIVE}/volumes/${volume.id}/close`, { expectedVersion: old }),
      ],
      [
        'volume delete',
        () => send('delete', `${ARCHIVE}/volumes/${volume.id}?expectedVersion=${old}`),
      ],
      ['issue edit', () => send('patch', base, { expectedVersion: old, title: 'no' })],
      ['issue delete', () => send('delete', `${base}?expectedVersion=${old}`)],
      ...['open', 'unschedule', 'close', 'release'].map((action): (typeof attempts)[number] => [
        action,
        () => send('post', `${base}/${action}`, { expectedVersion: old }),
      ]),
      [
        'schedule',
        () =>
          send('post', `${base}/schedule`, {
            expectedVersion: old,
            scheduledReleaseAt: tomorrow(),
          }),
      ],
      [
        'add article',
        () => send('post', `${base}/articles`, { expectedVersion: old, paperId: loose.id }),
      ],
      [
        'remove article',
        () => send('delete', `${base}/articles/${first.publicationId}?expectedVersion=${old}`),
      ],
      [
        'reorder',
        () =>
          send('put', `${base}/order`, {
            expectedVersion: old,
            publicationIds: [second.publicationId, first.publicationId],
          }),
      ],
      [
        'apply page ranges',
        () => send('post', `${base}/page-ranges/apply`, { expectedVersion: old, firstPage: 1 }),
      ],
      [
        'cover upload',
        () =>
          api()
            .put(`${base}/cover?expectedVersion=${old}`)
            .set('Authorization', ctx.admin.auth)
            .attach('cover', PIXEL, 'cover.png'),
      ],
      ['cover removal', () => send('delete', `${base}/cover?expectedVersion=${old}`)],
      [
        'article metadata',
        () =>
          send('patch', `/api/v1/admin/publications/${first.publicationId}`, {
            expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
            articleNumber: 'stale',
          }),
      ],
    ];
    for (const [what, attempt] of attempts) {
      const res = await attempt();
      expect([res.status, code(res)], what).toEqual([409, 'STALE_VERSION']);
    }
    expect(await snapshot()).toEqual(before);
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('audit trail', () => {
  it('records every state change of the archive, with the editor who made it', async () => {
    const ok = async (request: PromiseLike<{ status: number; body: unknown }>, what: string) => {
      const res = await request;
      expect([200, 201], `${what}: ${JSON.stringify(res.body)}`).toContain(res.status);
      return (res.body as { data: Record<string, never> }).data;
    };
    /** Every (action, entity) written since the previous call, all by this editor. */
    let seen = new Set((await prisma.auditLog.findMany({ select: { id: true } })).map((a) => a.id));
    const expectAudit = async (what: string, action: string, entityId: string) => {
      const fresh = (await prisma.auditLog.findMany()).filter((a) => !seen.has(a.id));
      seen = new Set([...seen, ...fresh.map((a) => a.id)]);
      const row = fresh.find((a) => a.action === action && a.entityId === entityId);
      expect(
        row,
        `${what}: expected ${action} among [${fresh.map((a) => a.action)}]`,
      ).toBeDefined();
      expect([row!.userId, row!.userRole], what).toEqual([ctx.admin.id, 'ADMIN']);
    };

    const settings = await ok(send('get', `${ARCHIVE}/settings`), 'read settings');
    await ok(
      send('put', `${ARCHIVE}/settings`, {
        expectedVersion: settings.version,
        journalName: 'The Audited Journal',
        // Volumes already exist by this point in the file, so the default journal is referenced: the
        // short name cannot change any more (trg_guard_journal_identity) — keep its current value.
        shortName: settings.shortName,
        printIssn: null,
        onlineIssn: null,
        publisher: null,
        doiPrefix: null,
        publicationFrequency: null,
        issuesPerVolumeHint: null,
        licenseName: null,
        licenseUrl: null,
        contactEmail: null,
      }),
      'save settings',
    );
    const row = await prisma.journal.findFirstOrThrow({ where: { slug: 'journal' } });
    await expectAudit('journal details', 'JOURNAL_SETTINGS_UPDATED', row.id);

    const number = nextVolume();
    const volume = await ok(
      send('post', `${ARCHIVE}/volumes`, { number, year: 2026, status: 'OPEN' }),
      'create volume',
    );
    await expectAudit('create volume', 'VOLUME_CREATED', volume.id);
    await ok(
      send('patch', `${ARCHIVE}/volumes/${volume.id}`, { expectedVersion: 1, title: 'Audited' }),
      'edit volume',
    );
    await expectAudit('edit volume', 'VOLUME_UPDATED', volume.id);

    const issue = await ok(
      send('post', `${ARCHIVE}/issues`, { volumeId: volume.id, number: 1 }),
      'create issue',
    );
    const base = `${ARCHIVE}/issues/${issue.id}`;
    const version = async () => (await getIssue(ctx.admin, issue.id)).version as number;
    await expectAudit('create issue', 'ISSUE_CREATED', issue.id);
    await ok(send('post', `${base}/open`, { expectedVersion: await version() }), 'open');
    await expectAudit('open issue', 'ISSUE_OPENED', issue.id);
    await ok(send('patch', base, { expectedVersion: await version(), title: 'Audit' }), 'edit');
    await expectAudit('edit issue', 'ISSUE_UPDATED', issue.id);

    const one = await acceptedPaper(ctx, { title: 'The First Audited Article' });
    await ok(
      send('post', `${base}/articles`, { expectedVersion: await version(), paperId: one.id }),
      'add article',
    );
    await expectAudit('add article', 'ISSUE_ARTICLE_ADDED', issue.id);
    const firstId = (await prisma.publication.findUniqueOrThrow({ where: { paperId: one.id } })).id;
    const second = await readyArticle(ctx, issue.id, { title: 'The Second Audited Article' });
    await expectAudit('move to production', 'PUBLICATION_CREATED', second.publicationId);

    await uploadCameraReady(ctx.admin, firstId, await pdfWithPages(2));
    await expectAudit('camera-ready PDF', 'PUBLICATION_CAMERA_READY_UPLOADED', firstId);
    await ok(
      send('patch', `/api/v1/admin/publications/${firstId}`, { articleNumber: 'e100' }),
      'edit article',
    );
    await expectAudit('edit article', 'PUBLICATION_METADATA_UPDATED', firstId);
    await ok(
      send('put', `${base}/order`, {
        expectedVersion: await version(),
        publicationIds: [second.publicationId, firstId],
      }),
      'reorder',
    );
    await expectAudit('reorder', 'ISSUE_REORDERED', issue.id);
    await ok(
      send('post', `${base}/page-ranges/apply`, {
        expectedVersion: await version(),
        firstPage: 1,
      }),
      'apply pages',
    );
    await expectAudit('apply pages', 'ISSUE_PAGES_RECOMPUTED', issue.id);

    await ok(
      api()
        .put(`${base}/cover?expectedVersion=${await version()}`)
        .set('Authorization', ctx.admin.auth)
        .attach('cover', PIXEL, 'cover.png'),
      'cover',
    );
    await expectAudit('cover upload', 'ISSUE_COVER_UPDATED', issue.id);
    await ok(send('delete', `${base}/cover?expectedVersion=${await version()}`), 'cover removal');
    await expectAudit('cover removal', 'ISSUE_COVER_REMOVED', issue.id);

    await ok(
      send('post', `${base}/schedule`, {
        expectedVersion: await version(),
        scheduledReleaseAt: tomorrow(),
      }),
      'schedule',
    );
    await expectAudit('schedule', 'ISSUE_SCHEDULED', issue.id);
    await ok(
      send('post', `${base}/unschedule`, { expectedVersion: await version() }),
      'unschedule',
    );
    await expectAudit('unschedule', 'ISSUE_UNSCHEDULED', issue.id);

    await ok(releaseIssue(ctx.admin, issue.id), 'release');
    // one entry for the issue and one for each article it published
    const released = (await prisma.auditLog.findMany()).filter((a) => !seen.has(a.id));
    for (const id of [firstId, second.publicationId]) {
      expect(
        released.some((a) => a.action === 'PUBLICATION_PUBLISHED' && a.entityId === id),
        id,
      ).toBe(true);
    }
    await expectAudit('release', 'ISSUE_RELEASED', issue.id);

    await ok(
      send('post', `/api/v1/admin/publications/${firstId}/unpublish`, {
        unpublishReason: 'The data could not be reproduced by the authors.',
      }),
      'retract',
    );
    await expectAudit('retract', 'PUBLICATION_UNPUBLISHED', firstId);
    await ok(send('post', `${base}/close`, { expectedVersion: await version() }), 'close issue');
    await expectAudit('close issue', 'ISSUE_CLOSED', issue.id);
    const closing = await volumeByNumber(number);
    await ok(
      send('post', `${ARCHIVE}/volumes/${volume.id}/close`, { expectedVersion: closing.version }),
      'close volume',
    );
    await expectAudit('close volume', 'VOLUME_CLOSED', volume.id);

    const spare = await ensureVolume(ctx.admin, nextVolume());
    const unused = await ok(
      send('post', `${ARCHIVE}/issues`, { volumeId: spare, number: 1 }),
      'spare issue',
    );
    await ok(send('delete', `${ARCHIVE}/issues/${unused.id}?expectedVersion=1`), 'delete issue');
    await expectAudit('delete issue', 'ISSUE_DELETED', unused.id);
    await ok(send('delete', `${ARCHIVE}/volumes/${spare}?expectedVersion=1`), 'delete volume');
    await expectAudit('delete volume', 'VOLUME_DELETED', spare);
  });
});
