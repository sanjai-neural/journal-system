import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  api,
  createDraft,
  createUser,
  outbox,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';
import { computeAvailableActions } from '../src/modules/editorial/editorial.queries.js';

describe('Admin submission queue & desk screening (Phase 5)', () => {
  let admin: TestUser;
  let author: TestUser;
  let evaluator: TestUser;
  let submitted: { id: string; paperCode: string };

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({
      role: UserRole.AUTHOR,
      firstName: 'Grace',
      lastName: 'Hopper',
      email: 'grace@navy.example.org',
    });
    evaluator = await createUser({ role: UserRole.EVALUATOR });
    submitted = await submitPaperViaApi(author, {
      title: 'Compiler Design For Quantum Annealing Architectures',
      subjectCategory: 'Quantum Computing',
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('authorisation', () => {
    it('is restricted to ADMIN accounts', async () => {
      for (const path of ['/api/v1/admin/papers', `/api/v1/admin/papers/${submitted.id}`]) {
        expect((await api().get(path)).status).toBe(401);
        expect((await api().get(path).set('Authorization', author.auth)).status).toBe(403);
        expect((await api().get(path).set('Authorization', evaluator.auth)).status).toBe(403);
      }
      const screening = await api()
        .post(`/api/v1/admin/papers/${submitted.id}/desk-screening`)
        .set('Authorization', author.auth)
        .send({ action: 'PROCEED_TO_REVIEW' });
      expect(screening.status).toBe(403);
    });
  });

  describe('submission queue', () => {
    it('lists submitted manuscripts only (drafts stay private) with submitter and reviewer counts', async () => {
      const draft = await createDraft(author, {
        title: 'A Private Draft That Must Not Reach Editors',
      });
      const res = await api().get('/api/v1/admin/papers').set('Authorization', admin.auth);
      expect(res.status).toBe(200);
      const ids = res.body.data.map((p: { id: string }) => p.id);
      expect(ids).toContain(submitted.id);
      expect(ids).not.toContain(draft.id);

      const row = res.body.data.find((p: { id: string }) => p.id === submitted.id);
      expect(row.status).toBe('SUBMITTED');
      expect(row.submittingUser).toMatchObject({
        name: 'Grace Hopper',
        email: 'grace@navy.example.org',
      });
      expect(row.evaluatorCount).toBe(0);
      expect(res.body.meta).toMatchObject({ page: 1, totalCount: expect.any(Number) });
    });

    it('filters by status, subject and free-text search (title, code, author name/email)', async () => {
      const get = (qs: string) =>
        api().get(`/api/v1/admin/papers?${qs}`).set('Authorization', admin.auth);
      const byStatus = await get('status=SUBMITTED');
      expect(byStatus.body.data.every((p: { status: string }) => p.status === 'SUBMITTED')).toBe(
        true,
      );
      expect((await get('status=UNDER_REVIEW')).body.data).toHaveLength(0);

      expect(
        (await get('subjectCategory=quantum%20computing')).body.data.map(
          (p: { id: string }) => p.id,
        ),
      ).toContain(submitted.id);
      expect((await get('search=annealing')).body.data).toHaveLength(1);
      expect((await get(`search=${submitted.paperCode}`)).body.data).toHaveLength(1);
      expect((await get('search=hopper')).body.data.length).toBeGreaterThanOrEqual(1);
      expect((await get('search=nothing-matches-this')).body.data).toHaveLength(0);
    });

    it('validates query parameters', async () => {
      const bad = await api()
        .get('/api/v1/admin/papers?status=NOT_A_STATUS&pageSize=500')
        .set('Authorization', admin.auth);
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('submission detail', () => {
    it('reveals author identities to editors but never exposes storage keys', async () => {
      const res = await api()
        .get(`/api/v1/admin/papers/${submitted.id}`)
        .set('Authorization', admin.auth);
      expect(res.status).toBe(200);
      expect(res.body.data.authors[0]).toMatchObject({
        firstName: 'Grace',
        lastName: 'Hopper',
        isCorresponding: true,
      });
      expect(res.body.data.versions[0]).toMatchObject({
        versionNumber: 1,
        hasBlindedManuscript: true,
        isLocked: true,
      });
      expect(res.body.data.availableActions).toEqual(['START_SCREENING', 'DESK_SCREEN']);
      expect(JSON.stringify(res.body)).not.toMatch(/FileKey|manuscripts\//);
    });

    it('treats drafts as non-existent for editors', async () => {
      const draft = await createDraft(author);
      const res = await api()
        .get(`/api/v1/admin/papers/${draft.id}`)
        .set('Authorization', admin.auth);
      expect(res.status).toBe(404);
    });
  });

  describe('screening workflow', () => {
    it('start-screening moves SUBMITTED → ADMIN_SCREENING exactly once (audited)', async () => {
      const paper = await submitPaperViaApi(author);
      const first = await api()
        .post(`/api/v1/admin/papers/${paper.id}/start-screening`)
        .set('Authorization', admin.auth);
      expect(first.status).toBe(200);
      expect(first.body.data.status).toBe('ADMIN_SCREENING');
      const second = await api()
        .post(`/api/v1/admin/papers/${paper.id}/start-screening`)
        .set('Authorization', admin.auth);
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('INVALID_STATUS_TRANSITION');

      const audit = await prisma.auditLog.findMany({
        where: { entityId: paper.id, action: 'PAPER_STATUS_CHANGED' },
        orderBy: { createdAt: 'asc' },
      });
      expect(audit.map((a) => (a.details as { to: string }).to)).toContain('ADMIN_SCREENING');
      expect(audit[audit.length - 1].userId).toBe(admin.id);
    });

    it('PROCEED_TO_REVIEW passes straight from SUBMITTED, auditing both transitions and notifying the author', async () => {
      const paper = await submitPaperViaApi(author);
      outbox.clear();
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/desk-screening`)
        .set('Authorization', admin.auth)
        .send({
          action: 'PROCEED_TO_REVIEW',
          decisionNotes: 'Meets initial scope and formatting guidelines.',
        });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('AWAITING_REVIEWER_ASSIGNMENT');

      const stored = await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } });
      expect(stored.screeningNotes).toBeNull(); // internal approval notes are not author-visible
      expect(stored.screenedAt).not.toBeNull();

      const transitions = await prisma.auditLog.findMany({
        where: { entityId: paper.id, action: 'PAPER_STATUS_CHANGED' },
      });
      const path = transitions.map((t) => (t.details as { to: string }).to);
      expect(path).toEqual(
        expect.arrayContaining(['ADMIN_SCREENING', 'AWAITING_REVIEWER_ASSIGNMENT']),
      );

      const notice = await prisma.notification.findFirst({
        where: { userId: author.id, type: 'DESK_SCREENING_UPDATE' },
        orderBy: { createdAt: 'desc' },
      });
      expect(notice?.actionUrl).toBe(`/author/papers/${paper.id}`);
      expect(outbox.to(author.email)).toHaveLength(0);
    });

    it('DESK_REJECT demands an author-facing note, is terminal, and e-mails the author', async () => {
      const paper = await submitPaperViaApi(author, {
        title: 'Out Of Scope Topic For This Journal Entirely',
      });
      const missing = await api()
        .post(`/api/v1/admin/papers/${paper.id}/desk-screening`)
        .set('Authorization', admin.auth)
        .send({ action: 'DESK_REJECT', decisionNotes: 'no' });
      expect(missing.status).toBe(400);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.SUBMITTED,
      );

      outbox.clear();
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/desk-screening`)
        .set('Authorization', admin.auth)
        .send({
          action: 'DESK_REJECT',
          decisionNotes: 'The topic falls outside the journal’s published scope.',
        });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('DESK_REJECTED');

      const mail = outbox.to(author.email).find((m) => m.subject.includes(paper.paperCode));
      expect(mail?.text).toContain('falls outside the journal');

      // The author sees the editor's note on their own submission
      const authorView = await api()
        .get(`/api/v1/papers/${paper.id}`)
        .set('Authorization', author.auth);
      expect(authorView.body.data.status).toBe('DESK_REJECTED');
      expect(authorView.body.data.screeningNotes).toContain('falls outside');

      // Terminal state: cannot be screened again
      const again = await api()
        .post(`/api/v1/admin/papers/${paper.id}/desk-screening`)
        .set('Authorization', admin.auth)
        .send({ action: 'PROCEED_TO_REVIEW' });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('PAPER_STATUS_CONFLICT');
    });

    it('rejects screening of drafts and unknown papers', async () => {
      const draft = await createDraft(author);
      const onDraft = await api()
        .post(`/api/v1/admin/papers/${draft.id}/desk-screening`)
        .set('Authorization', admin.auth)
        .send({ action: 'PROCEED_TO_REVIEW' });
      expect(onDraft.status).toBe(409);

      const unknown = await api()
        .post('/api/v1/admin/papers/00000000-0000-4000-8000-000000000000/desk-screening')
        .set('Authorization', admin.auth)
        .send({ action: 'PROCEED_TO_REVIEW' });
      expect(unknown.status).toBe(404);
    });
  });

  describe('available workflow actions (pure function)', () => {
    const base = {
      hasVacantSlot: false,
      hasCurrentDecision: false,
      hasPublication: false,
      hasPanel: false,
      submissionTarget: 'JOURNAL' as const,
    };
    it('maps each lifecycle status to the editor actions it permits', () => {
      expect(computeAvailableActions({ ...base, status: 'SUBMITTED' })).toEqual([
        'START_SCREENING',
        'DESK_SCREEN',
      ]);
      expect(computeAvailableActions({ ...base, status: 'ADMIN_SCREENING' })).toEqual([
        'DESK_SCREEN',
      ]);
      expect(computeAvailableActions({ ...base, status: 'AWAITING_REVIEWER_ASSIGNMENT' })).toEqual([
        'ASSIGN_EVALUATORS',
        'END_REVIEW',
      ]);
      expect(
        computeAvailableActions({
          ...base,
          status: 'AWAITING_REVIEWER_ASSIGNMENT',
          hasVacantSlot: true,
        }),
      ).toEqual(['REPLACE_EVALUATOR', 'END_REVIEW']);
      expect(computeAvailableActions({ ...base, status: 'UNDER_REVIEW' })).toEqual(['END_REVIEW']);
      expect(
        computeAvailableActions({ ...base, status: 'UNDER_REVIEW', hasVacantSlot: true }),
      ).toEqual(['REPLACE_EVALUATOR', 'END_REVIEW']);
      expect(computeAvailableActions({ ...base, status: 'DECISION_PENDING' })).toEqual([
        'RENDER_DECISION',
        'END_REVIEW',
      ]);
      expect(computeAvailableActions({ ...base, status: 'REVISION_SUBMITTED' })).toEqual([
        'ASSIGN_EVALUATORS',
        'START_EDITOR_ONLY_ROUND',
        'END_REVIEW',
      ]);
      // Evaluator continuity: a panel on a journal paper replaces the free pick with "continue".
      expect(
        computeAvailableActions({ ...base, status: 'REVISION_SUBMITTED', hasPanel: true }),
      ).toEqual(['CONTINUE_WITH_PANEL', 'START_EDITOR_ONLY_ROUND', 'END_REVIEW']);
      // A vacant slot still takes the REPLACE_EVALUATOR path even with a panel.
      expect(
        computeAvailableActions({
          ...base,
          status: 'REVISION_SUBMITTED',
          hasPanel: true,
          hasVacantSlot: true,
        }),
      ).toEqual(['REPLACE_EVALUATOR', 'START_EDITOR_ONLY_ROUND', 'END_REVIEW']);
      // A panel never matters for a conference paper, which also never gets END_REVIEW (journal-only).
      expect(
        computeAvailableActions({
          ...base,
          status: 'REVISION_SUBMITTED',
          hasPanel: true,
          submissionTarget: 'CONFERENCE',
        }),
      ).toEqual(['ASSIGN_EVALUATORS', 'START_EDITOR_ONLY_ROUND']);
      expect(
        computeAvailableActions({ ...base, status: 'ACCEPTED', hasCurrentDecision: true }),
      ).toEqual(['OVERRIDE_DECISION', 'MOVE_TO_PRODUCTION']);
      expect(
        computeAvailableActions({
          ...base,
          status: 'ACCEPTED',
          hasCurrentDecision: true,
          hasPublication: true,
        }),
      ).toEqual(['OVERRIDE_DECISION']);
      expect(computeAvailableActions({ ...base, status: 'WITHDRAWAL_REQUESTED' })).toEqual([
        'RESOLVE_WITHDRAWAL',
      ]);
      expect(computeAvailableActions({ ...base, status: 'PUBLISHED' })).toEqual([]);
      expect(computeAvailableActions({ ...base, status: 'DESK_REJECTED' })).toEqual([]);
    });
  });

  // -----------------------------------------------------------------------------------------
  // Security review area A: startScreening and deskScreen never checked admin self-conflict,
  // unlike the sibling assign-evaluators/direct-publish/conference paths (docs/SECURITY_REVIEW.md,
  // finding A-1).
  describe('an editor never screens their own work', () => {
    const conflictedAdmin = async () => createUser({ role: UserRole.ADMIN });

    it('start-screening refuses an admin who is the submitter', async () => {
      const editor = await conflictedAdmin();
      const paper = await submitPaperViaApi(author, { title: 'Screening Conflict Submitter' });
      await prisma.paper.update({
        where: { id: paper.id },
        data: { submittingUserId: editor.id },
      });
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/start-screening`)
        .set('Authorization', editor.auth);
      expect([res.status, res.body.error.code]).toEqual([403, 'EDITOR_CONFLICT_OF_INTEREST']);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.SUBMITTED,
      );
      // another, uninvolved admin can
      const ok = await api()
        .post(`/api/v1/admin/papers/${paper.id}/start-screening`)
        .set('Authorization', admin.auth);
      expect(ok.status).toBe(200);
    });

    it('desk-screening refuses an admin with a declared conflict of interest', async () => {
      const editor = await conflictedAdmin();
      const paper = await submitPaperViaApi(author, { title: 'Screening Conflict Declared' });
      await prisma.conflictOfInterest.create({
        data: { evaluatorId: editor.id, paperId: paper.id, reason: 'Close personal friend' },
      });
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/desk-screening`)
        .set('Authorization', editor.auth)
        .send({ action: 'PROCEED_TO_REVIEW' });
      expect([res.status, res.body.error.code]).toEqual([403, 'EDITOR_CONFLICT_OF_INTEREST']);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.SUBMITTED,
      );
    });

    it('desk-screening refuses an admin who is a co-author matched by e-mail', async () => {
      const editor = await conflictedAdmin();
      const paper = await submitPaperViaApi(author, {
        title: 'Screening Conflict Coauthor',
        coAuthors: [{ firstName: 'Co', lastName: 'Writer', email: editor.email.toUpperCase() }],
      });
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/desk-screening`)
        .set('Authorization', editor.auth)
        .send({ action: 'PROCEED_TO_REVIEW' });
      expect([res.status, res.body.error.code]).toEqual([403, 'EDITOR_CONFLICT_OF_INTEREST']);
    });
  });
});
