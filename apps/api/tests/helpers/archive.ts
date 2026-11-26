import { expect } from 'vitest';
import { api, type TestUser } from './factory.js';
import { acceptedPaper, type FlowActors } from './flow.js';
import { samplePdf } from './files.js';

/** Archive workflow steps through the REAL admin routes. */
export const ARCHIVE = '/api/v1/admin/archive';

const as = (admin: TestUser) => ({
  get: (url: string) => api().get(url).set('Authorization', admin.auth),
  post: (url: string, body: object = {}) =>
    api().post(url).set('Authorization', admin.auth).send(body),
  put: (url: string, body: object = {}) =>
    api().put(url).set('Authorization', admin.auth).send(body),
});

const ok = (res: { status: number; body: unknown }, what: string, status = 200) => {
  expect(res.status, `${what}: ${JSON.stringify(res.body)}`).toBe(status);
};

export async function ensureVolume(admin: TestUser, number: number, year = 2026): Promise<string> {
  const existing = await as(admin).get(`${ARCHIVE}/volumes`);
  const found = (existing.body.data as Array<{ id: string; number: number }>).find(
    (v) => v.number === number,
  );
  if (found) return found.id;
  const res = await as(admin).post(`${ARCHIVE}/volumes`, { number, year, status: 'OPEN' });
  ok(res, 'create volume', 201);
  return res.body.data.id as string;
}

export interface TestIssue {
  id: string;
  version: number;
  status: string;
}

export async function getIssue(admin: TestUser, issueId: string) {
  const res = await as(admin).get(`${ARCHIVE}/issues/${issueId}`);
  ok(res, 'get issue');
  return res.body.data;
}

export async function createIssue(
  admin: TestUser,
  volume: number,
  number: number,
  extra: Record<string, unknown> = {},
  options: { open?: boolean } = { open: true },
): Promise<string> {
  const volumeId = await ensureVolume(admin, volume);
  const res = await as(admin).post(`${ARCHIVE}/issues`, { volumeId, number, ...extra });
  ok(res, 'create issue', 201);
  const id = res.body.data.id as string;
  if (options.open) {
    ok(await as(admin).post(`${ARCHIVE}/issues/${id}/open`, { expectedVersion: 1 }), 'open issue');
  }
  return id;
}

export const uploadCameraReady = async (admin: TestUser, publicationId: string, pdf: Buffer) => {
  const res = await api()
    .put(`/api/v1/admin/publications/${publicationId}/camera-ready`)
    .set('Authorization', admin.auth)
    .attach('cameraReadyPdf', pdf, 'final.pdf');
  ok(res, 'upload camera-ready');
  return res.body.data;
};

/** An accepted paper, placed in the issue with its camera-ready PDF and page range: ready for release. */
export async function readyArticle(
  ctx: FlowActors,
  issueId: string,
  options: {
    title?: string;
    pages?: [number, number] | null;
    pdf?: Buffer | null;
    doi?: string | null;
    articleNumber?: string | null;
    coAuthors?: Array<{ firstName: string; lastName: string; email: string; affiliation?: string }>;
  } = {},
) {
  const paper = await acceptedPaper(ctx, { title: options.title, coAuthors: options.coAuthors });
  const pages = options.pages === undefined ? null : options.pages;
  const created = await as(ctx.admin).post('/api/v1/admin/publications', {
    paperId: paper.id,
    issueId,
    doi: options.doi ?? null,
    articleNumber: options.articleNumber ?? null,
    ...(pages ? { startPage: pages[0], endPage: pages[1] } : {}),
  });
  ok(created, 'move to production', 201);
  const publicationId = created.body.data.publicationId as string;
  const pdf = options.pdf === undefined ? await samplePdf(options.title ?? 'article') : options.pdf;
  if (pdf) await uploadCameraReady(ctx.admin, publicationId, pdf);
  return { paper, publicationId, pdf: pdf as Buffer };
}

export async function releaseIssue(admin: TestUser, issueId: string) {
  const issue = await getIssue(admin, issueId);
  return as(admin).post(`${ARCHIVE}/issues/${issueId}/release`, { expectedVersion: issue.version });
}
