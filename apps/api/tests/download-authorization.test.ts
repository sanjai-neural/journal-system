import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { AssignmentStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, submitPaperViaApi, type TestUser } from './helpers/factory.js';

/**
 * Manuscript download authorization on the REAL router, role by role (Rules 8, 13, 16, 17).
 * The submitted original carries identifying PDF metadata ("Dr. Identifiable Author"); the blinded
 * copy is scrubbed. Whoever may only receive the blinded copy must never be able to obtain the original.
 */
const IDENTIFYING = 'Identifiable Author';

/** Reads the PDF document-information author, which is where identifying metadata normally lives. */
const pdfAuthor = async (bytes: Buffer): Promise<string> =>
  (await PDFDocument.load(bytes, { updateMetadata: false })).getAuthor() ?? '';

const binary = (
  res: import('superagent').Response,
  cb: (err: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('manuscript download authorization matrix', () => {
  let author: TestUser;
  let coAuthorAccount: TestUser;
  let otherAuthor: TestUser;
  let evaluator: TestUser;
  let admin: TestUser;
  let paperId: string;
  let otherPaperId: string;
  let versionId: string;
  let otherVersionId: string;
  let assignmentId: string;

  const url = (variant?: string, pid = paperId, vid = versionId) =>
    `/api/v1/papers/${pid}/versions/${vid}/download${variant ? `?file=${variant}` : ''}`;
  const get = (as: TestUser | null, path: string) => {
    const req = api().get(path).buffer(true).parse(binary);
    return as ? req.set('Authorization', as.auth) : req;
  };

  beforeAll(async () => {
    await resetDatabase();
    author = await createUser({ role: UserRole.AUTHOR });
    coAuthorAccount = await createUser({ role: UserRole.AUTHOR });
    otherAuthor = await createUser({ role: UserRole.AUTHOR });
    evaluator = await createUser({ role: UserRole.EVALUATOR });
    admin = await createUser({ role: UserRole.ADMIN });

    paperId = (
      await submitPaperViaApi(author, {
        coAuthors: [{ firstName: 'Co', lastName: 'Author', email: coAuthorAccount.email }],
      })
    ).id;
    otherPaperId = (await submitPaperViaApi(otherAuthor)).id;
    versionId = (await prisma.paperVersion.findFirstOrThrow({ where: { paperId } })).id;
    otherVersionId = (
      await prisma.paperVersion.findFirstOrThrow({ where: { paperId: otherPaperId } })
    ).id;

    const round = await prisma.reviewRound.create({
      data: {
        paperId,
        paperVersionId: versionId,
        roundNumber: 1,
        targetDeadline: new Date(Date.now() + 864e5),
      },
    });
    const assignment = await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round.id,
        evaluatorId: evaluator.id,
        slotNumber: 1,
        status: AssignmentStatus.INVITED,
        deadlineAt: new Date(Date.now() + 864e5),
      },
    });
    assignmentId = assignment.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const setAssignment = (status: AssignmentStatus) =>
    prisma.reviewAssignment.update({ where: { id: assignmentId }, data: { status } });

  describe('anonymous visitors', () => {
    it.each([undefined, 'original', 'blinded', 'rebuttal'])(
      'get 401 for variant %s',
      async (variant) => {
        const res = await get(null, url(variant));
        expect(res.status).toBe(401);
      },
    );
  });

  describe('the owning author', () => {
    it('receives the original (default), the original explicitly, and the blinded copy', async () => {
      for (const variant of [undefined, 'original', 'blinded']) {
        const res = await get(author, url(variant));
        expect(res.status, `variant ${variant}`).toBe(200);
        expect(res.headers['content-type']).toContain('application/pdf');
        expect(res.headers['content-disposition']).toContain('attachment');
      }
      const original = await get(author, url('original'));
      const blinded = await get(author, url('blinded'));
      // the fixture really carries identity in the original (so the blinded assertions are not vacuous)…
      expect(await pdfAuthor(original.body as Buffer)).toContain(IDENTIFYING);
      // …and the scrubbed blinded copy carries none, in the parsed metadata or anywhere in the raw bytes
      expect(await pdfAuthor(blinded.body as Buffer)).toBe('');
      expect((blinded.body as Buffer).toString('latin1')).not.toContain(IDENTIFYING);
    });

    it('gets 404 (not an error page) for a response letter that does not exist, and 400 for an unknown variant', async () => {
      expect((await get(author, url('rebuttal'))).status).toBe(404);
      expect((await get(author, url('everything'))).status).toBe(400);
    });
  });

  describe('everyone else with an author or evaluator role but no relationship to the paper', () => {
    it.each(['original', 'blinded', 'rebuttal', undefined])(
      'another author is refused variant %s',
      async (variant) => {
        const res = await get(otherAuthor, url(variant));
        expect(res.status).toBe(403);
      },
    );

    it('a co-author listed on the manuscript but not its submitting account is refused (ownership is the submitter)', async () => {
      expect((await get(coAuthorAccount, url('original'))).status).toBe(403);
    });

    it('an evaluator with no assignment gets DOWNLOAD_ACCESS_DENIED', async () => {
      await setAssignment(AssignmentStatus.CANCELLED);
      const res = await api().get(url()).set('Authorization', evaluator.auth);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('DOWNLOAD_ACCESS_DENIED');
    });
  });

  describe('administrators', () => {
    it('may fetch the original and the blinded copy of any paper', async () => {
      for (const variant of [undefined, 'original', 'blinded']) {
        expect((await get(admin, url(variant))).status, `variant ${variant}`).toBe(200);
      }
      expect((await get(admin, url('original', otherPaperId, otherVersionId))).status).toBe(200);
    });
  });

  describe('an assigned evaluator — access follows the assignment lifecycle', () => {
    const expectations: Array<[AssignmentStatus, number]> = [
      [AssignmentStatus.INVITED, 403],
      [AssignmentStatus.DECLINED, 403],
      [AssignmentStatus.CANCELLED, 403],
      [AssignmentStatus.ACCEPTED, 200],
      [AssignmentStatus.IN_PROGRESS, 200],
      [AssignmentStatus.SUBMITTED, 200],
    ];
    it.each(expectations)('assignment %s → HTTP %i', async (status, expected) => {
      await setAssignment(status);
      const res = await get(evaluator, url());
      expect(res.status).toBe(expected);
    });

    it('receives ONLY the scrubbed blinded copy — never the original, whatever variant is requested', async () => {
      await setAssignment(AssignmentStatus.ACCEPTED);

      const byDefault = await get(evaluator, url());
      expect(byDefault.status).toBe(200);
      expect(byDefault.headers['content-disposition']).toContain('-blinded.pdf');
      expect(await pdfAuthor(byDefault.body as Buffer)).toBe('');
      expect((byDefault.body as Buffer).toString('latin1')).not.toContain(IDENTIFYING);

      const original = await get(author, url('original'));
      expect((byDefault.body as Buffer).equals(original.body as Buffer)).toBe(false);

      expect((await get(evaluator, url('blinded'))).status).toBe(200);
      for (const variant of ['original', 'rebuttal']) {
        const refused = await api().get(url(variant)).set('Authorization', evaluator.auth);
        expect(refused.status, `variant ${variant}`).toBe(403);
        expect(refused.body.error.code).toBe('DOWNLOAD_ACCESS_DENIED');
      }
      expect((await get(evaluator, url('everything'))).status).toBe(400);
    });

    it('is bound to the exact paper: an assignment on paper A grants nothing on paper B', async () => {
      await setAssignment(AssignmentStatus.ACCEPTED);
      const res = await api()
        .get(url(undefined, otherPaperId, otherVersionId))
        .set('Authorization', evaluator.auth);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('DOWNLOAD_ACCESS_DENIED');
    });

    it('cannot mix a version id from one paper with another paper id (404, no information about either)', async () => {
      await setAssignment(AssignmentStatus.ACCEPTED);
      const res = await api()
        .get(url(undefined, paperId, otherVersionId))
        .set('Authorization', evaluator.auth);
      expect(res.status).toBe(404);
    });
  });

  describe('every successful download is audited with the actor and variant', () => {
    it('records who downloaded which variant', async () => {
      await setAssignment(AssignmentStatus.ACCEPTED);
      const before = await prisma.auditLog.count({
        where: { action: 'MANUSCRIPT_DOWNLOADED', entityId: versionId },
      });
      await get(evaluator, url());
      await get(author, url('original'));
      const entries = await prisma.auditLog.findMany({
        where: { action: 'MANUSCRIPT_DOWNLOADED', entityId: versionId },
        orderBy: { createdAt: 'asc' },
      });
      expect(entries.length).toBeGreaterThanOrEqual(before + 2);
      const details = entries
        .slice(-2)
        .map((e) => ({ role: e.userRole, variant: (e.details as { variant: string }).variant }));
      expect(details).toEqual([
        { role: 'EVALUATOR', variant: 'blinded' },
        { role: 'AUTHOR', variant: 'original' },
      ]);
    });
  });
});
