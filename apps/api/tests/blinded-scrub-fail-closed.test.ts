import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  addCoAuthor,
  api,
  assignEvaluators,
  createDraft,
  createUser,
  screenPaper,
  submitPaperViaApi,
  uploadFiles,
  acceptAssignment,
  type TestUser,
} from './helpers/factory.js';
import { decide, reviewedPaper, acceptedPaper, type FlowActors } from './helpers/flow.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import {
  HIDDEN_NAME,
  containsText,
  corruptDocx,
  corruptPdf,
  docxWithHiddenIdentity,
  encryptedPdf,
  pdfWithHiddenIdentity,
  sampleDocx,
  samplePdf,
  zipBombDocx,
} from './helpers/files.js';
import {
  BlindedFileRejectedError,
  FileSanitizerService,
} from '../src/modules/papers/file-sanitizer.service.js';
import * as scrubPool from '../src/modules/papers/file-sanitizer.pool.js';

/**
 * Rule 8 (double-blind): the blinded copy FAILS CLOSED.
 *
 * If a blinded manuscript cannot be anonymised AND independently verified, the upload is refused with a clear, safe
 * message and nothing is stored: no row, no file, no leaking audit entry. A blinded file that did not pass the check can
 * never be submitted, assigned or served to an evaluator, and there is no fallback to the original anywhere.
 */

const storageRoot = (): string =>
  path.join(
    process.env.UPLOAD_BASE_DIR ?? path.join(os.tmpdir(), 'journal-test-storage'),
    'manuscripts',
  );

/** Every file stored for a paper, as paths relative to its folder. */
const storedFiles = (paperId: string): string[] => {
  const root = path.join(storageRoot(), paperId);
  if (!fs.existsSync(root)) return [];
  const walk = (dir: string): string[] =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((e) =>
        e.isDirectory()
          ? walk(path.join(dir, e.name))
          : [path.relative(root, path.join(dir, e.name))],
      );
  return walk(root).sort();
};

const readStored = (fileKey: string): Buffer =>
  fs.readFileSync(
    path.join(
      process.env.UPLOAD_BASE_DIR ?? path.join(os.tmpdir(), 'journal-test-storage'),
      fileKey,
    ),
  );

/** Text of every part of a .docx (lower-cased names kept) so "the name is nowhere" is a real assertion. */
const allDocxText = async (buffer: Buffer): Promise<string> => {
  const zip = await JSZip.loadAsync(buffer);
  const parts: string[] = [];
  for (const [name, entry] of Object.entries(zip.files)) {
    if (!entry.dir) parts.push(name, await entry.async('string').catch(() => ''));
  }
  return parts.join('\n');
};

const rejectionAudit = (paperId: string) =>
  prisma.auditLog.findMany({
    where: { action: 'BLINDED_MANUSCRIPT_REJECTED', entityId: paperId },
  });

/**
 * Rewrites a version row the way old data would look (locked rows cannot be updated while the immutability trigger is
 * on, so it is switched off for this one statement in the TEST database and always switched back on).
 */
async function patchVersion(
  versionId: string,
  patch: { blindedScrubVerifiedAt?: Date | null; blindedFileKey?: string },
): Promise<void> {
  await prisma.$executeRawUnsafe(
    'ALTER TABLE "PaperVersion" DISABLE TRIGGER trg_guard_paper_version',
  );
  try {
    await prisma.paperVersion.update({ where: { id: versionId }, data: patch });
  } finally {
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "PaperVersion" ENABLE TRIGGER trg_guard_paper_version',
    );
  }
}

const binary = (
  res: import('superagent').Response,
  cb: (err: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('blinded manuscript anonymisation fails closed (Rule 8)', () => {
  let ctx: FlowActors;

  const newDraft = async (): Promise<{ id: string; paperCode: string }> => {
    const draft = await createDraft(ctx.author);
    await addCoAuthor(ctx.author, draft.id, { authorOrder: 1, isCorresponding: true });
    return draft;
  };

  beforeAll(async () => {
    await resetDatabase();
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({ role: UserRole.AUTHOR }),
      e1: await createUser({ role: UserRole.EVALUATOR }),
      e2: await createUser({ role: UserRole.EVALUATOR }),
    };
    await stepUpAdmin(ctx.admin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('the scrub itself, on real files', () => {
    it('removes a PDF author from every place a PDF keeps it, including the unlinked XMP packets', async () => {
      for (const objectStreams of [false, true]) {
        const input = await pdfWithHiddenIdentity(HIDDEN_NAME, 'Body text', { objectStreams });
        const { buffer } = await FileSanitizerService.scrubBlinded(input, 'pdf');

        expect(containsText(buffer, HIDDEN_NAME), `object streams: ${objectStreams}`).toBe(false);
        expect(containsText(buffer, 'xmpmeta')).toBe(false);
        expect(containsText(buffer, '/Author')).toBe(false);
        const parsed = await PDFDocument.load(buffer, { updateMetadata: false });
        expect(parsed.getAuthor() ?? '').toBe('');
        expect(parsed.getCreator() ?? '').toBe('');
        expect(parsed.getProducer() ?? '').toBe('');
        expect(parsed.getSubject() ?? '').toBe('');
        expect(parsed.getPageCount()).toBe(1);
      }
    });

    it('removes author, company, tracked-change, comment and people names from a DOCX, in any part, prefix or quote style', async () => {
      const input = await docxWithHiddenIdentity();
      expect(await allDocxText(input)).toContain(HIDDEN_NAME); // the fixture really is identifying

      const { buffer } = await FileSanitizerService.scrubBlinded(input, 'docx');
      const text = await allDocxText(buffer);
      expect(text).not.toContain(HIDDEN_NAME);
      expect(text).not.toContain('0123456789abcdef'); // the identity-provider user id
      expect(text).not.toMatch(/thumbnail/i);
      const zip = await JSZip.loadAsync(buffer);
      expect(zip.file('word/document.xml')).not.toBeNull(); // still a Word document
      await expect(FileSanitizerService.verifyDocx(buffer)).resolves.toBeUndefined();
    });

    it('accepts a clean file, and a PDF that has no document information at all', async () => {
      const clean = await FileSanitizerService.scrubBlinded(await samplePdf('clean'), 'pdf');
      await expect(FileSanitizerService.verifyPdf(clean.buffer)).resolves.toBeUndefined();

      const bare = await PDFDocument.create({ updateMetadata: false });
      bare.addPage([200, 200]);
      const noInfo = Buffer.from(await bare.save({ useObjectStreams: false }));
      const result = await FileSanitizerService.scrubBlinded(noInfo, 'pdf');
      expect((await PDFDocument.load(result.buffer)).getPageCount()).toBe(1);

      const docx = await FileSanitizerService.scrubBlinded(await sampleDocx('clean docx'), 'docx');
      await expect(FileSanitizerService.verifyDocx(docx.buffer)).resolves.toBeUndefined();
    });

    it.each([
      ['an encrypted PDF', () => encryptedPdf(), 'pdf', 'ENCRYPTED'],
      ['a corrupt PDF', async () => corruptPdf(), 'pdf', undefined],
      ['a corrupt DOCX', () => corruptDocx(), 'docx', 'CORRUPT'],
      ['a DOCX that expands beyond the permitted size', () => zipBombDocx(), 'docx', 'TOO_LARGE'],
    ] as const)(
      'refuses %s and never hands back the original bytes',
      async (_label, make, type, reason) => {
        const input = await make();
        const outcome = await FileSanitizerService.scrubBlinded(input, type).then(
          (r) => ({ resolved: r }),
          (e: unknown) => ({ rejected: e }),
        );
        expect('resolved' in outcome, 'a refused file must reject, not resolve').toBe(false);
        const error = (outcome as { rejected: unknown }).rejected;
        expect(error).toBeInstanceOf(BlindedFileRejectedError);
        expect((error as BlindedFileRejectedError).statusCode).toBe(422);
        expect((error as BlindedFileRejectedError).code).toBe('BLINDED_FILE_NOT_ANONYMISABLE');
        if (reason) expect((error as BlindedFileRejectedError).reason).toBe(reason);
      },
      30000,
    );

    it('refuses when the scrub throws', async () => {
      vi.spyOn(FileSanitizerService, 'scrubPdf').mockRejectedValue(
        new Error('boom: parser exploded'),
      );
      const error = await FileSanitizerService.scrubBlinded(await samplePdf('x'), 'pdf').catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(BlindedFileRejectedError);
      expect((error as BlindedFileRejectedError).message).not.toContain('boom');
    });

    it('refuses when the scrub does not finish in time', async () => {
      vi.spyOn(FileSanitizerService, 'scrubPdf').mockImplementation(
        () => new Promise<Buffer>(() => {}),
      );
      const started = Date.now();
      const error = await FileSanitizerService.scrubBlinded(await samplePdf('x'), 'pdf', {
        timeoutMs: 100,
      }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BlindedFileRejectedError);
      expect((error as BlindedFileRejectedError).reason).toBe('TIMEOUT');
      expect(Date.now() - started).toBeLessThan(2000);
    });

    it('does not trust the scrub: an unchanged, still-identifying output, or an empty one, is refused', async () => {
      const pdf = await pdfWithHiddenIdentity();
      vi.spyOn(FileSanitizerService, 'scrubPdf').mockResolvedValue(pdf); // "scrubbed" = unchanged
      const unchangedPdf = await FileSanitizerService.scrubBlinded(pdf, 'pdf').catch(
        (e: unknown) => e,
      );
      expect((unchangedPdf as BlindedFileRejectedError).reason).toBe('NOT_VERIFIED');

      const docx = await docxWithHiddenIdentity();
      vi.spyOn(FileSanitizerService, 'scrubDocx').mockResolvedValue(docx);
      const unchangedDocx = await FileSanitizerService.scrubBlinded(docx, 'docx').catch(
        (e: unknown) => e,
      );
      expect((unchangedDocx as BlindedFileRejectedError).reason).toBe('NOT_VERIFIED');

      vi.spyOn(FileSanitizerService, 'scrubPdf').mockResolvedValue(Buffer.alloc(0));
      const empty = await FileSanitizerService.scrubBlinded(pdf, 'pdf').catch((e: unknown) => e);
      expect((empty as BlindedFileRejectedError).reason).toBe('EMPTY');
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('draft upload through the real router', () => {
    it('refuses a blinded file whose scrub throws: 422, a safe message, and NOTHING stored', async () => {
      // The scrub now runs in a worker thread (file-sanitizer.pool.ts): mocking FileSanitizerService itself
      // would not be seen by that separate thread, so this mocks the pool's own entry point instead — exactly
      // what a worker-boundary failure (crash, OOM) looks like to its caller. The underlying cause (whatever
      // it was) never crosses the worker boundary as free text in the first place: only the classified reason
      // does (file-sanitizer.worker.mts posts {ok:false, reason}, never the raw error) — covered directly by
      // "refuses when the scrub throws" above, at the FileSanitizerService unit level.
      const draft = await newDraft();
      vi.spyOn(scrubPool, 'scrubBlindedInWorker').mockRejectedValue(
        new BlindedFileRejectedError('NOT_VERIFIED'),
      );
      const res = await uploadFiles(ctx.author, draft.id, {
        manuscript: await samplePdf('orig'),
        blinded: await samplePdf('blind'),
      });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('BLINDED_FILE_NOT_ANONYMISABLE');
      expect(res.body.error.message).toMatch(/could not be anonymised and was not saved/);
      expect(res.body.error.message).toMatch(/Export it again|print it/i); // tells the author what to do
      expect(JSON.stringify(res.body)).not.toContain(HIDDEN_NAME);

      expect(await prisma.paperVersion.count({ where: { paperId: draft.id } })).toBe(0);
      expect(storedFiles(draft.id)).toEqual([]);
      expect(
        await prisma.auditLog.count({
          where: {
            action: 'MANUSCRIPT_UPLOADED',
            entityType: 'PaperVersion',
            details: { path: ['paperId'], equals: draft.id },
          },
        }),
      ).toBe(0);

      // the refusal is audited, with nothing that reveals file contents
      const audit = await rejectionAudit(draft.id);
      expect(audit).toHaveLength(1);
      expect(audit[0].details).toEqual({
        paperId: draft.id,
        paperCode: draft.paperCode,
        reason: 'NOT_VERIFIED',
        context: 'DRAFT_UPLOAD',
      });
      const serialised = JSON.stringify(audit);
      for (const secret of [HIDDEN_NAME, 'blinded.pdf', 'manuscript.pdf']) {
        expect(serialised).not.toContain(secret);
      }
    });

    it('refuses a blinded file whose scrub never finishes: 422 within the time limit, nothing stored', async () => {
      // The real pool-level timeout (terminating a stuck worker) is covered end to end, with a real heavy
      // PDF and no mocking at all, by file-sanitizer-pool.test.ts. This test is about the HTTP-level
      // contract once a TIMEOUT happens — unaffected by which layer produced it.
      const draft = await newDraft();
      vi.spyOn(scrubPool, 'scrubBlindedInWorker').mockRejectedValue(
        new BlindedFileRejectedError('TIMEOUT'),
      );
      const started = Date.now();
      const res = await uploadFiles(ctx.author, draft.id, {
        manuscript: await samplePdf('orig'),
        blinded: await samplePdf('blind'),
      });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('BLINDED_FILE_NOT_ANONYMISABLE');
      expect(Date.now() - started).toBeLessThan(8000);
      expect(await prisma.paperVersion.count({ where: { paperId: draft.id } })).toBe(0);
      expect(storedFiles(draft.id)).toEqual([]);
      expect((await rejectionAudit(draft.id))[0].details).toMatchObject({ reason: 'TIMEOUT' });
    });

    it.each([
      [
        'an encrypted PDF',
        async () => ({ buffer: await encryptedPdf(), ext: 'pdf' as const }),
        'ENCRYPTED',
      ],
      ['a corrupt PDF', async () => ({ buffer: corruptPdf(), ext: 'pdf' as const }), undefined],
      [
        'a corrupt DOCX',
        async () => ({ buffer: await corruptDocx(), ext: 'docx' as const }),
        'CORRUPT',
      ],
    ])('refuses %s as the blinded copy', async (_label, make, reason) => {
      const draft = await newDraft();
      const { buffer, ext } = await make();
      const original = ext === 'pdf' ? await samplePdf('orig') : await sampleDocx('orig');
      const res = await uploadFiles(ctx.author, draft.id, {
        manuscript: original,
        blinded: buffer,
        ext,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.error.code).toBe('BLINDED_FILE_NOT_ANONYMISABLE');
      expect(await prisma.paperVersion.count({ where: { paperId: draft.id } })).toBe(0);
      expect(storedFiles(draft.id)).toEqual([]);
      const audit = await rejectionAudit(draft.id);
      expect(audit).toHaveLength(1);
      if (reason) expect(audit[0].details).toMatchObject({ reason });
    });

    it('leaves an earlier good draft, and its files, exactly as they were when a replacement is refused', async () => {
      const draft = await newDraft();
      const good = await uploadFiles(ctx.author, draft.id, {
        manuscript: await samplePdf('first original'),
        blinded: await samplePdf('first blinded'),
      });
      expect(good.status, JSON.stringify(good.body)).toBe(201);
      const before = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: draft.id } });
      const filesBefore = storedFiles(draft.id);
      const blindedBytes = readStored(before.blindedFileKey);

      vi.spyOn(scrubPool, 'scrubBlindedInWorker').mockRejectedValue(
        new BlindedFileRejectedError('NOT_VERIFIED'),
      );
      const bad = await uploadFiles(ctx.author, draft.id, {
        manuscript: await samplePdf('second original'),
        blinded: await samplePdf('second blinded'),
      });
      expect(bad.status).toBe(422);
      vi.restoreAllMocks();

      const after = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: draft.id } });
      expect(after).toEqual(before);
      expect(storedFiles(draft.id)).toEqual(filesBefore);
      expect(readStored(after.blindedFileKey).equals(blindedBytes)).toBe(true);
      await expect(
        FileSanitizerService.verifyPdf(readStored(after.blindedFileKey)),
      ).resolves.toBeUndefined();
    });

    it('stores a PDF blinded copy with no trace of the hidden author, and keeps the original untouched', async () => {
      const draft = await newDraft();
      const original = await pdfWithHiddenIdentity(HIDDEN_NAME, 'orig');
      const res = await uploadFiles(ctx.author, draft.id, {
        manuscript: original,
        blinded: await pdfWithHiddenIdentity(HIDDEN_NAME, 'blind'),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: draft.id } });

      expect(version.blindedScrubVerifiedAt).toBeInstanceOf(Date);
      const blinded = readStored(version.blindedFileKey);
      expect(containsText(blinded, HIDDEN_NAME)).toBe(false);
      expect(containsText(blinded, 'xmpmeta')).toBe(false);
      expect(readStored(version.manuscriptFileKey).equals(original)).toBe(true);

      const upload = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'MANUSCRIPT_UPLOADED', entityId: version.id },
      });
      expect(upload.details).toMatchObject({ blindedMetadataScrubbed: true });
    });

    it('stores a DOCX blinded copy with no trace of the hidden author', async () => {
      const draft = await newDraft();
      const res = await uploadFiles(ctx.author, draft.id, {
        manuscript: await sampleDocx('orig'),
        blinded: await docxWithHiddenIdentity(HIDDEN_NAME, 'blind'),
        ext: 'docx',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: draft.id } });
      expect(version.blindedScrubVerifiedAt).toBeInstanceOf(Date);
      expect(await allDocxText(readStored(version.blindedFileKey))).not.toContain(HIDDEN_NAME);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('submission requires a verified blinded copy', () => {
    it('does not treat a missing blinded copy, or an unverified one, as ready', async () => {
      const draft = await newDraft();
      const originalOnly = await uploadFiles(ctx.author, draft.id, {
        manuscript: await samplePdf('o'),
      });
      expect(originalOnly.status).toBe(201);
      const checklist = await api()
        .get(`/api/v1/papers/${draft.id}/validate`)
        .set('Authorization', ctx.author.auth);
      expect(checklist.body.data.isReadyToSubmit).toBe(false);
      const submitNoBlind = await api()
        .post(`/api/v1/papers/${draft.id}/submit`)
        .set('Authorization', ctx.author.auth);
      expect(submitNoBlind.status).toBe(422);

      // a blinded file stored without a verification record (as before this check existed)
      const good = await uploadFiles(ctx.author, draft.id, {
        manuscript: await samplePdf('o2'),
        blinded: await samplePdf('b2'),
      });
      expect(good.status).toBe(201);
      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: draft.id } });
      await prisma.paperVersion.update({
        where: { id: version.id },
        data: { blindedScrubVerifiedAt: null },
      });

      const unverified = await api()
        .get(`/api/v1/papers/${draft.id}/validate`)
        .set('Authorization', ctx.author.auth);
      expect(unverified.body.data.isReadyToSubmit).toBe(false);
      expect(unverified.body.data.blockers.join(' ')).toMatch(/anonymity check/);
      const submit = await api()
        .post(`/api/v1/papers/${draft.id}/submit`)
        .set('Authorization', ctx.author.auth);
      expect(submit.status).toBe(422);
      expect(submit.body.error.code).toBe('BLINDED_FILE_NOT_ANONYMISABLE');
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe(
        PaperStatus.DRAFT,
      );
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('revision upload through the real router', () => {
    it('refuses a revision whose blinded copy cannot be anonymised: no new version, status unchanged, nothing stored', async () => {
      const flow = await reviewedPaper(ctx, {
        title: 'Revision Gate For A Blinded Manuscript Copy',
      });
      const decision = await decide(ctx.admin, flow.paper.id, 'MINOR_REVISION');
      expect(decision.status, JSON.stringify(decision.body)).toBe(201);

      const filesBefore = storedFiles(flow.paper.id);
      const revise = async () =>
        api()
          .post(`/api/v1/papers/${flow.paper.id}/revisions`)
          .set('Authorization', ctx.author.auth)
          .attach('manuscript', await samplePdf('rev original'), 'revised.pdf')
          .attach('blindedManuscript', await samplePdf('rev blinded'), 'revised-blinded.pdf')
          .attach('rebuttalLetter', await samplePdf('rev response'), 'response.pdf')
          .field(
            'changeSummary',
            'Addressed every reviewer point; the methods section was rewritten in full.',
          )
          .field('blindedConfirmed', 'true');

      vi.spyOn(scrubPool, 'scrubBlindedInWorker').mockRejectedValue(
        new BlindedFileRejectedError('NOT_VERIFIED'),
      );
      const refused = await revise();
      expect(refused.status, JSON.stringify(refused.body)).toBe(422);
      expect(refused.body.error.code).toBe('BLINDED_FILE_NOT_ANONYMISABLE');
      vi.restoreAllMocks();

      expect(await prisma.paperVersion.count({ where: { paperId: flow.paper.id } })).toBe(1);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: flow.paper.id } })).status).toBe(
        PaperStatus.REVISION_REQUIRED,
      );
      expect(storedFiles(flow.paper.id)).toEqual(filesBefore);
      expect((await rejectionAudit(flow.paper.id))[0].details).toMatchObject({
        context: 'REVISION_UPLOAD',
        reason: 'NOT_VERIFIED',
      });

      // the same revision succeeds once the file can be anonymised
      const accepted = await revise();
      expect(accepted.status, JSON.stringify(accepted.body)).toBe(201);
      const v2 = await prisma.paperVersion.findFirstOrThrow({
        where: { paperId: flow.paper.id, versionNumber: 2 },
      });
      expect(v2.blindedScrubVerifiedAt).toBeInstanceOf(Date);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('assignment and serving to evaluators', () => {
    let paperId: string;
    let versionId: string;
    let assignmentId: string;
    let blindedBytes: Buffer;
    let originalBytes: Buffer;

    const serve = (as: TestUser, url: string) =>
      api().get(url).set('Authorization', as.auth).buffer(true).parse(binary);
    const evaluatorManuscript = () =>
      serve(ctx.e1, `/api/v1/evaluator/assignments/${assignmentId}/manuscript`);
    const versionDownload = (query = '') =>
      serve(ctx.e1, `/api/v1/papers/${paperId}/versions/${versionId}/download${query}`);

    beforeAll(async () => {
      const paper = await submitPaperViaApi(ctx.author, {
        title: 'Serving Only Verified Blinded Manuscripts To Evaluators',
      });
      paperId = paper.id;
      await screenPaper(ctx.admin, paperId);
      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId } });
      versionId = version.id;
      blindedBytes = readStored(version.blindedFileKey);
      originalBytes = readStored(version.manuscriptFileKey);

      // gate 1: assignment refuses an unverified blinded copy and creates nothing
      await patchVersion(versionId, { blindedScrubVerifiedAt: null });
      const refused = await assignEvaluators(ctx.admin, paperId, [ctx.e1, ctx.e2]);
      expect(refused.status, JSON.stringify(refused.body)).toBe(409);
      expect(refused.body.error.code).toBe('BLINDED_FILE_NOT_ANONYMISABLE');
      expect(await prisma.reviewRound.count({ where: { paperId } })).toBe(0);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paperId } })).status).toBe(
        PaperStatus.AWAITING_REVIEWER_ASSIGNMENT,
      );
    });

    it('assigns once the blinded copy is verified, then serves exactly that copy', async () => {
      // the verification the upload path would have written
      await patchVersion(versionId, { blindedScrubVerifiedAt: new Date() });
      const assigned = await assignEvaluators(ctx.admin, paperId, [ctx.e1, ctx.e2]);
      expect(assigned.status, JSON.stringify(assigned.body)).toBe(201);
      assignmentId = (assigned.body.data.assignments as Array<{ assignmentId: string }>)[0]
        .assignmentId;
      expect((await acceptAssignment(ctx.e1, assignmentId)).status).toBe(200);

      for (const res of [
        await evaluatorManuscript(),
        await versionDownload(),
        await versionDownload('?file=blinded'),
      ]) {
        expect(res.status).toBe(200);
        expect((res.body as Buffer).equals(blindedBytes)).toBe(true);
        expect((res.body as Buffer).equals(originalBytes)).toBe(false);
      }
      const page = await api()
        .get(`/api/v1/evaluator/assignments/${assignmentId}`)
        .set('Authorization', ctx.e1.auth);
      expect(page.body.data.hasBlindedManuscript).toBe(true);
    });

    it('never serves the original to an evaluator, whatever is asked', async () => {
      for (const query of ['?file=original', '?file=rebuttal']) {
        const res = await versionDownload(query);
        expect(res.status).toBe(403);
        expect(Buffer.isBuffer(res.body) && (res.body as Buffer).equals(originalBytes)).toBe(false);
      }
    });

    it('refuses to serve a blinded copy that never passed the check, and does not fall back to the original', async () => {
      await patchVersion(versionId, { blindedScrubVerifiedAt: null });
      try {
        for (const res of [
          await evaluatorManuscript(),
          await versionDownload(),
          await versionDownload('?file=blinded'),
        ]) {
          expect(res.status).toBe(403);
          const body = Buffer.isBuffer(res.body)
            ? (res.body as Buffer)
            : Buffer.from(JSON.stringify(res.body));
          expect(body.equals(originalBytes)).toBe(false);
          expect(body.equals(blindedBytes)).toBe(false);
        }
        const page = await api()
          .get(`/api/v1/evaluator/assignments/${assignmentId}`)
          .set('Authorization', ctx.e1.auth);
        expect(page.body.data.hasBlindedManuscript).toBe(false);
      } finally {
        await patchVersion(versionId, { blindedScrubVerifiedAt: new Date() });
      }
    });

    it('does not fall back to the original when the blinded file is missing altogether', async () => {
      const saved = await prisma.paperVersion.findUniqueOrThrow({ where: { id: versionId } });
      await patchVersion(versionId, { blindedFileKey: '' });
      try {
        for (const res of [
          await evaluatorManuscript(),
          await versionDownload(),
          await versionDownload('?file=blinded'),
        ]) {
          expect(res.status).toBe(403);
          const body = Buffer.isBuffer(res.body)
            ? (res.body as Buffer)
            : Buffer.from(JSON.stringify(res.body));
          expect(body.equals(originalBytes)).toBe(false);
        }
      } finally {
        await patchVersion(versionId, { blindedFileKey: saved.blindedFileKey });
      }
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('the public archive', () => {
    it('serves only the camera-ready PDF, never the original or the blinded manuscript', async () => {
      const paper = await acceptedPaper(ctx, {
        title: 'Archive Never Serves Manuscript Source Files',
      });
      const created = await api()
        .post('/api/v1/admin/publications')
        .set('Authorization', ctx.admin.auth)
        .send({
          paperId: paper.id,
          doi: '10.1000/journal.2026.9001',
          startPage: 1,
          endPage: 9,
        });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const cameraReady = await samplePdf('camera-ready-final');
      const published = await api()
        .post(`/api/v1/admin/publications/${created.body.data.publicationId}/publish`)
        .set('Authorization', ctx.admin.auth)
        .attach('cameraReadyPdf', cameraReady, 'final.pdf');
      expect(published.status, JSON.stringify(published.body)).toBe(200);

      const res = await api()
        .get(`/api/v1/public/archive/papers/${created.body.data.publicationId}/download`)
        .buffer(true)
        .parse(binary);
      expect(res.status).toBe(200);
      expect((res.body as Buffer).equals(cameraReady)).toBe(true);
      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: paper.id } });
      expect((res.body as Buffer).equals(readStored(version.manuscriptFileKey))).toBe(false);
      expect((res.body as Buffer).equals(readStored(version.blindedFileKey))).toBe(false);
    });
  });
});
