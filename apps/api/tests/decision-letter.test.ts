import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { renderDecisionLetter } from '../src/modules/papers/decision-letter.pdf.js';
import { FontStack } from '../src/utils/pdf-fonts.js';
import { wrapText } from '../src/utils/pdf-text.js';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  api,
  continueWithPanel,
  createUser,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';
import { decide, reviewBody, reviewedPaper, type FlowActors } from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';
import { extractPdf, inflatedStreams } from './helpers/pdf.js';

/** The author's downloadable decision letter (Phase D1): the editors' letter and anonymised comments, nothing more. */
const SENTENCE =
  'Thank you for submitting your work; the reviewers found the topic timely and the method promising.';
const LONG_TOKEN = 'https://example.org/' + 'a'.repeat(160);
const LETTER = [
  SENTENCE,
  '',
  ...Array.from(
    { length: 70 },
    (_, i) =>
      `Point ${i + 1}: please clarify the experimental setup, the datasets used and the statistical tests applied in this study.`,
  ),
  '',
  `A very long reference that has no spaces at all: ${LONG_TOKEN}`,
  '',
  'Greek and Polish letters in the letter must not break the document: Παπαδόπουλος, Łukasz.',
].join('\n');

const binary = (
  response: import('superagent').Response,
  callback: (err: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  response.on('data', (c: Buffer) => chunks.push(c));
  response.on('end', () => callback(null, Buffer.concat(chunks)));
};

describe('wrapText (pure)', () => {
  it('keeps paragraph breaks and breaks over-long tokens so nothing exceeds the line width', async () => {
    const doc = await PDFDocument.create();
    const input = `First paragraph here.\n\nSecond ${'x'.repeat(300)} end`;
    const stack = await FontStack.create(doc, [input]);
    const lines = wrapText(input, stack, 11, 300);
    expect(lines).toContain('');
    expect(lines[0]).toBe('First paragraph here.');
    for (const l of lines) expect(stack.width(l, 11, 'regular')).toBeLessThanOrEqual(300 + 0.01);
    expect(lines.join('').replace(/\s/g, '')).toContain('x'.repeat(300));
  });
});

describe('renderDecisionLetter (pure)', () => {
  it('notes a revised decision and handles a round without reviewers', async () => {
    const buffer = await renderDecisionLetter({
      journalName: 'Journal of Advanced Academic Research',
      paperCode: 'JRN-2026-0042',
      title: 'A Study',
      roundNumber: 2,
      versionNumber: 2,
      decisionLabel: 'Accept',
      decidedAt: new Date('2026-05-01T10:00:00Z'),
      revisionDeadline: null,
      isRevisedDecision: true,
      letter: 'We are pleased to accept your manuscript.',
      reviews: [],
    });
    const { text } = await extractPdf(buffer);
    expect(text).toContain('Accept (revised decision)');
    expect(text).toContain('without external reviewers');
    expect(text).not.toContain('Revision due');
  });
});

describe('GET /papers/:paperId/decision-letter', () => {
  let ctx: FlowActors;
  let other: TestUser;
  let paperId: string;
  let paperCode: string;

  const letter = (id: string, query = '', as: TestUser = ctx.author) =>
    api()
      .get(`/api/v1/papers/${id}/decision-letter${query}`)
      .set('Authorization', as.auth)
      .buffer(true)
      .parse(binary);

  beforeAll(async () => {
    await resetDatabase();
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({
        role: UserRole.AUTHOR,
        firstName: 'Xenia',
        lastName: 'Identifiable',
        email: 'xenia@letter-authors.example.test',
      }),
      e1: await createUser({
        role: UserRole.EVALUATOR,
        firstName: 'Ines',
        lastName: 'Alvarez',
        email: 'ines@alvarez-lab.example.org',
        maxActiveReviews: 50,
      }),
      e2: await createUser({
        role: UserRole.EVALUATOR,
        firstName: 'Omar',
        lastName: 'Haddad',
        email: 'omar@haddad-lab.example.net',
        maxActiveReviews: 50,
      }),
    };
    other = await createUser({ role: UserRole.AUTHOR });
    const flow = await reviewedPaper(ctx, { title: 'Short Title For The Letter' });
    paperId = flow.paper.id;
    paperCode = flow.paper.paperCode;
    // an editors-only rating exists, so a leak of it would show
    await api()
      .put(`/api/v1/admin/assignments/${flow.a1}/quality-rating`)
      .set('Authorization', ctx.admin.auth)
      .send({ rating: 2, note: 'PRIVATE-QUALITY-NOTE-letter' });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('says so when no decision has been issued yet, and audits nothing', async () => {
    const res = await letter(paperId);
    expect(res.status).toBe(404);
    expect(await prisma.auditLog.count({ where: { action: 'DECISION_LETTER_DOWNLOADED' } })).toBe(
      0,
    );
  });

  describe('after the editors decide', () => {
    beforeAll(async () => {
      expect(
        (
          await decide(ctx.admin, paperId, 'MINOR_REVISION', {
            decisionLetter: LETTER,
            revisionDeadlineDays: 30,
          })
        ).status,
      ).toBe(201);
    });

    it('streams a multi-page PDF with the letter, the decision, the deadline and the anonymised comments', async () => {
      const res = await letter(paperId);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toContain(
        `decision-letter-${paperCode}-round-1.pdf`,
      );
      expect(res.headers['cache-control']).toContain('no-store');
      const body = res.body as Buffer;
      expect(body.subarray(0, 5).toString()).toBe('%PDF-');

      const doc = await PDFDocument.load(body);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(2); // 70 points + comments cannot fit one page

      const extracted = await extractPdf(body);
      const runs = extracted.runs;
      const text = extracted.text;
      expect(text).toContain('Editorial decision');
      expect(text).toContain(paperCode);
      expect(text).toContain('Minor revision');
      expect(text).toContain('Revision due');
      expect(text).toContain(SENTENCE);
      expect(text).toContain('Point 70:');
      expect(text).toContain('Reviewer 1');
      expect(text).toContain('Reviewer 2');
      expect(text).toContain('The methodology is sound'); // the reviewers' author-visible comments
      expect(text).toContain('Page 1 of ' + doc.getPageCount());
      expect(text).toContain(`Page ${doc.getPageCount()} of ${doc.getPageCount()}`);
      // the unbreakable token is wrapped, not cut off: all of it is present across lines
      expect(runs.join('').replace(/\s/g, '')).toContain(LONG_TOKEN);
      // Greek and Polish are printed as written, and line breaks stayed line breaks (no stray "?")
      expect(text.replace(/\s/g, '')).toContain('Παπαδόπουλος,Łukasz.'.replace(/\s/g, ''));
      expect(text).not.toContain('?');
    });

    it('contains no identities, scores, recommendations, confidential comments or ratings', async () => {
      const body = (await letter(paperId)).body as Buffer;
      const extracted = await extractPdf(body);
      const readable = extracted.text;
      const everything =
        body.toString('latin1') + inflatedStreams(body) + readable + JSON.stringify(extracted.info);
      for (const secret of [
        'Ines',
        'Alvarez',
        'Omar',
        'Haddad',
        ctx.e1.email,
        ctx.e2.email,
        'Xenia',
        'Identifiable',
        'E1-CONFIDENTIAL-EDITOR-NOTE',
        'E2-CONFIDENTIAL-EDITOR-NOTE',
        'E1-remark-0', // score remarks are not part of the letter
        'PRIVATE-QUALITY-NOTE',
        'recommend',
      ]) {
        expect(everything, `letter must not contain ${secret}`).not.toContain(secret);
      }
      expect(readable.length).toBeGreaterThan(500); // the checks above ran against real text, not empty output
    });

    it('selects a round, and rejects unknown, malformed and out-of-range rounds', async () => {
      expect((await letter(paperId, '?round=1')).status).toBe(200);
      expect((await letter(paperId, '?round=2')).status).toBe(404);
      for (const query of ['?round=0', '?round=abc', '?round=1.5', '?round=100', '?x=1']) {
        expect((await letter(paperId, query)).status, query).toBe(400);
      }
      expect((await letter('not-a-uuid')).status).toBe(400);
    });

    it('audits each download with the manuscript code and round only', async () => {
      const entries = await prisma.auditLog.findMany({
        where: { action: 'DECISION_LETTER_DOWNLOADED' },
      });
      expect(entries.length).toBeGreaterThanOrEqual(2);
      expect(entries[0]).toMatchObject({
        userId: ctx.author.id,
        userRole: 'AUTHOR',
        entityId: paperId,
      });
      expect(entries[0].details).toEqual({ paperCode, roundNumber: 1 });
    });

    it('belongs to the owning author alone', async () => {
      expect((await api().get(`/api/v1/papers/${paperId}/decision-letter`)).status).toBe(401);
      const audited = await prisma.auditLog.count({
        where: { action: 'DECISION_LETTER_DOWNLOADED' },
      });
      for (const who of [other, ctx.e1, ctx.admin]) {
        expect((await letter(paperId, '', who)).status).toBe(403);
      }
      expect((await letter('00000000-0000-4000-8000-000000000000')).status).toBe(404);
      expect(await prisma.auditLog.count({ where: { action: 'DECISION_LETTER_DOWNLOADED' } })).toBe(
        audited,
      );
    });
  });

  it('has no letter for a manuscript that was never decided', async () => {
    const fresh = await submitPaperViaApi(ctx.author, {
      title: 'A Manuscript That Has Not Been Decided Yet',
    });
    expect((await letter(fresh.id)).status).toBe(404);
  });

  it("names the paper's own journal, never the platform default (AGENTS.md §3.6)", async () => {
    const otherJournal = await prisma.journal.create({
      data: { slug: 'letter-journal', name: 'The Letter Journal', shortName: 'TLJ' },
    });
    const flow = await reviewedPaper(ctx, {
      title: 'A Manuscript Submitted To A Different Journal',
      journalId: otherJournal.id,
    });
    expect(
      (
        await decide(ctx.admin, flow.paper.id, 'MINOR_REVISION', {
          decisionLetter: 'We are pleased to request a minor revision.',
        })
      ).status,
    ).toBe(201);
    const res = await letter(flow.paper.id);
    expect(res.status).toBe(200);
    const { text } = await extractPdf(res.body as Buffer);
    expect(text).toContain('The Letter Journal');
    expect(text).not.toContain('Journal of Advanced Academic Research');
  });
});

describe('GET /evaluator/assignments/:assignmentId/decision-letter (evaluator continuity design §6.2)', () => {
  let ctx: FlowActors;
  let paperId: string;
  let r1a1: string;
  let r2a1: string;

  const evalLetter = (as: TestUser, assignmentId: string, round: number) =>
    api()
      .get(`/api/v1/evaluator/assignments/${assignmentId}/decision-letter?round=${round}`)
      .set('Authorization', as.auth)
      .buffer(true)
      .parse(binary);

  beforeAll(async () => {
    await resetDatabase();
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({ role: UserRole.AUTHOR }),
      e1: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 50 }),
      e2: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 50 }),
    };
    const flow = await reviewedPaper(ctx, { title: 'Evaluator Letter Access Study' });
    paperId = flow.paper.id;
    r1a1 = flow.a1;
    expect((await decide(ctx.admin, paperId, 'MINOR_REVISION')).status).toBe(201);

    const unique = Math.random().toString(36).slice(2);
    await api()
      .post(`/api/v1/papers/${paperId}/revisions`)
      .set('Authorization', ctx.author.auth)
      .attach('manuscript', await samplePdf(`evl-original-${unique}`), 'revised.pdf')
      .attach('blindedManuscript', await samplePdf(`evl-blinded-${unique}`), 'revised-blinded.pdf')
      .attach('rebuttalLetter', await samplePdf(`evl-response-${unique}`), 'response.pdf')
      .field('changeSummary', 'Addressed every reviewer comment in the resubmission.')
      .field('blindedConfirmed', 'true');

    const cont = await continueWithPanel(ctx.admin, paperId);
    const r2 = cont.body.data.assignments as Array<{ assignmentId: string; evaluatorId: string }>;
    r2a1 = r2.find((a) => a.evaluatorId === ctx.e1.id)!.assignmentId;
    await api()
      .post(`/api/v1/evaluator/assignments/${r2a1}/respond`)
      .set('Authorization', ctx.e1.auth)
      .send({ action: 'ACCEPT' });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("streams round 1's letter with only the caller's own round-1 comments, refuses round 2 (current/in-progress), and is closed to a stranger", async () => {
    const res = await evalLetter(ctx.e1, r2a1, 1);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    const { text } = await extractPdf(res.body as Buffer);
    expect(text).toContain('E1: The methodology'); // reviewBody's own commentsForAuthor tag
    expect(text).not.toContain('E2: The methodology'); // never the peer's

    expect((await evalLetter(ctx.e1, r2a1, 2)).status).toBe(403); // current round, no letter yet
    expect((await evalLetter(ctx.e1, r2a1, 99)).status).toBe(403); // a future round, same guard
    expect((await evalLetter(ctx.e1, r2a1, 0)).status).toBe(400); // invalid query (min 1)
    expect((await evalLetter(ctx.e2, r1a1, 1)).status).toBe(403); // not this evaluator's assignment
    expect(
      (await api().get(`/api/v1/evaluator/assignments/${r1a1}/decision-letter?round=1`)).status,
    ).toBe(401);
  });
});
