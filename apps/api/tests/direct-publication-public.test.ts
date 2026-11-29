import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, submitPaperViaApi, type TestUser } from './helpers/factory.js';
import { type FlowActors } from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';
import {
  ARCHIVE,
  createIssue,
  getIssue,
  readyArticle,
  releaseIssue,
  uploadCameraReady,
} from './helpers/archive.js';
import { formatApa, formatBibtex } from '../src/modules/publications/citation.service.js';
import { stepUpAdmin } from './helpers/two-factor.js';

/** What the public is told about an article that was not peer reviewed, on every public surface. */

// written out here on purpose: a change to the public wording must change a test
const NOTICE = 'Editorially accepted — not externally peer reviewed';
const REASON = 'Confidential-reason-marker: an invited commentary that skips external review.';

let ctx: FlowActors;

interface Article {
  publicationId: string;
  paperId: string;
  title: string;
}
const directArticle = async (title: string): Promise<Article> => {
  const paper = await submitPaperViaApi(ctx.author, { title });
  const row = await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } });
  const res = await api()
    .post(`/api/v1/admin/papers/${paper.id}/direct-publish`)
    .set('Authorization', ctx.admin.auth)
    .send({ reason: REASON, expectedUpdatedAt: row.updatedAt.toISOString() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { publicationId: res.body.data.publicationId, paperId: paper.id, title };
};
const publishNow = async (publicationId: string) => {
  const res = await api()
    .post(`/api/v1/admin/publications/${publicationId}/publish`)
    .set('Authorization', ctx.admin.auth)
    .attach('cameraReadyPdf', await samplePdf('public'), 'final.pdf');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};

let onlineFirst: Article;
let inIssue: Article;
let retracted: Article;
let peer: { publicationId: string; title: string };
let issueId: string;
let previewBody: { articles: Array<{ id: string; reviewNotice: string | null }> };

const get = (url: string) => api().get(url);
const article = async (id: string) => (await get(`/api/v1/public/archive/papers/${id}`)).body.data;
const citation = async (id: string, format: string): Promise<string> =>
  (await get(`/api/v1/public/archive/papers/${id}/citation?format=${format}`)).body.data.text;
const landing = async (id: string): Promise<string> => (await get(`/articles/${id}`)).text;
const feedItem = async (id: string): Promise<string> => {
  const xml = (await get('/rss.xml')).text;
  return xml.split('<item>').find((part) => part.includes(id)) ?? '';
};
const times = (text: string, part: string) => text.split(part).length - 1;

beforeAll(async () => {
  await resetDatabase();
  const person = (role: UserRole, lastName: string, extra = {}): Promise<TestUser> =>
    createUser({ role, firstName: 'Quentin', lastName, ...extra });
  ctx = {
    admin: await person(UserRole.ADMIN, 'Editorsecret'),
    author: await person(UserRole.AUTHOR, 'Authorpublic'),
    e1: await person(UserRole.EVALUATOR, 'Alphasecret', { maxActiveReviews: 50 }),
    e2: await person(UserRole.EVALUATOR, 'Betasecret', { maxActiveReviews: 50 }),
  };
  await stepUpAdmin(ctx.admin);

  onlineFirst = await directArticle('A Direct Commentary Published Online First');
  await publishNow(onlineFirst.publicationId);
  retracted = await directArticle('A Direct Commentary That Was Later Retracted');
  await publishNow(retracted.publicationId);
  expect(
    (
      await api()
        .post(`/api/v1/admin/publications/${retracted.publicationId}/unpublish`)
        .set('Authorization', ctx.admin.auth)
        .send({ unpublishReason: 'Withdrawn because of a serious factual mistake.' })
    ).status,
  ).toBe(200);

  issueId = await createIssue(ctx.admin, 401, 1);
  inIssue = await directArticle('A Direct Editorial Inside A Released Issue');
  const added = await api()
    .post(`${ARCHIVE}/issues/${issueId}/articles`)
    .set('Authorization', ctx.admin.auth)
    .send({
      expectedVersion: (await getIssue(ctx.admin, issueId)).version,
      paperId: inIssue.paperId,
    });
  expect(added.status, JSON.stringify(added.body)).toBe(200);
  await uploadCameraReady(ctx.admin, inIssue.publicationId, await samplePdf('in issue'));
  await prisma.publication.update({
    where: { id: inIssue.publicationId },
    data: { startPage: 1, endPage: 3 },
  });
  const reviewed = await readyArticle(ctx, issueId, {
    title: 'A Peer Reviewed Study In The Same Issue',
    pages: [4, 9],
  });
  peer = {
    publicationId: reviewed.publicationId,
    title: 'A Peer Reviewed Study In The Same Issue',
  };
  previewBody = (
    await get(`${ARCHIVE}/issues/${issueId}/preview`).set('Authorization', ctx.admin.auth)
  ).body.data;
  const released = await releaseIssue(ctx.admin, issueId);
  expect(released.status, JSON.stringify(released.body)).toBe(200);
}, 120_000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe('a direct publication always says so', () => {
  it('on the article, Online First, in an issue and after retraction', async () => {
    for (const a of [onlineFirst, inIssue, retracted]) {
      expect((await article(a.publicationId)).reviewNotice, a.title).toBe(NOTICE);
    }
  });

  it('in the search results, the Online First list and the issue contents, as in the preview', async () => {
    const notices = (items: Array<{ id: string; reviewNotice: string | null }>) =>
      Object.fromEntries(items.map((i) => [i.id, i.reviewNotice]));
    const search = notices((await get('/api/v1/public/archive/papers?pageSize=50')).body.data);
    const first = notices((await get('/api/v1/public/archive/online-first')).body.data);
    const toc = notices((await get(`/api/v1/public/archive/issues/${issueId}`)).body.data.articles);
    const current = notices((await get('/api/v1/public/archive/current-issue')).body.data.articles);
    expect(search[onlineFirst.publicationId]).toBe(NOTICE);
    expect(search[inIssue.publicationId]).toBe(NOTICE);
    expect(search[retracted.publicationId]).toBe(NOTICE);
    expect(first[onlineFirst.publicationId]).toBe(NOTICE);
    for (const contents of [toc, current, notices(previewBody.articles)]) {
      expect(contents[inIssue.publicationId]).toBe(NOTICE);
      expect(contents[peer.publicationId]).toBeNull();
    }
  });

  it('in both citation formats, with or without an issue', async () => {
    for (const a of [onlineFirst, inIssue, retracted]) {
      expect(await citation(a.publicationId, 'bibtex'), a.title).toContain(NOTICE);
      expect(await citation(a.publicationId, 'apa'), a.title).toContain(`[${NOTICE}]`);
    }
    // the two BibTeX notes of an Online First article stay one valid field
    const bibtex = await citation(onlineFirst.publicationId, 'bibtex');
    expect(times(bibtex, 'note = {')).toBe(1);
    expect(bibtex).toContain(`note = {Advance online publication. ${NOTICE}}`);
  });

  it('on the crawler page, as visible text and the standard description, and in the feed', async () => {
    for (const a of [onlineFirst, inIssue, retracted]) {
      const page = await landing(a.publicationId);
      expect(page, a.title).toContain(`<p><strong>${NOTICE}</strong></p>`);
      expect(page).toContain(`<meta name="description" content="${NOTICE}. `);
      expect(page).not.toMatch(/name="citation_(note|review|peer)/);
    }
    for (const a of [onlineFirst, inIssue]) {
      expect(await feedItem(a.publicationId), a.title).toContain(`<description>${NOTICE}. `);
    }
  });

  it('and a peer-reviewed article never does', async () => {
    const id = peer.publicationId;
    expect((await article(id)).reviewNotice).toBeNull();
    for (const text of [
      await citation(id, 'bibtex'),
      await citation(id, 'apa'),
      await landing(id),
      await feedItem(id),
    ]) {
      expect(text.length).toBeGreaterThan(20);
      expect(text).not.toMatch(/not externally peer reviewed/i);
    }
    expect(await landing(id)).not.toContain('name="description"');
  });

  it('leaks no reason, editor, review data or workflow field anywhere public', async () => {
    const responses = await Promise.all(
      [
        '/api/v1/public/archive/papers?pageSize=50',
        '/api/v1/public/archive/online-first',
        '/api/v1/public/archive/issues',
        `/api/v1/public/archive/issues/${issueId}`,
        '/api/v1/public/archive/current-issue',
        '/api/v1/public/archive/volumes',
        '/rss.xml',
        '/sitemap.xml',
        ...[onlineFirst, inIssue, retracted, peer].flatMap((a) => [
          `/api/v1/public/archive/papers/${a.publicationId}`,
          `/api/v1/public/archive/papers/${a.publicationId}/citation?format=bibtex`,
          `/api/v1/public/archive/papers/${a.publicationId}/citation?format=apa`,
          `/articles/${a.publicationId}`,
        ]),
      ].map(async (url) => (await get(url)).text),
    );
    const everything = responses.join('\n');
    expect(everything).toContain(NOTICE); // the search below looks at real content
    for (const secret of [
      'Confidential-reason-marker',
      'directReason',
      'reviewPath',
      'EDITORIAL_DIRECT',
      'PEER_REVIEWED',
      'Editorsecret',
      'Alphasecret',
      'Betasecret',
      ctx.admin.id,
      ctx.admin.email,
      ctx.e1.id,
      ctx.e1.email,
      'CONFIDENTIAL-EDITOR-NOTE',
      'recommendation',
      'submittingUserId',
    ]) {
      expect(everything, secret).not.toContain(secret);
    }
  });
});

describe('citation wording', () => {
  const base = {
    authors: [{ firstName: 'Ada', lastName: 'Lovelace' }],
    title: 'On notes',
    journal: 'Journal',
    year: 2026,
  };
  it('adds nothing unless there is a notice', () => {
    expect(formatBibtex({ ...base, volume: 1, issue: 1 })).not.toContain('note =');
    expect(formatApa({ ...base, volume: 1, issue: 1 })).toBe(
      'Lovelace, A. (2026). On notes. Journal, 1(1).',
    );
    expect(formatBibtex({ ...base, volume: 1, issue: 1, reviewNotice: NOTICE })).toContain(
      `note = {${NOTICE}}`,
    );
  });
});
