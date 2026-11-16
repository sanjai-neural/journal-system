import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { renderReviewCertificate } from '../src/modules/reviews/review-certificate.pdf.js';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  api,
  assignEvaluators,
  createUser,
  screenPaper,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';

/** Review history and the certificate of reviewing (Phase D1). Double-blind and editorial confidentiality are absolute. */
const CRITERIA = [
  'RESEARCH_ORIGINALITY',
  'TECHNICAL_QUALITY',
  'METHODOLOGY',
  'RESULTS_ANALYSIS',
  'WRITING_PRESENTATION',
  'REFERENCES_CITATIONS',
] as const;
const CONFIDENTIAL = 'CONFIDENTIAL-NOTE-for-editors-only';
const FOR_AUTHOR = 'Author-facing remarks about the evaluation of section four and the dataset.';
const AUTHOR_FIRST = 'Xenia';
const AUTHOR_LAST = 'Identifiable';
const AUTHOR_AFFILIATION = 'Secret Author Institute of Technology';
const TITLE = 'A Distinctive Title About Certificates And Reviewing';

/**
 * pdf-lib deflates page content and stores standard-font text as hex strings. This inflates every stream and decodes
 * those strings, so assertions run against what a reader would actually see (and cannot pass vacuously on compressed bytes).
 */
const inflatedStreams = (buffer: Buffer): string =>
  [...buffer.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
    .map((m) => {
      const raw = Buffer.from(m[1], 'latin1');
      try {
        return zlib.inflateSync(raw).toString('latin1');
      } catch {
        return raw.toString('latin1');
      }
    })
    .join('\n');

const pdfText = (buffer: Buffer): string =>
  [...inflatedStreams(buffer).matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)]
    .map((m) => Buffer.from(m[1], 'hex').toString('latin1'))
    .join('\n');

describe('evaluator review history and certificate', () => {
  let admin: TestUser;
  let author: TestUser;
  let e1: TestUser;
  let e2: TestUser;
  let a1: string;
  let a2: string;
  let paperCode: string;

  const get = (path: string, as: TestUser) =>
    api().get(`/api/v1/evaluator${path}`).set('Authorization', as.auth);

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({
      role: UserRole.AUTHOR,
      firstName: AUTHOR_FIRST,
      lastName: AUTHOR_LAST,
      affiliation: AUTHOR_AFFILIATION,
      email: 'xenia@author-secret.example.test',
    });
    e1 = await createUser({
      role: UserRole.EVALUATOR,
      firstName: 'Ines',
      lastName: 'Alvarez',
      maxActiveReviews: 20,
    });
    e2 = await createUser({
      role: UserRole.EVALUATOR,
      firstName: 'Omar',
      lastName: 'Haddad',
      maxActiveReviews: 20,
    });

    const paper = await submitPaperViaApi(author, { title: TITLE });
    paperCode = paper.paperCode;
    await screenPaper(admin, paper.id);
    const res = await assignEvaluators(admin, paper.id, [e1, e2]);
    [a1, a2] = (res.body.data.assignments as Array<{ assignmentId: string }>).map(
      (a) => a.assignmentId,
    );
    await acceptAssignment(e1, a1);
    await acceptAssignment(e2, a2);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('is closed to anonymous callers, authors and administrators', async () => {
    for (const path of ['/history', `/assignments/${a1}/certificate`]) {
      expect((await api().get(`/api/v1/evaluator${path}`)).status).toBe(401);
      expect((await get(path, author)).status).toBe(403);
      expect((await get(path, admin)).status).toBe(403);
    }
  });

  it('starts empty, and a certificate is refused until the review is submitted', async () => {
    const history = await get('/history', e1);
    expect(history.status).toBe(200);
    expect(history.body.data).toEqual({
      totalSubmitted: 0,
      onTimeCount: 0,
      averageTurnaroundDays: null,
      items: [],
    });

    const early = await get(`/assignments/${a1}/certificate`, e1);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('ASSIGNMENT_STATUS_CONFLICT');
    expect(
      await prisma.auditLog.count({ where: { action: 'REVIEW_CERTIFICATE_DOWNLOADED' } }),
    ).toBe(0);
  });

  describe('after evaluator 1 submits (evaluator 2 has not)', () => {
    beforeAll(async () => {
      const res = await api()
        .post(`/api/v1/evaluator/assignments/${a1}/review`)
        .set('Authorization', e1.auth)
        .send({
          recommendation: 'MAJOR_REVISION',
          scores: CRITERIA.map((criterion) => ({ criterion, score: 3, remarks: 'ok' })),
          commentsForAuthor: FOR_AUTHOR,
          confidentialComments: CONFIDENTIAL,
        });
      expect(res.status).toBe(201);
    });

    it('lists only the evaluator’s own submitted review, with their own recommendation', async () => {
      const res = await get('/history', e1);
      expect(res.status).toBe(200);
      expect(res.body.data.totalSubmitted).toBe(1);
      expect(res.body.data.onTimeCount).toBe(1);
      expect(res.body.data.items[0]).toMatchObject({
        assignmentId: a1,
        paperCode,
        paperTitle: TITLE,
        roundNumber: 1,
        versionNumber: 1,
        recommendation: 'MAJOR_REVISION',
        submittedOnTime: true,
        certificateAvailable: true,
      });
      expect((await get('/history', e2)).body.data.items).toEqual([]);
    });

    it('flags a late submission and averages the turnaround', async () => {
      await prisma.reviewAssignment.update({
        where: { id: a1 },
        data: { deadlineAt: new Date(Date.now() - 24 * 3600 * 1000) },
      });
      const res = await get('/history', e1);
      expect(res.body.data.items[0].submittedOnTime).toBe(false);
      expect(res.body.data.onTimeCount).toBe(0);
      expect(typeof res.body.data.averageTurnaroundDays).toBe('number');
    });

    it('never exposes authors, the other evaluator, scores, comments or storage details in the history', async () => {
      const text = JSON.stringify((await get('/history', e1)).body);
      for (const secret of [
        AUTHOR_FIRST,
        AUTHOR_LAST,
        AUTHOR_AFFILIATION,
        'author-secret',
        'Omar',
        'Haddad',
        e2.email,
        CONFIDENTIAL,
        FOR_AUTHOR,
      ]) {
        expect(text, `must not contain ${secret}`).not.toContain(secret);
      }
      expect(text).not.toMatch(
        /"(authors?|submittingUser|evaluatorId|slotNumber|scores?|storageKey|confidentialComments|commentsForAuthor)"/i,
      );
    });

    it('streams a real PDF certificate that names the evaluator and the manuscript code and nothing else about the work', async () => {
      const res = await get(`/assignments/${a1}/certificate`, e1)
        .buffer(true)
        .parse((response, callback) => {
          const chunks: Buffer[] = [];
          response.on('data', (c: Buffer) => chunks.push(c));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toContain(`review-certificate-${paperCode}.pdf`);
      expect(res.headers['cache-control']).toContain('no-store');
      const body = res.body as Buffer;
      expect(body.subarray(0, 5).toString()).toBe('%PDF-');
      expect((await PDFDocument.load(body)).getPageCount()).toBe(1);

      const text = pdfText(body);
      expect(text).toContain('Ines Alvarez');
      expect(text).toContain(paperCode);
      expect(text).toContain('Certificate of Reviewing');
      const everything = body.toString('latin1') + inflatedStreams(body) + text;
      for (const secret of [
        TITLE,
        AUTHOR_FIRST,
        AUTHOR_LAST,
        AUTHOR_AFFILIATION,
        'author-secret',
        'Omar',
        'Haddad',
        CONFIDENTIAL,
        FOR_AUTHOR,
        'MAJOR_REVISION',
        'Major',
      ]) {
        expect(everything, `certificate must not contain ${secret}`).not.toContain(secret);
      }
    });

    it('audits each certificate download without copying anything beyond the manuscript code', async () => {
      const entries = await prisma.auditLog.findMany({
        where: { action: 'REVIEW_CERTIFICATE_DOWNLOADED' },
      });
      expect(entries.length).toBeGreaterThanOrEqual(1);
      expect(entries[0]).toMatchObject({ userId: e1.id, userRole: 'EVALUATOR', entityId: a1 });
      expect(entries[0].details).toEqual({ paperCode });
    });

    it('treats another evaluator’s assignment, an unknown id and a malformed id alike', async () => {
      const others = await get(`/assignments/${a1}/certificate`, e2);
      expect(others.status).toBe(404);
      const unknown = await get(
        '/assignments/00000000-0000-4000-8000-000000000000/certificate',
        e1,
      );
      expect(unknown.status).toBe(404);
      expect(unknown.body.error.code).toBe(others.body.error.code);
      expect((await get('/assignments/not-a-uuid/certificate', e1)).status).toBe(400);
      // evaluator 2 has not submitted: refused, and nothing was audited for them
      expect((await get(`/assignments/${a2}/certificate`, e2)).status).toBe(409);
      expect(
        await prisma.auditLog.count({
          where: { action: 'REVIEW_CERTIFICATE_DOWNLOADED', userId: e2.id },
        }),
      ).toBe(0);
    });
  });

  it('renders a certificate for names outside the Latin-1 range instead of failing', async () => {
    const buffer = await renderReviewCertificate({
      journalName: 'Journal of Advanced Academic Research',
      evaluatorName: 'Łukasz Παπαδόπουλος 王小明',
      paperCode: 'JRN-2026-0001',
      roundNumber: 2,
      submittedAt: new Date('2026-03-01T10:00:00Z'),
      issuedAt: new Date('2026-04-01T10:00:00Z'),
      reference: 'CERT-ABCD1234',
    });
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdfText(buffer)).toContain('JRN-2026-0001');
  });
});
