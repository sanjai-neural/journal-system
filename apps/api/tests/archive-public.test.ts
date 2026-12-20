import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IssueStatus, PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser } from './helpers/factory.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import { acceptedPaper, type FlowActors } from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';
import {
  ARCHIVE,
  createIssue,
  getIssue,
  readyArticle,
  releaseIssue,
  uploadCameraReady,
} from './helpers/archive.js';
import { isPublicRecord, publicRecordWhere } from '../src/modules/archive/visibility.js';

/**
 * LEAK TESTS of the public archive. Every issue state is loaded with an article that carries unmistakable marker text in
 * every field an editor or author controls, and then EVERY public surface is searched for those markers.
 */

let ctx: FlowActors;

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWMjWwAAAABJRU5ErkJggg==',
  'base64',
);

interface Fixture {
  state: string;
  issueId: string;
  publicationId: string;
  doi: string;
  volume: number;
  /** Every string that must never appear while the issue is unreleased. */
  markers: string[];
}

const hidden: Fixture[] = [];
let released: Fixture;
let closedAfterRelease: Fixture;

const send = (method: 'get' | 'post' | 'put' | 'patch', url: string, body?: object) => {
  const req = api()[method](url).set('Authorization', ctx.admin.auth);
  return body ? req.send(body) : req;
};
const action = async (issueId: string, name: string, body: object = {}) => {
  const issue = await getIssue(ctx.admin, issueId);
  const res = await send('post', `${ARCHIVE}/issues/${issueId}/${name}`, {
    expectedVersion: issue.version,
    ...body,
  });
  expect(res.status, `${name}: ${JSON.stringify(res.body)}`).toBe(200);
};

let counter = 0;
/** An issue with one complete article, every text carrying the marker of `state`. */
const loaded = async (state: string): Promise<Fixture> => {
  counter += 1;
  const volume = 700 + counter;
  const tag = `Zq${state.replace(/[^A-Za-z]/g, '')}Zq`;
  const issueId = await createIssue(ctx.admin, volume, 40 + counter, {
    title: `${tag} issue title`,
    description: `${tag} issue description`,
    editorialNote: `${tag} editorial note`,
    guestEditors: `${tag} guest editors`,
    isSpecialIssue: true,
  });
  const cover = await api()
    .put(
      `${ARCHIVE}/issues/${issueId}/cover?expectedVersion=${(await getIssue(ctx.admin, issueId)).version}`,
    )
    .set('Authorization', ctx.admin.auth)
    .attach('cover', PNG, 'cover.png');
  expect(cover.status).toBe(200);
  const doi = `10.5555/${tag.toLowerCase()}.${counter}`;
  const { publicationId } = await readyArticle(ctx, issueId, {
    title: `${tag} An Article About Hidden Results`,
    doi,
    articleNumber: `${tag}-AN`,
    pages: [9000 + counter * 10, 9000 + counter * 10 + 4],
  });
  return { state, issueId, publicationId, doi, volume, markers: [tag, tag.toLowerCase()] };
};

/** Every public response about the archive, as text. */
const publicSurfaces = async (f: Fixture) => {
  const id = f.publicationId;
  const doi = encodeURIComponent(f.doi);
  const urls = [
    '/api/v1/public/archive/papers?pageSize=50',
    `/api/v1/public/archive/papers?volume=${f.volume}`,
    `/api/v1/public/archive/papers?query=${f.markers[0]}`,
    `/api/v1/public/archive/papers?query=${doi}`,
    '/api/v1/public/archive/volumes',
    '/api/v1/public/archive/issues',
    '/api/v1/public/archive/current-issue',
    '/api/v1/public/archive/online-first?pageSize=50',
    `/api/v1/public/archive/issues/${f.issueId}`,
    `/api/v1/public/archive/issues/${f.issueId}/cover`,
    `/api/v1/public/archive/papers/${id}`,
    `/api/v1/public/archive/papers/${doi}`,
    `/api/v1/public/archive/papers/${id}/citation?format=bibtex`,
    `/api/v1/public/archive/papers/${id}/citation?format=apa`,
    `/api/v1/public/archive/papers/${id}/download`,
    '/sitemap.xml',
    '/rss.xml',
    '/robots.txt',
    `/articles/${id}`,
    `/articles/${doi}`,
  ];
  const results: Array<{ url: string; status: number; text: string }> = [];
  for (const url of urls) {
    const res = await api().get(url);
    const text =
      res.text ??
      (Buffer.isBuffer(res.body) ? res.body.toString('latin1') : JSON.stringify(res.body));
    results.push({ url, status: res.status, text: `${text}\n${JSON.stringify(res.headers)}` });
  }
  return results;
};
const DIRECT = (f: Fixture) => [
  `/api/v1/public/archive/issues/${f.issueId}`,
  `/api/v1/public/archive/issues/${f.issueId}/cover`,
  `/api/v1/public/archive/papers/${f.publicationId}`,
  `/api/v1/public/archive/papers/${encodeURIComponent(f.doi)}`,
  `/api/v1/public/archive/papers/${f.publicationId}/citation?format=bibtex`,
  `/api/v1/public/archive/papers/${f.publicationId}/citation?format=apa`,
  `/api/v1/public/archive/papers/${f.publicationId}/download`,
  `/articles/${f.publicationId}`,
  `/articles/${encodeURIComponent(f.doi)}`,
];

/** Forces the worst case into the database: an article marked published although its issue was never released. */
const forcePublished = async (f: Fixture) => {
  const publication = await prisma.publication.findUniqueOrThrow({
    where: { id: f.publicationId },
  });
  await prisma.paper.update({
    where: { id: publication.paperId },
    data: { status: PaperStatus.PUBLISHED },
  });
  await prisma.publication.update({
    where: { id: f.publicationId },
    data: { publishedAt: new Date() },
  });
};

beforeAll(async () => {
  await resetDatabase();
  ctx = {
    admin: await createUser({ role: UserRole.ADMIN }),
    author: await createUser({
      role: UserRole.AUTHOR,
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@secret-author-domain.example.test',
    }),
    e1: await createUser({
      role: UserRole.EVALUATOR,
      maxActiveReviews: 500,
      firstName: 'Reviewer',
      lastName: 'Alphasecret',
    }),
    e2: await createUser({
      role: UserRole.EVALUATOR,
      maxActiveReviews: 500,
      firstName: 'Reviewer',
      lastName: 'Betasecret',
    }),
  };
  await stepUpAdmin(ctx.admin);

  const draft = await loaded('Draft');
  await prisma.issue.update({ where: { id: draft.issueId }, data: { status: 'DRAFT' } });
  const open = await loaded('Open');
  const scheduled = await loaded('Scheduled');
  await action(scheduled.issueId, 'schedule', {
    scheduledReleaseAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  // closed before release: the service only allows it when empty, so the worst case is written directly
  const abandoned = await loaded('Abandoned');
  await prisma.issue.update({ where: { id: abandoned.issueId }, data: { status: 'CLOSED' } });
  hidden.push(draft, open, scheduled, abandoned);

  released = await loaded('Released');
  expect((await releaseIssue(ctx.admin, released.issueId)).status).toBe(200);
  closedAfterRelease = await loaded('Archived');
  expect((await releaseIssue(ctx.admin, closedAfterRelease.issueId)).status).toBe(200);
  await action(closedAfterRelease.issueId, 'close');
}, 120_000);

afterAll(async () => {
  await prisma.$disconnect();
});

// --------------------------------------------------------------------------------------------------------------
describe('unreleased issues are invisible everywhere', () => {
  it('covers every issue state there is', async () => {
    const states = new Set((await prisma.issue.findMany()).map((i) => i.status));
    expect([...states].sort()).toEqual(Object.values(IssueStatus).sort());
  });

  it('never lets a "not found" be cached: the same address starts working at release', async () => {
    const f = hidden[0];
    for (const url of DIRECT(f)) {
      const res = await api().get(url);
      expect(res.status, url).toBe(404);
      expect(res.headers['cache-control'] ?? '', url).not.toMatch(/public|max-age=[1-9]/);
    }
  });

  it.each([0, 1, 2, 3])('before publication: unreleased issue %i leaks nothing', async (index) => {
    const f = hidden[index];
    for (const surface of await publicSurfaces(f)) {
      for (const marker of f.markers) {
        // the search endpoints echo nothing back, so any hit is a leak
        expect(surface.text, `${f.state} leaked by ${surface.url}`).not.toContain(marker);
      }
    }
    for (const url of DIRECT(f)) {
      expect((await api().get(url)).status, `${f.state} ${url}`).toBe(404);
    }
  });

  it.each([0, 1, 2, 3])(
    'even if an article in unreleased issue %i were marked published, it stays invisible',
    async (index) => {
      const f = hidden[index];
      await forcePublished(f);
      for (const surface of await publicSurfaces(f)) {
        for (const marker of f.markers) {
          expect(surface.text, `${f.state} leaked by ${surface.url}`).not.toContain(marker);
        }
      }
      for (const url of DIRECT(f)) {
        expect((await api().get(url)).status, `${f.state} ${url}`).toBe(404);
      }
      expect(
        (await api().get(`/api/v1/public/archive/papers?volume=${f.volume}`)).body.data,
      ).toEqual([]);
    },
  );

  it('the in-memory rule and the database filter agree on every record', async () => {
    const all = await prisma.publication.findMany({ include: { issue: true } });
    const defaultJournal = await prisma.journal.findUniqueOrThrow({ where: { slug: 'journal' } });
    const byQuery = new Set(
      (await prisma.publication.findMany({ where: publicRecordWhere(defaultJournal.id) })).map(
        (p) => p.id,
      ),
    );
    expect(all.length).toBeGreaterThanOrEqual(6);
    for (const p of all) {
      expect(isPublicRecord(p), `${p.id} (${p.issue?.status})`).toBe(byQuery.has(p.id));
    }
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('released issues are public (positive control for the leak search)', () => {
  it.each(['released', 'closed after release'])(
    'a %s issue is everywhere it should be',
    async (which) => {
      const f = which === 'released' ? released : closedAfterRelease;
      const surfaces = await publicSurfaces(f);
      const found = surfaces.filter((s) => s.text.includes(f.markers[0])).map((s) => s.url);
      expect(found).toEqual(
        expect.arrayContaining([
          '/api/v1/public/archive/papers?pageSize=50',
          '/api/v1/public/archive/issues',
          `/api/v1/public/archive/issues/${f.issueId}`,
          `/api/v1/public/archive/papers/${f.publicationId}`,
          '/rss.xml',
          `/articles/${f.publicationId}`,
        ]),
      );
      for (const url of DIRECT(f)) expect((await api().get(url)).status, url).toBe(200);
    },
  );

  it('exposes only reviewed fields: no accounts, storage keys, reviewers or workflow state', async () => {
    const detail = (await api().get(`/api/v1/public/archive/issues/${released.issueId}`)).body.data;
    expect(Object.keys(detail).sort()).toEqual([
      'articleCount',
      'articles',
      'description',
      'editorialNote',
      'guestEditors',
      'hasCover',
      'id',
      'isSpecialIssue',
      'issue',
      'releasedAt',
      'retractedCount',
      'title',
      'volume',
      'volumeYear',
    ]);
    expect(Object.keys(detail.articles[0]).sort()).toEqual([
      'abstract',
      'articleNumber',
      'authors',
      'doi',
      'endPage',
      'id',
      'isOnlineFirst',
      'isRetracted',
      'issue',
      'issueId',
      'keywords',
      'publishedAt',
      // reviewed with editorial direct publication: the fixed public notice, or null
      'reviewNotice',
      'startPage',
      'subjectCategory',
      'title',
      'volume',
    ]);
    const stored = await prisma.publication.findUniqueOrThrow({
      where: { id: released.publicationId },
      include: { issue: true, paper: true },
    });
    const secrets = [
      'secret-author-domain',
      'Alphasecret',
      'Betasecret',
      stored.cameraReadyFileKey!,
      stored.issue!.coverImageKey!,
      stored.paperId,
      stored.paper.submittingUserId,
      stored.paper.paperCode,
      'CONFIDENTIAL',
      'passwordHash',
      '"version"',
    ];
    for (const surface of await publicSurfaces(released)) {
      for (const secret of secrets) {
        const body = surface.text.split('\n{')[0]; // response headers are not part of the DTO
        expect(body, `${secret} in ${surface.url}`).not.toContain(secret);
      }
    }
  });

  it('keeps the old ?volume=&issue= links and the old volumes shape working', async () => {
    const issue = (await prisma.issue.findUniqueOrThrow({ where: { id: released.issueId } }))
      .number;
    const old = await api().get(
      `/api/v1/public/archive/papers?volume=${released.volume}&issue=${issue}`,
    );
    expect(old.body.data.map((a: { id: string }) => a.id)).toEqual([released.publicationId]);
    expect(old.body.data[0]).toMatchObject({ volume: released.volume, issue });
    const volumes = (await api().get('/api/v1/public/archive/volumes')).body.data;
    expect(volumes.find((v: { volume: number }) => v.volume === released.volume)).toEqual({
      volume: released.volume,
      issues: [{ issue, articleCount: 1 }],
    });
  });

  it('lists the most recently released issue as current, with its cover', async () => {
    const current = (await api().get('/api/v1/public/archive/current-issue')).body.data;
    expect(current.id).toBe(closedAfterRelease.issueId); // released last, then closed
    const cover = await api().get(`/api/v1/public/archive/issues/${current.id}/cover`);
    expect(cover.status).toBe(200);
    expect(cover.headers['content-type']).toBe('image/png');
  });

  it('shows the editors’ preview exactly as the public sees the issue after release', async () => {
    const issueId = await createIssue(ctx.admin, 880, 1, { editorialNote: 'A preview note' });
    await readyArticle(ctx, issueId, { title: 'Previewed Before Its Release', pages: [1, 6] });
    const preview = (await send('get', `${ARCHIVE}/issues/${issueId}/preview`)).body.data;
    expect((await api().get(`/api/v1/public/archive/issues/${issueId}`)).status).toBe(404);
    expect((await releaseIssue(ctx.admin, issueId)).status).toBe(200);
    const live = (await api().get(`/api/v1/public/archive/issues/${issueId}`)).body.data;
    // the only differences are the dates that release itself creates
    expect({
      ...live,
      releasedAt: null,
      articles: live.articles.map((a: object) => ({ ...a, publishedAt: null })),
    }).toEqual(preview);
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('Online First', () => {
  it('is public at once, and joining an unreleased issue reveals nothing about that issue', async () => {
    const paper = await acceptedPaper(ctx, { title: 'An Online First Article Joining A Draft' });
    const created = await send('post', '/api/v1/admin/publications', { paperId: paper.id });
    const id = created.body.data.publicationId as string;
    await uploadCameraReady(ctx.admin, id, await samplePdf('of-join'));
    const published = await send('post', `/api/v1/admin/publications/${id}/publish-online-first`);
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    const inList = async (url: string) =>
      (await api().get(url)).body.data.find((a: { id: string }) => a.id === id);
    expect(await inList('/api/v1/public/archive/online-first?pageSize=50')).toMatchObject({
      isOnlineFirst: true,
      volume: null,
      issueId: null,
    });

    const issueId = await createIssue(ctx.admin, 991, 77, { title: 'ZqSecretIssueZq' });
    const assigned = await send('post', `/api/v1/admin/publications/${id}/assign-issue`, {
      issueId,
      expectedVersion: 2,
    });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    const paged = await send('post', `${ARCHIVE}/issues/${issueId}/page-ranges/apply`, {
      expectedVersion: (await getIssue(ctx.admin, issueId)).version,
      firstPage: 61234,
    });
    expect(paged.status).toBe(200);

    const detail = (await api().get(`/api/v1/public/archive/papers/${id}`)).body.data;
    expect(detail).toMatchObject({
      isOnlineFirst: true,
      volume: null,
      issue: null,
      issueId: null,
      startPage: null,
      endPage: null,
    });
    const texts = await Promise.all(
      [
        '/api/v1/public/archive/papers?pageSize=50',
        '/api/v1/public/archive/online-first?pageSize=50',
        `/api/v1/public/archive/papers/${id}`,
        `/api/v1/public/archive/papers/${id}/citation?format=bibtex`,
        `/api/v1/public/archive/papers/${id}/citation?format=apa`,
        `/articles/${id}`,
        '/rss.xml',
        '/sitemap.xml',
        '/api/v1/public/archive/volumes',
        '/api/v1/public/archive/issues',
      ].map(async (url) => {
        const res = await api().get(url);
        return res.text ?? JSON.stringify(res.body);
      }),
    );
    for (const text of texts) {
      for (const secret of ['ZqSecretIssueZq', '61234', '"volume":991', 'Volume 991', issueId]) {
        expect(text).not.toContain(secret);
      }
    }
    expect(texts[3]).toContain('Advance online publication');
    expect(texts[5]).not.toContain('citation_volume');
    expect(texts[5]).not.toContain('citation_firstpage');
    // old links cannot find it through the draft's numbers either
    expect((await api().get('/api/v1/public/archive/papers?volume=991')).body.data).toEqual([]);

    expect((await releaseIssue(ctx.admin, issueId)).status).toBe(200);
    expect((await api().get(`/api/v1/public/archive/papers/${id}`)).body.data).toMatchObject({
      volume: 991,
      issue: 77,
      startPage: 61234,
      isOnlineFirst: false,
    });
    expect(await inList('/api/v1/public/archive/online-first?pageSize=50')).toBeUndefined();
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('search-engine pages, sitemap and feed', () => {
  const landing = async (id: string) => (await api().get(`/articles/${id}`)).text;
  const tags = (html: string) =>
    [...html.matchAll(/<meta name="(citation_[a-z_]+)" content="([^"]*)" \/>/g)].map(
      (m) => [m[1], m[2]] as const,
    );
  const wellFormed = (xml: string) => {
    // xmllint ships with macOS and most Linux distributions
    execFileSync('xmllint', ['--noout', '-'], { input: xml, stdio: ['pipe', 'pipe', 'pipe'] });
  };
  let special: { publicationId: string; issueId: string };

  beforeAll(async () => {
    // Multi-journal support, chunk 3 (AGENTS.md §3.6): the real admin settings route now writes the
    // Journal row directly, so this goes through it (proving the admin→public path actually works),
    // rather than writing Journal via Prisma as a chunk 2 workaround had to.
    await stepUpAdmin(ctx.admin);
    const current = await send('get', `${ARCHIVE}/settings`);
    const saved = await send('put', `${ARCHIVE}/settings`, {
      expectedVersion: current.body.data.version,
      journalName: 'Journal of "Quoted" & Careful Results',
      shortName: current.body.data.shortName,
      printIssn: '0378-5955',
      onlineIssn: '1050-124X',
      publisher: null,
      doiPrefix: null,
      publicationFrequency: null,
      issuesPerVolumeHint: null,
      licenseName: null,
      licenseUrl: null,
      contactEmail: null,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const issueId = await createIssue(ctx.admin, 555, 6);
    const article = await readyArticle(ctx, issueId, {
      title: 'Bounds Where p < 0.05 & "Quotes" Meet',
      doi: '10.1234/bounds.2026.1',
      pages: [101, 112],
      coAuthors: [
        {
          firstName: 'Grace',
          lastName: 'Hopper',
          email: 'grace@navy-theory.example.test',
          affiliation: 'Navy',
        },
      ],
    });
    expect((await releaseIssue(ctx.admin, issueId)).status).toBe(200);
    special = { publicationId: article.publicationId, issueId };
  });

  it('gives crawlers every citation tag, one per author, safely escaped', async () => {
    const res = await api().get(`/articles/${special.publicationId}`);
    expect(res.headers['content-type']).toContain('text/html');
    const html = res.text;
    const found = tags(html);
    const published = await prisma.publication.findUniqueOrThrow({
      where: { id: special.publicationId },
    });
    expect(found).toEqual([
      ['citation_title', 'Bounds Where p &lt; 0.05 &amp; &quot;Quotes&quot; Meet'],
      ['citation_author', 'Ada Lovelace'],
      ['citation_author', 'Grace Hopper'],
      [
        'citation_publication_date',
        published.publishedAt!.toISOString().slice(0, 10).replace(/-/g, '/'),
      ],
      ['citation_journal_title', 'Journal of &quot;Quoted&quot; &amp; Careful Results'],
      ['citation_issn', '1050-124X'],
      ['citation_volume', '555'],
      ['citation_issue', '6'],
      ['citation_firstpage', '101'],
      ['citation_lastpage', '112'],
      ['citation_doi', '10.1234/bounds.2026.1'],
      [
        'citation_pdf_url',
        `http://localhost:5173/api/v1/public/archive/papers/${special.publicationId}/download`,
      ],
    ]);
    expect(html).not.toContain('<script');
    expect(html).not.toMatch(/http-equiv="refresh"/i);
    expect(html).toContain(`href="http://localhost:5173/archive/${special.publicationId}"`);
    expect(html).not.toContain('navy-theory');
    // by DOI too, pointing at one canonical address
    const byDoi = await api().get(`/articles/${encodeURIComponent('10.1234/bounds.2026.1')}`);
    expect(byDoi.text).toContain(
      `<link rel="canonical" href="http://localhost:5173/articles/${special.publicationId}" />`,
    );
    const unknown = await api().get('/articles/00000000-0000-4000-8000-000000000009');
    expect(unknown.status).toBe(404);
    expect(unknown.text).toContain('noindex');
    expect((await api().get('/articles/x')).status).toBe(404);
  });

  it('has a well-formed sitemap and feed of live articles, and robots.txt allows the PDFs', async () => {
    const sitemap = (await api().get('/sitemap.xml')).text;
    const feed = (await api().get('/rss.xml')).text;
    wellFormed(sitemap);
    wellFormed(feed);
    expect(sitemap).toContain(`/articles/${special.publicationId}</loc>`);
    expect(sitemap).toContain(`/archive/issues/${special.issueId}</loc>`);
    expect(feed).toContain('<title>Bounds Where p &lt; 0.05 &amp; &quot;Quotes&quot; Meet</title>');
    for (const f of hidden) {
      expect(sitemap).not.toContain(f.issueId);
      expect(sitemap).not.toContain(f.publicationId);
      expect(feed).not.toContain(f.publicationId);
    }
    const robots = (await api().get('/robots.txt')).text;
    expect(robots).toContain('Allow: /api/v1/public/archive/');
    expect(robots).toContain('Disallow: /admin');
    expect(robots).toContain('Disallow: /api/');
    expect(robots).toContain('Sitemap: http://localhost:5173/sitemap.xml');
    expect(sitemap).toContain('<loc>http://localhost:5173/</loc>');
    expect(sitemap).toContain('<loc>http://localhost:5173/become-an-evaluator</loc>');
    for (const page of ['about', 'contact', 'privacy'])
      expect(sitemap).toContain(`<loc>http://localhost:5173/${page}</loc>`);
  });

  it('describes the site in llms.txt, and answers "/" with the same Markdown only when asked to', async () => {
    const llms = await api().get('/llms.txt');
    expect(llms.status).toBe(200);
    expect(llms.headers['content-type']).toContain('text/plain');
    expect(llms.text).toMatch(/^# \S/);
    expect(llms.text).toContain('](http://localhost:5173/archive)');
    for (const f of hidden) expect(llms.text).not.toContain(f.publicationId);

    const asked = await api().get('/').set('Accept', 'text/markdown, text/plain;q=0.5');
    expect(asked.headers['content-type']).toContain('text/markdown');
    expect(asked.text).toBe(llms.text);
    const browser = await api().get('/').set('Accept', 'text/html,*/*;q=0.8');
    expect(browser.headers['content-type']).not.toContain('text/markdown');
  });

  it('keeps a retracted article as a notice, with no full text, tags, feed or sitemap entry', async () => {
    const res = await send(
      'post',
      `/api/v1/admin/publications/${special.publicationId}/unpublish`,
      { unpublishReason: 'The central bound was found to be wrong after publication.' },
    );
    expect(res.status).toBe(200);
    const id = special.publicationId;
    const detail = (await api().get(`/api/v1/public/archive/papers/${id}`)).body.data;
    expect(detail).toMatchObject({ isRetracted: true, pdfAvailable: false, volume: 555 });
    const toc = (await api().get(`/api/v1/public/archive/issues/${special.issueId}`)).body.data;
    expect(toc).toMatchObject({ retractedCount: 1 });
    expect(toc.articles[0]).toMatchObject({ id, isRetracted: true });
    expect((await api().get(`/api/v1/public/archive/papers/${id}/download`)).status).toBe(410);
    const html = await landing(id);
    expect(html).toContain('This article has been retracted.');
    expect(tags(html)).toEqual([]);
    expect(html).not.toContain('/download');
    expect((await api().get('/sitemap.xml')).text).not.toContain(`/articles/${id}`);
    expect((await api().get('/rss.xml')).text).not.toContain(id);
  });
});
