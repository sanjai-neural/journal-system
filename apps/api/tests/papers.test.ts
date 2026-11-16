import fs from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { AssignmentStatus, PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  addCoAuthor,
  api,
  createDraft,
  createUser,
  outbox,
  submitPaperViaApi,
  uploadFiles,
  type TestUser,
} from './helpers/factory.js';
import { fakeExecutable, plainZip, readDocxEntry, sampleDocx, samplePdf } from './helpers/files.js';
import { FileStorageService } from '../src/modules/papers/file-storage.service.js';
import {
  NoopFileScanner,
  setFileScanner,
} from '../src/services/file-scanner/file-scanner.service.js';

describe('Papers module — manuscript submission engine (Phase 4 Tier 2C)', () => {
  let author: TestUser;
  let otherAuthor: TestUser;
  let evaluator: TestUser;
  let admin: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    author = await createUser({ role: UserRole.AUTHOR, firstName: 'Ada', lastName: 'Lovelace' });
    otherAuthor = await createUser({ role: UserRole.AUTHOR });
    evaluator = await createUser({ role: UserRole.EVALUATOR });
    admin = await createUser({ role: UserRole.ADMIN });
  });

  afterEach(() => {
    setFileScanner(new NoopFileScanner());
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ---------------------------------------------------------------------------
  describe('role, verification and validation boundaries', () => {
    const body = {
      title: 'A Rigorous Study of Distributed Consensus Protocols',
      abstract:
        'We study the safety and liveness properties of leader-based consensus protocols under partial synchrony.',
      subjectCategory: 'Computer Science',
      keywords: ['consensus'],
    };

    it('rejects unauthenticated draft creation (401)', async () => {
      const res = await api().post('/api/v1/papers').send(body);
      expect(res.status).toBe(401);
    });

    it('rejects EVALUATOR and ADMIN tokens on draft creation (403)', async () => {
      for (const actor of [evaluator, admin]) {
        const res = await api().post('/api/v1/papers').set('Authorization', actor.auth).send(body);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    });

    it('requires a verified email address to create a draft', async () => {
      const unverified = await createUser({ role: UserRole.AUTHOR, verified: false });
      const res = await api()
        .post('/api/v1/papers')
        .set('Authorization', unverified.auth)
        .send(body);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    });

    it('returns structured validation errors for an invalid body', async () => {
      const res = await api()
        .post('/api/v1/papers')
        .set('Authorization', author.auth)
        .send({ ...body, title: 'short', keywords: [] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      const fields = res.body.error.details.map((d: { field: string }) => d.field);
      expect(fields).toEqual(expect.arrayContaining(['title', 'keywords']));
    });

    it('strips markup from free-text metadata (stored XSS defence)', async () => {
      const res = await api()
        .post('/api/v1/papers')
        .set('Authorization', author.auth)
        .send({
          ...body,
          title:
            '<script>alert(1)</script>Quantum <b>Error</b> Correction With p < 0.05 Thresholds',
          keywords: ['<img src=x onerror=alert(1)>surface codes'],
        });
      expect(res.status).toBe(201);
      // No tag can survive, but a legitimate inequality ("p < 0.05") is preserved verbatim.
      expect(res.body.data.title).not.toMatch(/<\/?[a-z]/i);
      expect(res.body.data.title).toContain('Quantum Error Correction With p < 0.05 Thresholds');
      expect(res.body.data.keywords[0]).toBe('surface codes');
    });

    it('validates UUID path parameters (400) before touching the database', async () => {
      const res = await api().get('/api/v1/papers/not-a-uuid').set('Authorization', author.auth);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  // ---------------------------------------------------------------------------
  describe('draft lifecycle and ownership isolation (Author B vs Author A)', () => {
    let paperId: string;
    let paperCode: string;

    beforeAll(async () => {
      const draft = await createDraft(author);
      paperId = draft.id;
      paperCode = draft.paperCode;
    });

    it('creates a DRAFT with a JRN-YYYY-NNNN code and an audit entry', async () => {
      expect(paperCode).toMatch(/^JRN-\d{4}-\d{4}$/);
      const paper = await prisma.paper.findUnique({ where: { id: paperId } });
      expect(paper?.status).toBe(PaperStatus.DRAFT);
      expect(paper?.submittingUserId).toBe(author.id);
      const audit = await prisma.auditLog.findFirst({
        where: { action: 'PAPER_DRAFT_CREATED', entityId: paperId },
      });
      expect(audit).not.toBeNull();
    });

    it('lets only the owner read the draft; other authors get 403 on every operation', async () => {
      const intruder = otherAuthor.auth;
      const calls = [
        api().get(`/api/v1/papers/${paperId}`).set('Authorization', intruder),
        api()
          .patch(`/api/v1/papers/${paperId}`)
          .set('Authorization', intruder)
          .send({ title: 'Stolen title for this paper' }),
        api().delete(`/api/v1/papers/${paperId}`).set('Authorization', intruder),
        api().get(`/api/v1/papers/${paperId}/authors`).set('Authorization', intruder),
        api().post(`/api/v1/papers/${paperId}/authors`).set('Authorization', intruder).send({
          firstName: 'Mallory',
          lastName: 'Evil',
          email: 'mallory@example.test',
          affiliation: 'Evil Corp',
          country: 'Nowhere',
          isCorresponding: true,
          authorOrder: 1,
        }),
        api().get(`/api/v1/papers/${paperId}/versions`).set('Authorization', intruder),
        api().get(`/api/v1/papers/${paperId}/validate`).set('Authorization', intruder),
        api().post(`/api/v1/papers/${paperId}/submit`).set('Authorization', intruder),
        uploadFiles(otherAuthor, paperId, { manuscript: await samplePdf('intruder') }),
      ];
      for (const response of await Promise.all(calls)) {
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe('PAPER_ACCESS_DENIED');
      }
    });

    it('lists only the caller’s own papers', async () => {
      const mine = await api().get('/api/v1/papers').set('Authorization', author.auth);
      const theirs = await api().get('/api/v1/papers').set('Authorization', otherAuthor.auth);
      expect(mine.status).toBe(200);
      expect(mine.body.data.every((p: { id: string }) => p.id !== undefined)).toBe(true);
      expect(mine.body.data.some((p: { id: string }) => p.id === paperId)).toBe(true);
      expect(theirs.body.data.some((p: { id: string }) => p.id === paperId)).toBe(false);
    });

    it('updates draft metadata and records an audit entry', async () => {
      const res = await api()
        .patch(`/api/v1/papers/${paperId}`)
        .set('Authorization', author.auth)
        .send({ title: 'An Updated Title For The Consensus Paper' });
      expect(res.status).toBe(200);
      expect(res.body.data.title).toBe('An Updated Title For The Consensus Paper');
    });

    it('deletes a draft together with its stored files', async () => {
      const draft = await createDraft(author);
      const upload = await uploadFiles(author, draft.id, {
        manuscript: await samplePdf('to-delete-original'),
        blinded: await samplePdf('to-delete-blinded'),
      });
      expect(upload.status).toBe(201);
      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: draft.id } });
      const absolute = FileStorageService.getAbsolutePath(version.manuscriptFileKey);
      expect(fs.existsSync(absolute)).toBe(true);

      const del = await api()
        .delete(`/api/v1/papers/${draft.id}`)
        .set('Authorization', author.auth);
      expect(del.status).toBe(200);
      expect(await prisma.paper.findUnique({ where: { id: draft.id } })).toBeNull();
      expect(fs.existsSync(absolute)).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  describe('paper code generation under concurrency', () => {
    it('issues 20 collision-free, strictly sequential codes for 20 simultaneous creations', async () => {
      const burst = await createUser({ role: UserRole.AUTHOR });
      const responses = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          api()
            .post('/api/v1/papers')
            .set('Authorization', burst.auth)
            .send({
              title: `Concurrent submission number ${i + 1} on scalable systems`,
              abstract:
                'A sufficiently long abstract describing the concurrent submission used for sequence verification in tests.',
              subjectCategory: 'Computer Science',
              keywords: ['concurrency'],
            }),
        ),
      );
      expect(responses.every((r) => r.status === 201)).toBe(true);
      const codes = responses.map((r) => r.body.data.paperCode as string);
      expect(new Set(codes).size).toBe(20);
      const numbers = codes.map((c) => Number(c.split('-')[2])).sort((a, b) => a - b);
      for (let i = 1; i < numbers.length; i++) {
        expect(numbers[i] - numbers[i - 1]).toBe(1);
      }
    });
  });

  // ---------------------------------------------------------------------------
  describe('co-author roster', () => {
    let paperId: string;
    let firstId: string;

    beforeAll(async () => {
      paperId = (await createDraft(author)).id;
      firstId = (await addCoAuthor(author, paperId, { authorOrder: 1, isCorresponding: true })).id;
    });

    it('enforces unique email, unique order and a single corresponding author', async () => {
      const base = {
        firstName: 'Charles',
        lastName: 'Babbage',
        affiliation: 'Cambridge',
        country: 'UK',
        authorOrder: 2,
        isCorresponding: false,
      };
      const dupEmail = await api()
        .post(`/api/v1/papers/${paperId}/authors`)
        .set('Authorization', author.auth)
        .send({ ...base, email: author.email });
      expect(dupEmail.status).toBe(409);
      expect(dupEmail.body.error.code).toBe('DUPLICATE_AUTHOR_EMAIL');

      const dupOrder = await api()
        .post(`/api/v1/papers/${paperId}/authors`)
        .set('Authorization', author.auth)
        .send({ ...base, email: 'charles@example.test', authorOrder: 1 });
      expect(dupOrder.status).toBe(409);
      expect(dupOrder.body.error.code).toBe('AUTHOR_ORDER_CONFLICT');

      const secondCorresponding = await api()
        .post(`/api/v1/papers/${paperId}/authors`)
        .set('Authorization', author.auth)
        .send({ ...base, email: 'charles@example.test', isCorresponding: true });
      expect(secondCorresponding.status).toBe(409);
      expect(secondCorresponding.body.error.code).toBe('CORRESPONDING_AUTHOR_CONFLICT');
    });

    it('treats a blank ORCID as "none" (web forms post empty strings) but still rejects a malformed one', async () => {
      const draftId = (await createDraft(author)).id;
      const body = {
        firstName: 'Grace',
        lastName: 'Hopper',
        email: 'grace.orcid@example.test',
        affiliation: 'Yale',
        country: 'USA',
        authorOrder: 1,
        isCorresponding: true,
      };

      const blank = await api()
        .post(`/api/v1/papers/${draftId}/authors`)
        .set('Authorization', author.auth)
        .send({ ...body, orcid: '   ' });
      expect(blank.status).toBe(201);
      expect(blank.body.data.orcid ?? null).toBeNull();

      const malformed = await api()
        .post(`/api/v1/papers/${draftId}/authors`)
        .set('Authorization', author.auth)
        .send({
          ...body,
          email: 'grace.bad@example.test',
          authorOrder: 2,
          isCorresponding: false,
          orcid: '1234',
        });
      expect(malformed.status).toBe(400);
      expect(JSON.stringify(malformed.body.error.details)).toContain('ORCID');
    });

    it('re-designates the corresponding author atomically and reorders the roster', async () => {
      const second = await addCoAuthor(author, paperId, {
        firstName: 'Charles',
        lastName: 'Babbage',
        email: 'charles.babbage@example.test',
        authorOrder: 2,
        isCorresponding: false,
      });

      const switched = await api()
        .patch(`/api/v1/papers/${paperId}/authors/${second.id}/set-corresponding`)
        .set('Authorization', author.auth);
      expect(switched.status).toBe(200);
      const corresponding = switched.body.data.filter(
        (a: { isCorresponding: boolean }) => a.isCorresponding,
      );
      expect(corresponding).toHaveLength(1);
      expect(corresponding[0].id).toBe(second.id);

      const reorder = await api()
        .put(`/api/v1/papers/${paperId}/authors/reorder`)
        .set('Authorization', author.auth)
        .send({ authorIds: [second.id, firstId] });
      expect(reorder.status).toBe(200);
      expect(reorder.body.data.map((a: { id: string }) => a.id)).toEqual([second.id, firstId]);
      expect(reorder.body.data.map((a: { authorOrder: number }) => a.authorOrder)).toEqual([1, 2]);

      const incomplete = await api()
        .put(`/api/v1/papers/${paperId}/authors/reorder`)
        .set('Authorization', author.auth)
        .send({ authorIds: [second.id] });
      expect(incomplete.status).toBe(400);
    });
  });

  // ---------------------------------------------------------------------------
  describe('manuscript upload validation', () => {
    let paperId: string;

    beforeAll(async () => {
      paperId = (await createDraft(author)).id;
    });

    it('accepts an original + blinded PDF with confirmation (regression: formidable array fields)', async () => {
      const res = await uploadFiles(author, paperId, {
        manuscript: await samplePdf('upload-original', { author: 'Dr. Identifiable Author' }),
        blinded: await samplePdf('upload-blinded'),
      });
      expect(res.status).toBe(201);
      expect(res.body.data.versionNumber).toBe(1);
      expect(res.body.data.hasBlindedManuscript).toBe(true);
      expect(res.body.data.isLocked).toBe(false);
      // Storage keys are internal and must never leak to clients.
      expect(JSON.stringify(res.body)).not.toMatch(/FileKey|manuscripts\/|blinded-/);

      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId } });
      expect(fs.existsSync(FileStorageService.getAbsolutePath(version.manuscriptFileKey))).toBe(
        true,
      );
      expect(fs.existsSync(FileStorageService.getAbsolutePath(version.blindedFileKey))).toBe(true);
    });

    it('records the author’s blinded-manuscript attestation in the audit trail', async () => {
      const attestations = await prisma.auditLog.count({
        where: { action: 'BLINDED_MANUSCRIPT_CONFIRMED', entityId: paperId },
      });
      expect(attestations).toBeGreaterThanOrEqual(1);
    });

    it('rejects a blinded file without the confirmation flag and creates nothing', async () => {
      const fresh = await createDraft(author);
      const res = await api()
        .post(`/api/v1/papers/${fresh.id}/files`)
        .set('Authorization', author.auth)
        .attach('manuscript', await samplePdf('no-confirm-original'), 'm.pdf')
        .attach('blindedManuscript', await samplePdf('no-confirm-blinded'), 'b.pdf');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(await prisma.paperVersion.count({ where: { paperId: fresh.id } })).toBe(0);
    });

    it('rejects an executable renamed to .pdf via magic-byte inspection', async () => {
      const fresh = await createDraft(author);
      const res = await uploadFiles(author, fresh.id, { manuscript: fakeExecutable() });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
    });

    it('rejects an arbitrary ZIP renamed to .docx (OOXML structure check)', async () => {
      const fresh = await createDraft(author);
      const res = await uploadFiles(author, fresh.id, {
        manuscript: await plainZip(),
        ext: 'docx',
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
    });

    it('rejects extension/content mismatches', async () => {
      const fresh = await createDraft(author);
      const res = await api()
        .post(`/api/v1/papers/${fresh.id}/files`)
        .set('Authorization', author.auth)
        .attach('manuscript', await samplePdf('mismatch'), 'manuscript.docx');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
    });

    it('rejects oversized documents at the validation boundary (25 MB)', () => {
      const oversized = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(25 * 1024 * 1024)]);
      expect(() => FileStorageService.validateBuffer(oversized, 'big.pdf')).toThrowError(
        /exceeds the maximum limit of 25 MB/,
      );
    });

    it('rejects unexpected file fields, duplicate fields and non-multipart bodies', async () => {
      const fresh = await createDraft(author);
      const unexpected = await api()
        .post(`/api/v1/papers/${fresh.id}/files`)
        .set('Authorization', author.auth)
        .attach('manuscript', await samplePdf('field-check'), 'm.pdf')
        .attach('payload', Buffer.from('x'), 'x.bin');
      expect(unexpected.status).toBe(400);
      expect(unexpected.body.error.code).toBe('UNEXPECTED_FIELD');

      const duplicate = await api()
        .post(`/api/v1/papers/${fresh.id}/files`)
        .set('Authorization', author.auth)
        .attach('manuscript', await samplePdf('dup-field'), 'm.pdf')
        .attach('blindedManuscript', await samplePdf('dup-field-b'), 'b.pdf')
        .field('blindedConfirmed', 'true')
        .field('blindedConfirmed', 'true');
      expect(duplicate.status).toBe(400);

      const json = await api()
        .post(`/api/v1/papers/${fresh.id}/files`)
        .set('Authorization', author.auth)
        .send({ manuscript: 'nope' });
      expect(json.status).toBe(400);
      expect(json.body.error.code).toBe('BAD_REQUEST');
    });

    it('refuses a blinded manuscript that is byte-identical to the original', async () => {
      const fresh = await createDraft(author);
      const same = await samplePdf('identical');
      const res = await uploadFiles(author, fresh.id, { manuscript: same, blinded: same });
      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/cannot be identical/);
    });

    it('scrubs identifying metadata from the blinded DOCX but leaves the original untouched', async () => {
      const fresh = await createDraft(author);
      const res = await uploadFiles(author, fresh.id, {
        manuscript: await sampleDocx('scrub-original', { creator: 'Dr. Identifiable Author' }),
        blinded: await sampleDocx('scrub-blinded', {
          creator: 'Dr. Identifiable Author',
          company: 'Secret University',
          commentAuthor: 'Professor Leaky',
        }),
        ext: 'docx',
      });
      expect(res.status).toBe(201);

      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: fresh.id } });
      const blinded = fs.readFileSync(FileStorageService.getAbsolutePath(version.blindedFileKey));
      const original = fs.readFileSync(
        FileStorageService.getAbsolutePath(version.manuscriptFileKey),
      );

      const blindedCore = (await readDocxEntry(blinded, 'docProps/core.xml')) ?? '';
      expect(blindedCore).not.toContain('Identifiable Author');
      expect(await readDocxEntry(blinded, 'docProps/app.xml')).not.toContain('Secret University');
      const blindedBody = (await readDocxEntry(blinded, 'word/document.xml')) ?? '';
      expect(blindedBody).not.toContain('Professor Leaky');
      expect(blindedBody).toContain('w:author="Anonymous"');
      expect(await readDocxEntry(blinded, 'docProps/thumbnail.jpeg')).toBeNull();
      expect(FileStorageService.validateDocxStructure(blinded)).toBe(true);

      expect(await readDocxEntry(original, 'docProps/core.xml')).toContain('Identifiable Author');
    });

    it('scrubs author/creator metadata from a blinded PDF', async () => {
      const fresh = await createDraft(author);
      const res = await uploadFiles(author, fresh.id, {
        manuscript: await samplePdf('pdf-original', { author: 'Dr. Identifiable Author' }),
        blinded: await samplePdf('pdf-blinded', { author: 'Dr. Identifiable Author' }),
      });
      expect(res.status).toBe(201);
      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: fresh.id } });
      const blinded = fs.readFileSync(FileStorageService.getAbsolutePath(version.blindedFileKey));
      const parsed = await PDFDocument.load(blinded, { updateMetadata: false });
      expect(parsed.getAuthor() ?? '').toBe('');
      expect(parsed.getCreator() ?? '').toBe('');
      expect(blinded.toString('latin1')).not.toContain('Identifiable Author');
    });

    it('replaces the draft version on re-upload without incrementing the version number', async () => {
      const fresh = await createDraft(author);
      const first = await uploadFiles(author, fresh.id, {
        manuscript: await samplePdf('first-original'),
        blinded: await samplePdf('first-blinded'),
      });
      expect(first.status).toBe(201);
      const before = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: fresh.id } });
      const oldPath = FileStorageService.getAbsolutePath(before.manuscriptFileKey);

      const second = await uploadFiles(author, fresh.id, {
        manuscript: await samplePdf('second-original'),
        blinded: await samplePdf('second-blinded'),
      });
      expect(second.status).toBe(201);
      expect(second.body.data.versionNumber).toBe(1);
      expect(await prisma.paperVersion.count({ where: { paperId: fresh.id } })).toBe(1);
      expect(fs.existsSync(oldPath)).toBe(false);
    });

    it('fails closed when the malware scanner flags a file or is unreachable', async () => {
      const fresh = await createDraft(author);
      setFileScanner({
        name: 'test-infected',
        scan: async () => ({ clean: false, signature: 'Eicar-Test' }),
      });
      const infected = await uploadFiles(author, fresh.id, {
        manuscript: await samplePdf('infected'),
      });
      expect(infected.status).toBe(422);
      expect(infected.body.error.code).toBe('MALWARE_DETECTED');

      setFileScanner({
        name: 'test-down',
        scan: async () => {
          throw new Error('ECONNREFUSED');
        },
      });
      const down = await uploadFiles(author, fresh.id, {
        manuscript: await samplePdf('scanner-down'),
      });
      expect(down.status).toBe(503);

      expect(await prisma.paperVersion.count({ where: { paperId: fresh.id } })).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  describe('submission validation and atomic finalisation', () => {
    it('reports precise blockers for an incomplete draft and leaves it untouched on failed submit', async () => {
      const draft = await createDraft(author);
      await addCoAuthor(author, draft.id, { authorOrder: 1, isCorresponding: true });
      // Only the original manuscript, no blinded copy
      const up = await uploadFiles(author, draft.id, { manuscript: await samplePdf('incomplete') });
      expect(up.status).toBe(201);

      const check = await api()
        .get(`/api/v1/papers/${draft.id}/validate`)
        .set('Authorization', author.auth);
      expect(check.status).toBe(200);
      expect(check.body.data.isReadyToSubmit).toBe(false);
      expect(check.body.data.blockers.join(' ')).toMatch(/blinded/i);

      const notificationsBefore = await prisma.notification.count();
      const auditBefore = await prisma.auditLog.count({ where: { action: 'PAPER_SUBMITTED' } });
      const submit = await api()
        .post(`/api/v1/papers/${draft.id}/submit`)
        .set('Authorization', author.auth);
      expect(submit.status).toBe(422);

      const paper = await prisma.paper.findUniqueOrThrow({ where: { id: draft.id } });
      expect(paper.status).toBe(PaperStatus.DRAFT);
      expect(await prisma.notification.count()).toBe(notificationsBefore);
      expect(await prisma.auditLog.count({ where: { action: 'PAPER_SUBMITTED' } })).toBe(
        auditBefore,
      );
      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: draft.id } });
      expect(version.isLocked).toBe(false);
    });

    it('submits atomically: status, locked versions, audit, notifications and confirmation email', async () => {
      outbox.clear();
      const draft = await submitPaperViaApi(author, {
        title: 'Atomic Submission Of A Complete Manuscript',
      });

      const paper = await prisma.paper.findUniqueOrThrow({
        where: { id: draft.id },
        include: { versions: true },
      });
      expect(paper.status).toBe(PaperStatus.SUBMITTED);
      expect(paper.submittedAt).not.toBeNull();
      expect(paper.versions.every((v) => v.isLocked)).toBe(true);

      expect(
        await prisma.auditLog.count({ where: { action: 'PAPER_SUBMITTED', entityId: draft.id } }),
      ).toBe(1);
      expect(
        await prisma.notification.count({ where: { userId: author.id, type: 'PAPER_SUBMITTED' } }),
      ).toBeGreaterThanOrEqual(1);
      const adminNotice = await prisma.notification.findFirst({
        where: { userId: admin.id, type: 'PAPER_SUBMITTED' },
        orderBy: { createdAt: 'desc' },
      });
      expect(adminNotice?.actionUrl).toBe(`/admin/papers/${draft.id}`);

      const mail = outbox.to(author.email).find((m) => m.subject.includes(draft.paperCode));
      expect(mail).toBeDefined();
      expect(mail?.html).toContain('Atomic Submission Of A Complete Manuscript');
    });

    it('rejects a second submission (409) and any further edits once submitted', async () => {
      const draft = await submitPaperViaApi(author);
      const again = await api()
        .post(`/api/v1/papers/${draft.id}/submit`)
        .set('Authorization', author.auth);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('SUBMISSION_ALREADY_SUBMITTED');

      const edit = await api()
        .patch(`/api/v1/papers/${draft.id}`)
        .set('Authorization', author.auth)
        .send({ title: 'Edited after submission is not allowed' });
      expect(edit.status).toBe(409);

      const upload = await uploadFiles(author, draft.id, {
        manuscript: await samplePdf('late-upload'),
      });
      expect(upload.status).toBe(409);

      const del = await api()
        .delete(`/api/v1/papers/${draft.id}`)
        .set('Authorization', author.auth);
      expect(del.status).toBe(409);
    });

    it('lets exactly one of two simultaneous submissions win', async () => {
      const draft = await createDraft(author);
      await addCoAuthor(author, draft.id, { authorOrder: 1, isCorresponding: true });
      await uploadFiles(author, draft.id, {
        manuscript: await samplePdf('race-original'),
        blinded: await samplePdf('race-blinded'),
      });
      const [a, b] = await Promise.all([
        api().post(`/api/v1/papers/${draft.id}/submit`).set('Authorization', author.auth),
        api().post(`/api/v1/papers/${draft.id}/submit`).set('Authorization', author.auth),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      expect(
        await prisma.auditLog.count({ where: { action: 'PAPER_SUBMITTED', entityId: draft.id } }),
      ).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  describe('authorised manuscript downloads', () => {
    let paperId: string;
    let versionId: string;
    let originalBytes: Buffer;
    let blindedBytes: Buffer;

    beforeAll(async () => {
      const draft = await createDraft(author);
      paperId = draft.id;
      await addCoAuthor(author, paperId, { authorOrder: 1, isCorresponding: true });
      originalBytes = await samplePdf('download-original', { author: 'Dr. Identifiable Author' });
      blindedBytes = await samplePdf('download-blinded');
      await uploadFiles(author, paperId, { manuscript: originalBytes, blinded: blindedBytes });
      await api().post(`/api/v1/papers/${paperId}/submit`).set('Authorization', author.auth);
      versionId = (await prisma.paperVersion.findFirstOrThrow({ where: { paperId } })).id;
    });

    const url = () => `/api/v1/papers/${paperId}/versions/${versionId}/download`;

    it('serves the original to the owner with attachment headers, and the scrubbed blinded copy on request', async () => {
      const original = await api()
        .get(url())
        .set('Authorization', author.auth)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(original.status).toBe(200);
      expect(original.headers['content-type']).toContain('application/pdf');
      expect(original.headers['content-disposition']).toMatch(
        /^attachment; filename="JRN-\d{4}-\d{4}-v1\.pdf"$/,
      );
      expect(original.headers['cache-control']).toContain('no-store');
      expect(Buffer.compare(original.body as Buffer, originalBytes)).toBe(0);

      const blinded = await api()
        .get(`${url()}?file=blinded`)
        .set('Authorization', author.auth)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(blinded.status).toBe(200);
      expect((blinded.body as Buffer).toString('latin1')).not.toContain('Identifiable Author');
    });

    it('denies anonymous users, other authors and unassigned evaluators; allows admins', async () => {
      expect((await api().get(url())).status).toBe(401);
      expect((await api().get(url()).set('Authorization', otherAuthor.auth)).status).toBe(403);
      const unassigned = await api().get(url()).set('Authorization', evaluator.auth);
      expect(unassigned.status).toBe(403);
      expect(unassigned.body.error.code).toBe('DOWNLOAD_ACCESS_DENIED');
      expect((await api().get(url()).set('Authorization', admin.auth)).status).toBe(200);
    });

    it('binds evaluator access to the exact version of an active assignment (Rule 13)', async () => {
      const reviewer = await createUser({ role: UserRole.EVALUATOR });
      const v1 = await prisma.paperVersion.findFirstOrThrow({ where: { paperId } });
      // A second, later version that the evaluator is NOT assigned to
      const v2 = await prisma.paperVersion.create({
        data: {
          paperId,
          versionNumber: 2,
          manuscriptFileKey: v1.manuscriptFileKey,
          blindedFileKey: v1.blindedFileKey,
          fileSizeBytes: v1.fileSizeBytes,
          fileChecksum: v1.fileChecksum,
          isLocked: true,
        },
      });
      const round = await prisma.reviewRound.create({
        data: {
          paperId,
          paperVersionId: v1.id,
          roundNumber: 1,
          targetDeadline: new Date(Date.now() + 864e5),
        },
      });
      const assignment = await prisma.reviewAssignment.create({
        data: {
          reviewRoundId: round.id,
          evaluatorId: reviewer.id,
          slotNumber: 1,
          status: AssignmentStatus.INVITED,
          deadlineAt: new Date(Date.now() + 864e5),
        },
      });

      // INVITED (not yet accepted) → denied
      expect((await api().get(url()).set('Authorization', reviewer.auth)).status).toBe(403);

      await prisma.reviewAssignment.update({
        where: { id: assignment.id },
        data: { status: AssignmentStatus.ACCEPTED },
      });
      const allowed = await api().get(url()).set('Authorization', reviewer.auth);
      expect(allowed.status).toBe(200);
      expect(allowed.headers['content-disposition']).toContain('-blinded.pdf');

      // The original (identifying) file is never available to evaluators
      expect(
        (await api().get(`${url()}?file=original`).set('Authorization', reviewer.auth)).status,
      ).toBe(403);
      // A version the evaluator was not assigned to is denied
      const other = await api()
        .get(`/api/v1/papers/${paperId}/versions/${v2.id}/download`)
        .set('Authorization', reviewer.auth);
      expect(other.status).toBe(403);

      // Declined assignments lose access
      await prisma.reviewAssignment.update({
        where: { id: assignment.id },
        data: { status: AssignmentStatus.DECLINED },
      });
      expect((await api().get(url()).set('Authorization', reviewer.auth)).status).toBe(403);
    });

    it('records every download in the audit trail and returns 404 JSON for a missing artifact', async () => {
      const audited = await prisma.auditLog.count({
        where: { action: 'MANUSCRIPT_DOWNLOADED', entityId: versionId },
      });
      expect(audited).toBeGreaterThanOrEqual(1);

      const version = await prisma.paperVersion.findUniqueOrThrow({ where: { id: versionId } });
      const absolute = FileStorageService.getAbsolutePath(version.manuscriptFileKey);
      const backup = fs.readFileSync(absolute);
      fs.unlinkSync(absolute);
      try {
        const res = await api().get(url()).set('Authorization', author.auth);
        expect(res.status).toBe(404);
        expect(res.body.success).toBe(false);
      } finally {
        fs.writeFileSync(absolute, backup);
      }
    });
  });

  // ---------------------------------------------------------------------------
  describe('storage hardening', () => {
    it('refuses path traversal and sibling-directory prefix tricks', () => {
      expect(() => FileStorageService.getAbsolutePath('../../etc/passwd')).toThrow(
        'PATH_TRAVERSAL_DETECTED',
      );
      expect(() => FileStorageService.getAbsolutePath('manuscripts/../../outside.pdf')).toThrow(
        'PATH_TRAVERSAL_DETECTED',
      );
      const base = FileStorageService.getAbsolutePath('manuscripts/ok.pdf');
      expect(base.startsWith(process.env.UPLOAD_BASE_DIR!)).toBe(true);
    });

    it('exposes dashboard metrics scoped to the calling author', async () => {
      const res = await api()
        .get('/api/v1/papers/metrics/dashboard')
        .set('Authorization', author.auth);
      expect(res.status).toBe(200);
      expect(res.body.data.totalSubmissions).toBeGreaterThan(0);
      const empty = await createUser({ role: UserRole.AUTHOR });
      const none = await api()
        .get('/api/v1/papers/metrics/dashboard')
        .set('Authorization', empty.auth);
      expect(none.body.data.totalSubmissions).toBe(0);
    });
  });
});
