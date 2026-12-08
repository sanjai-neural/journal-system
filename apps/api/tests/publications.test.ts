import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, outbox, submitPaperViaApi, type TestUser } from './helpers/factory.js';
import { acceptedPaper, decide, reviewedPaper, type FlowActors } from './helpers/flow.js';
import { fakeExecutable, sampleDocx, samplePdf } from './helpers/files.js';
import { FileStorageService } from '../src/modules/papers/file-storage.service.js';
import { createIssue, readyArticle, releaseIssue } from './helpers/archive.js';
import { stepUpAdmin } from './helpers/two-factor.js';

describe('Production, publication, retraction & public archive (Phase 8)', () => {
  let ctx: FlowActors;
  let outsider: TestUser;
  let doiCounter = 0;
  const nextDoi = () => `10.1000/journal.2026.${1000 + ++doiCounter}`;

  const publication = (paperId: string, overrides: Record<string, unknown> = {}) =>
    api()
      .post('/api/v1/admin/publications')
      .set('Authorization', ctx.admin.auth)
      .send({
        paperId,
        doi: nextDoi(),
        articleNumber: 'A42',
        startPage: 101,
        endPage: 124,
        ...overrides,
      });

  const publish = async (publicationId: string, pdf?: Buffer, name = 'final.pdf') => {
    let req = api()
      .post(`/api/v1/admin/publications/${publicationId}/publish`)
      .set('Authorization', ctx.admin.auth);
    if (pdf) req = req.attach('cameraReadyPdf', pdf, name);
    else req = req.field('note', 'no file attached');
    return req;
  };

  /** accepted → in a new issue → camera-ready → the issue is released; returns ids and the PDF bytes served. */
  const releasedArticle = async (
    title: string,
    place: { volume: number; issue: number; startPage: number; endPage: number },
    coAuthors?: Array<{ firstName: string; lastName: string; email: string; affiliation?: string }>,
  ) => {
    const issueId = await createIssue(ctx.admin, place.volume, place.issue);
    const doi = nextDoi();
    const article = await readyArticle(ctx, issueId, {
      title,
      doi,
      articleNumber: 'A42',
      pages: [place.startPage, place.endPage],
      pdf: await samplePdf(`camera-ready-${title}`),
      coAuthors,
    });
    const released = await releaseIssue(ctx.admin, issueId);
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    return { ...article, doi: doi as string | null };
  };

  /** accepted → in production → published on its own (Online First); returns ids and the PDF bytes served. */
  const publishedArticle = async (
    title: string,
    overrides: Record<string, unknown> = {},
    coAuthors?: Array<{ firstName: string; lastName: string; email: string; affiliation?: string }>,
  ) => {
    const paper = await acceptedPaper(ctx, { title, coAuthors });
    const created = await publication(paper.id, overrides);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const pdf = await samplePdf(`camera-ready-${title}`);
    const pub = await publish(created.body.data.publicationId, pdf);
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    return {
      paper,
      publicationId: created.body.data.publicationId as string,
      pdf,
      doi: created.body.data.doi as string | null,
    };
  };

  beforeAll(async () => {
    await resetDatabase();
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({
        role: UserRole.AUTHOR,
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@archive-author.example.edu',
        affiliation: 'Analytical Engine Institute',
      }),
      e1: await createUser({
        role: UserRole.EVALUATOR,
        maxActiveReviews: 500,
        email: 'p1@pubrev-one.org',
      }),
      e2: await createUser({
        role: UserRole.EVALUATOR,
        maxActiveReviews: 500,
        email: 'p2@pubrev-two.org',
      }),
    };
    outsider = await createUser({ role: UserRole.AUTHOR });
    await stepUpAdmin(ctx.admin);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // -----------------------------------------------------------------------------------------
  describe('publication gate (Rule 14)', () => {
    it('refuses production for any paper that is not ACCEPTED', async () => {
      const submitted = await submitPaperViaApi(ctx.author);
      const underReview = await reviewedPaper(ctx); // DECISION_PENDING
      const rejected = await reviewedPaper(ctx);
      await decide(ctx.admin, rejected.paper.id, 'REJECT');
      const revision = await reviewedPaper(ctx);
      await decide(ctx.admin, revision.paper.id, 'MINOR_REVISION');

      for (const id of [submitted.id, underReview.paper.id, rejected.paper.id, revision.paper.id]) {
        const res = await publication(id);
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('PUBLICATION_GATE_VIOLATION');
      }
      expect(await prisma.publication.count()).toBe(0);
    });

    it('is independently enforced by PostgreSQL triggers (defence in depth)', async () => {
      const draftLike = await submitPaperViaApi(ctx.author);
      // 1. status transitions outside ACCEPTED → IN_PRODUCTION → PUBLISHED are rejected by the database itself
      await expect(
        prisma.paper.update({ where: { id: draftLike.id }, data: { status: 'IN_PRODUCTION' } }),
      ).rejects.toThrow(/Publication gate violation/);
      await expect(
        prisma.paper.update({ where: { id: draftLike.id }, data: { status: 'PUBLISHED' } }),
      ).rejects.toThrow(/Publication gate violation/);
      // 2. a Publication row cannot exist for an un-accepted paper
      await expect(
        prisma.publication.create({
          data: { paperId: draftLike.id, legacyVolume: 1, legacyIssue: 1 },
        }),
      ).rejects.toThrow(/has not been accepted/);

      const accepted = await acceptedPaper(ctx);
      await expect(
        prisma.paper.update({ where: { id: accepted.id }, data: { status: 'PUBLISHED' } }),
      ).rejects.toThrow(/only from IN_PRODUCTION/);
      // a publication cannot be stamped as published while the paper is merely ACCEPTED
      await expect(
        prisma.publication.create({
          data: {
            paperId: accepted.id,
            legacyVolume: 1,
            legacyIssue: 1,
            cameraReadyFileKey: 'x.pdf',
            publishedAt: new Date(),
          },
        }),
      ).rejects.toThrow(/must be IN_PRODUCTION/);
      // … and a timestamp without a file violates the CHECK constraint
      await expect(
        prisma.$executeRawUnsafe(
          `INSERT INTO "Publication" (id, "paperId", volume, issue, "publishedAt", "updatedAt") VALUES ('x-1', '${accepted.id}', 1, 1, now(), now())`,
        ),
      ).rejects.toThrow();
      // the legitimate path works
      await expect(
        prisma.paper.update({ where: { id: accepted.id }, data: { status: 'IN_PRODUCTION' } }),
      ).resolves.toBeTruthy();
    });

    it('restricts administration to admins', async () => {
      const paper = await acceptedPaper(ctx);
      for (const actor of [ctx.author, ctx.e1, outsider]) {
        const res = await api()
          .post('/api/v1/admin/publications')
          .set('Authorization', actor.auth)
          .send({ paperId: paper.id, volume: 1, issue: 1 });
        expect(res.status).toBe(403);
        expect(
          (await api().get('/api/v1/admin/production-queue').set('Authorization', actor.auth))
            .status,
        ).toBe(403);
      }
      expect((await api().post('/api/v1/admin/publications').send({})).status).toBe(401);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('moving to production', () => {
    it('validates metadata strictly', async () => {
      const paper = await acceptedPaper(ctx);
      const bad: Array<[string, Record<string, unknown>]> = [
        ['malformed DOI', { doi: 'not-a-doi' }],
        ['typed volume (volumes are records now)', { volume: 1 }],
        ['typed issue', { issue: 1 }],
        ['issue id that is not an id', { issueId: '4' }],
        ['page order', { startPage: 50, endPage: 10 }],
        ['unknown field', { citationCount: 5 }],
        ['bad paper id', { paperId: 'x' }],
      ];
      for (const [label, override] of bad) {
        const res = await publication(paper.id, override);
        expect(res.status, label).toBe(400);
      }
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.ACCEPTED,
      );
    });

    it('moves an accepted paper to IN_PRODUCTION atomically with audit and author notification', async () => {
      const paper = await acceptedPaper(ctx);
      const doi = nextDoi();
      const issueId = await createIssue(ctx.admin, 12, 4);
      const res = await publication(paper.id, { doi, issueId });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ paperStatus: 'IN_PRODUCTION', doi });

      const stored = await prisma.publication.findUniqueOrThrow({
        where: { id: res.body.data.publicationId },
      });
      expect(stored).toMatchObject({
        doi,
        issueId,
        orderInIssue: 1,
        isOnlineFirst: false,
        legacyVolume: null,
        legacyIssue: null,
        articleNumber: 'A42',
        startPage: 101,
        endPage: 124,
        publishedAt: null,
        cameraReadyFileKey: null,
        isUnpublished: false,
      });
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.IN_PRODUCTION,
      );
      expect(
        await prisma.auditLog.count({
          where: { action: 'PUBLICATION_CREATED', entityId: stored.id },
        }),
      ).toBe(1);
      // AGENTS.md §3.6, chunk 4, design §4.3: placing at production time, not only via the issue's own
      // "add article" route, must also be audited against the author's requested issue (null here).
      const placementAudit = await prisma.auditLog.findFirstOrThrow({
        where: { entityType: 'Paper', entityId: paper.id, action: 'PAPER_PLACEMENT_CHANGED' },
      });
      expect(placementAudit.details).toMatchObject({
        requestedIssueId: null,
        actualIssueId: issueId,
      });
      expect(
        await prisma.notification.count({
          where: { userId: ctx.author.id, title: 'Your manuscript has entered production' },
        }),
      ).toBeGreaterThanOrEqual(1);

      const again = await publication(paper.id);
      expect(again.status).toBe(409);
    });

    it('rejects a duplicate DOI (case-insensitive) without leaving partial state', async () => {
      const first = await acceptedPaper(ctx);
      const doi = nextDoi();
      expect((await publication(first.id, { doi })).status).toBe(201);

      const second = await acceptedPaper(ctx);
      const clash = await publication(second.id, { doi: doi.toUpperCase() });
      expect(clash.status).toBe(409);
      expect(clash.body.error.code).toBe('DOI_CONFLICT');
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: second.id } })).status).toBe(
        PaperStatus.ACCEPTED,
      );
      expect(await prisma.publication.count({ where: { paperId: second.id } })).toBe(0);

      // DOI is optional (pre-DOI workflow)
      const noDoi = await publication(second.id, { doi: null });
      expect(noDoi.status).toBe(201);
      expect(noDoi.body.data.doi).toBeNull();
    });

    it('lists accepted and in-production papers in the production queue', async () => {
      const waiting = await acceptedPaper(ctx, {
        title: 'Waiting In The Production Queue For Its Turn',
      });
      const inProd = await acceptedPaper(ctx, {
        title: 'Already Moved Into Production By The Editors',
      });
      await publication(inProd.id);
      const res = await api()
        .get('/api/v1/admin/production-queue')
        .set('Authorization', ctx.admin.auth);
      expect(res.status).toBe(200);
      const waitingItem = res.body.data.find((i: { paperId: string }) => i.paperId === waiting.id);
      const inProdItem = res.body.data.find((i: { paperId: string }) => i.paperId === inProd.id);
      expect(waitingItem).toMatchObject({ status: 'ACCEPTED', publicationId: null });
      expect(inProdItem).toMatchObject({ status: 'IN_PRODUCTION' });
      expect(inProdItem.publicationId).toBeTruthy();
      expect(waitingItem.authorsLabel).toContain('Lovelace');
      expect(waitingItem.decidedAt).toBeTruthy();
    });

    it('allows metadata edits only while in production', async () => {
      const paper = await acceptedPaper(ctx);
      const created = await publication(paper.id);
      const id = created.body.data.publicationId as string;

      const target = await createIssue(ctx.admin, 13, 1);
      const edit = await api()
        .patch(`/api/v1/admin/publications/${id}`)
        .set('Authorization', ctx.admin.auth)
        .send({ issueId: target, endPage: 130 });
      expect(edit.status, JSON.stringify(edit.body)).toBe(200);
      expect(edit.body.data).toMatchObject({
        issueId: target,
        volume: 13,
        issue: 1,
        orderInIssue: 1,
        endPage: 130,
        state: 'IN_PRODUCTION',
      });
      // waiting in an unreleased issue it cannot be published on its own (that would publish early by accident)
      const early = await publish(id, await samplePdf('too-early'));
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('ISSUE_NOT_RELEASED');
      const out = await api()
        .patch(`/api/v1/admin/publications/${id}`)
        .set('Authorization', ctx.admin.auth)
        .send({ issueId: null });
      expect(out.body.data).toMatchObject({ issueId: null, volume: null, orderInIssue: null });
      expect(
        (
          await api()
            .patch(`/api/v1/admin/publications/${id}`)
            .set('Authorization', ctx.admin.auth)
            .send({})
        ).status,
      ).toBe(400);
      expect(
        (
          await api()
            .patch(`/api/v1/admin/publications/${id}`)
            .set('Authorization', ctx.admin.auth)
            .send({ startPage: 500 })
        ).status,
      ).toBe(400);

      const other = await acceptedPaper(ctx);
      const otherPub = await publication(other.id);
      const taken = (await prisma.publication.findUniqueOrThrow({ where: { id } })).doi!;
      const clash = await api()
        .patch(`/api/v1/admin/publications/${otherPub.body.data.publicationId}`)
        .set('Authorization', ctx.admin.auth)
        .send({ doi: taken });
      expect(clash.status).toBe(409);

      await publish(id, await samplePdf('edit-lock'));
      const afterPublish = await api()
        .patch(`/api/v1/admin/publications/${id}`)
        .set('Authorization', ctx.admin.auth)
        .send({ endPage: 199 });
      expect(afterPublish.status).toBe(409);
      expect(afterPublish.body.error.code).toBe('PUBLICATION_STATE_CONFLICT');
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('publishing the camera-ready PDF', () => {
    it('requires a genuine PDF', async () => {
      const paper = await acceptedPaper(ctx);
      const created = await publication(paper.id);
      const id = created.body.data.publicationId as string;

      expect((await publish(id)).status).toBe(400); // no file
      const docx = await publish(id, await sampleDocx('camera-ready'), 'final.docx');
      expect(docx.status).toBe(400);
      expect(docx.body.error.code).toBe('INVALID_FILE_TYPE');
      const exe = await publish(id, fakeExecutable(), 'final.pdf');
      expect(exe.status).toBe(400);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.IN_PRODUCTION,
      );
      expect(
        (await prisma.publication.findUniqueOrThrow({ where: { id } })).publishedAt,
      ).toBeNull();
    });

    it('publishes atomically: status, timestamp, private file, audit, notification and e-mail', async () => {
      const paper = await acceptedPaper(ctx, {
        title: 'Publishing Flow Verification For The Open Access Archive',
      });
      const created = await publication(paper.id);
      const id = created.body.data.publicationId as string;
      outbox.clear();

      const pdf = await samplePdf('camera-ready-publishing-flow');
      const res = await publish(id, pdf);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ paperStatus: 'PUBLISHED', doi: created.body.data.doi });
      expect(new Date(res.body.data.publishedAt).getTime()).toBeLessThanOrEqual(Date.now());

      const stored = await prisma.publication.findUniqueOrThrow({ where: { id } });
      expect(stored.publishedAt).not.toBeNull();
      expect(stored.cameraReadyFileKey).toMatch(/^published\/.+\/camera-ready-.+\.pdf$/);
      expect(
        Buffer.compare(
          fs.readFileSync(FileStorageService.getAbsolutePath(stored.cameraReadyFileKey!)),
          pdf,
        ),
      ).toBe(0);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.PUBLISHED,
      );
      expect(
        await prisma.auditLog.count({ where: { action: 'PUBLICATION_PUBLISHED', entityId: id } }),
      ).toBe(1);
      expect(
        await prisma.notification.count({
          where: { userId: ctx.author.id, type: 'PAPER_PUBLISHED' },
        }),
      ).toBeGreaterThanOrEqual(1);
      const mail = outbox.to(ctx.author.email).find((m) => m.subject.includes('published'));
      expect(mail?.text).toContain(`/archive/${id}`);

      const again = await publish(id, await samplePdf('second-attempt'));
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('PUBLICATION_STATE_CONFLICT');
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('public open-access archive (no authentication)', () => {
    let a1: Awaited<ReturnType<typeof releasedArticle>>;
    let a2: Awaited<ReturnType<typeof releasedArticle>>;
    let hidden: Awaited<ReturnType<typeof acceptedPaper>>;

    beforeAll(async () => {
      a1 = await releasedArticle(
        'Zero Knowledge Proofs For Verifiable Distributed Computation',
        { volume: 20, issue: 1, startPage: 1, endPage: 15 },
        [
          {
            firstName: 'Shafi',
            lastName: 'Goldwasser',
            email: 'shafi@mit-theory.example.edu',
            affiliation: 'Theory Group',
          },
        ],
      );
      a2 = await releasedArticle('Lock Free Data Structures With Hazard Pointers In Rust', {
        volume: 20,
        issue: 2,
        startPage: 20,
        endPage: 31,
      });
      hidden = await acceptedPaper(ctx, {
        title: 'Still In Production And Therefore Not Public Yet',
      });
      await publication(hidden.id);
    });

    it('lists only published articles, without any private information', async () => {
      const res = await api().get('/api/v1/public/archive/papers?pageSize=50');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toContain('public');
      const ids = res.body.data.map((a: { id: string }) => a.id);
      expect(ids).toContain(a1.publicationId);
      expect(ids).toContain(a2.publicationId);
      const hiddenPub = await prisma.publication.findUniqueOrThrow({
        where: { paperId: hidden.id },
      });
      expect(ids).not.toContain(hiddenPub.id);

      const article = res.body.data.find((a: { id: string }) => a.id === a1.publicationId);
      expect(article).toMatchObject({
        title: 'Zero Knowledge Proofs For Verifiable Distributed Computation',
        volume: 20,
        issue: 1,
        isRetracted: false,
      });
      expect(article.authors.map((x: { name: string }) => x.name)).toEqual([
        'Ada Lovelace',
        'Shafi Goldwasser',
      ]);
      expect(article.authors[0]).toHaveProperty('affiliation');
      expect(res.body.meta.totalCount).toBeGreaterThanOrEqual(2);

      const raw = JSON.stringify(res.body);
      expect(raw).not.toMatch(
        /archive-author\.example|mit-theory|@|submittingUser|paperCode|FileKey|status/i,
      );
    });

    it('searches by text, keyword, author, category, volume and issue; sorts and paginates', async () => {
      const get = (qs: string) => api().get(`/api/v1/public/archive/papers?${qs}`);
      expect(
        (await get('query=zero%20knowledge')).body.data.map((a: { id: string }) => a.id),
      ).toEqual([a1.publicationId]);
      expect((await get('query=hazard')).body.data.map((a: { id: string }) => a.id)).toEqual([
        a2.publicationId,
      ]);
      expect((await get('query=distributed%20systems')).body.data.length).toBeGreaterThanOrEqual(2); // seeded keyword
      expect((await get('author=goldwasser')).body.data.map((a: { id: string }) => a.id)).toEqual([
        a1.publicationId,
      ]);
      expect((await get('author=lovelace&volume=20')).body.data.length).toBe(2);
      expect((await get('volume=20&issue=2')).body.data.map((a: { id: string }) => a.id)).toEqual([
        a2.publicationId,
      ]);
      expect((await get('category=computer%20science&volume=20')).body.data.length).toBe(2);
      expect((await get('query=nothing-matches-xyz')).body.data).toHaveLength(0);
      expect(
        (await get(`query=${encodeURIComponent((a1.doi as string).slice(0, 15))}`)).body.data
          .length,
      ).toBeGreaterThanOrEqual(1);

      const newest = (await get('volume=20&sort=newest')).body.data.map(
        (a: { id: string }) => a.id,
      );
      const oldest = (await get('volume=20&sort=oldest')).body.data.map(
        (a: { id: string }) => a.id,
      );
      expect(newest).toEqual([...oldest].reverse());
      const page = await get('volume=20&pageSize=1&page=2');
      expect(page.body.data).toHaveLength(1);
      expect(page.body.meta).toMatchObject({ page: 2, pageSize: 1, totalCount: 2, totalPages: 2 });

      expect((await get('pageSize=500')).status).toBe(400);
      expect((await get('sort=random')).status).toBe(400);
    });

    it('browses volumes and issues with article counts', async () => {
      const res = await api().get('/api/v1/public/archive/volumes');
      expect(res.status).toBe(200);
      const v20 = res.body.data.find((v: { volume: number }) => v.volume === 20);
      expect(v20.issues).toEqual([
        { issue: 2, articleCount: 1 },
        { issue: 1, articleCount: 1 },
      ]);
    });

    it('resolves articles by id or (URL-encoded, case-insensitive) DOI and hides unpublished work', async () => {
      const byId = await api().get(`/api/v1/public/archive/papers/${a1.publicationId}`);
      expect(byId.status).toBe(200);
      expect(byId.body.data).toMatchObject({
        id: a1.publicationId,
        doi: a1.doi,
        pdfAvailable: true,
        retraction: null,
      });

      const byDoi = await api().get(
        `/api/v1/public/archive/papers/${encodeURIComponent((a1.doi as string).toUpperCase())}`,
      );
      expect(byDoi.status).toBe(200);
      expect(byDoi.body.data.id).toBe(a1.publicationId);

      expect((await api().get('/api/v1/public/archive/papers/10.9999%2Fnope.nothing')).status).toBe(
        404,
      );
      const hiddenPub = await prisma.publication.findUniqueOrThrow({
        where: { paperId: hidden.id },
      });
      expect((await api().get(`/api/v1/public/archive/papers/${hiddenPub.id}`)).status).toBe(404);
      expect(
        (await api().get(`/api/v1/public/archive/papers/${hiddenPub.id}/download`)).status,
      ).toBe(404);
      expect((await api().get('/api/v1/public/archive/papers/xx')).status).toBe(400);
    });

    it('streams the open-access PDF to anonymous visitors', async () => {
      const res = await api()
        .get(`/api/v1/public/archive/papers/${encodeURIComponent(a1.doi as string)}/download`)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toContain(
        'attachment; filename="10.1000_journal.',
      );
      expect(res.headers['cache-control']).toContain('public');
      expect(Buffer.compare(res.body as Buffer, a1.pdf)).toBe(0);
    });

    it('generates BibTeX and APA citations for published articles', async () => {
      const bib = await api().get(
        `/api/v1/public/archive/papers/${a1.publicationId}/citation?format=bibtex`,
      );
      expect(bib.status).toBe(200);
      expect(bib.body.data.format).toBe('bibtex');
      expect(bib.body.data.text).toContain('@article{lovelace2026zero,');
      expect(bib.body.data.text).toContain('Lovelace, Ada and Goldwasser, Shafi');
      expect(bib.body.data.text).toContain('pages = {1--15}');
      expect(bib.body.data.text).toContain(`doi = {${a1.doi}}`);

      const apa = await api().get(
        `/api/v1/public/archive/papers/${a1.publicationId}/citation?format=apa`,
      );
      expect(apa.body.data.text).toContain(
        'Lovelace, A., & Goldwasser, S. (2026). Zero Knowledge Proofs',
      );
      expect(apa.body.data.text).toContain(`https://doi.org/${a1.doi}`);
      expect(
        (await api().get(`/api/v1/public/archive/papers/${a1.publicationId}/citation`)).body.data
          .format,
      ).toBe('bibtex');
      expect(
        (await api().get(`/api/v1/public/archive/papers/${a1.publicationId}/citation?format=mla`))
          .status,
      ).toBe(400);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('retraction (unpublish)', () => {
    it('requires admin rights, a substantive reason and a published article', async () => {
      const article = await publishedArticle(
        'Retraction Test Article On Flawed Statistical Methods',
      );
      const body = {
        unpublishReason:
          'Post-publication investigation uncovered ethical data fabrication requiring retraction.',
      };
      const url = `/api/v1/admin/publications/${article.publicationId}/unpublish`;

      expect((await api().post(url).set('Authorization', ctx.author.auth).send(body)).status).toBe(
        403,
      );
      expect(
        (
          await api()
            .post(url)
            .set('Authorization', ctx.admin.auth)
            .send({ unpublishReason: 'too short' })
        ).status,
      ).toBe(400);

      const paper = await acceptedPaper(ctx);
      const inProduction = await publication(paper.id);
      const early = await api()
        .post(`/api/v1/admin/publications/${inProduction.body.data.publicationId}/unpublish`)
        .set('Authorization', ctx.admin.auth)
        .send(body);
      expect(early.status).toBe(409);
    });

    it('marks the article as retracted, keeps the citation record, withdraws the PDF and is audited', async () => {
      const article = await publishedArticle(
        'Retracted Article Whose Citation Record Must Be Preserved',
      );
      const reason =
        'Post-publication investigation uncovered ethical data fabrication requiring formal retraction.';
      const res = await api()
        .post(`/api/v1/admin/publications/${article.publicationId}/unpublish`)
        .set('Authorization', ctx.admin.auth)
        .send({ unpublishReason: reason });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        isUnpublished: true,
        message: 'Article successfully unpublished and marked as retracted.',
      });

      const stored = await prisma.publication.findUniqueOrThrow({
        where: { id: article.publicationId },
      });
      expect(stored).toMatchObject({ isUnpublished: true, unpublishReason: reason });
      expect(stored.unpublishedAt).not.toBeNull();
      expect(
        (await prisma.paper.findUniqueOrThrow({ where: { id: article.paper.id } })).status,
      ).toBe(PaperStatus.PUBLISHED);
      expect(
        await prisma.auditLog.count({
          where: { action: 'PUBLICATION_UNPUBLISHED', entityId: article.publicationId },
        }),
      ).toBe(1);

      // Public: still listed and citable, flagged as retracted, full text withdrawn
      const detail = await api().get(`/api/v1/public/archive/papers/${article.publicationId}`);
      expect(detail.status).toBe(200);
      expect(detail.body.data).toMatchObject({ pdfAvailable: false });
      expect(detail.body.data.retraction).toMatchObject({ reason });
      const list = await api().get('/api/v1/public/archive/papers?query=retracted%20article');
      expect(list.body.data[0]).toMatchObject({ id: article.publicationId, isRetracted: true });
      expect(
        (
          await api().get(
            `/api/v1/public/archive/papers/${article.publicationId}/citation?format=apa`,
          )
        ).status,
      ).toBe(200);
      const download = await api().get(
        `/api/v1/public/archive/papers/${article.publicationId}/download`,
      );
      expect(download.status).toBe(410);

      const twice = await api()
        .post(`/api/v1/admin/publications/${article.publicationId}/unpublish`)
        .set('Authorization', ctx.admin.auth)
        .send({ unpublishReason: reason });
      expect(twice.status).toBe(409);
      // the DB constraint also guards the audit-quality of retractions
      await expect(
        prisma.publication.update({ where: { id: stored.id }, data: { unpublishReason: 'short' } }),
      ).rejects.toThrow();
    });

    it('shows retractions in the admin publication listing', async () => {
      const res = await api()
        .get('/api/v1/admin/publications?state=RETRACTED')
        .set('Authorization', ctx.admin.auth);
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
      expect(res.body.data.every((p: { state: string }) => p.state === 'RETRACTED')).toBe(true);
      const inProd = await api()
        .get('/api/v1/admin/publications?state=IN_PRODUCTION')
        .set('Authorization', ctx.admin.auth);
      expect(inProd.body.data.every((p: { state: string }) => p.state === 'IN_PRODUCTION')).toBe(
        true,
      );
    });
  });
});
