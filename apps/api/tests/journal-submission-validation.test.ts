import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JournalStatus, UserRole, VolumeStatus } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  api,
  createDraft,
  createUser,
  addCoAuthor,
  uploadFiles,
  type TestUser,
} from './helpers/factory.js';
import { samplePdf } from './helpers/files.js';
import { DEFAULT_JOURNAL_SLUG } from '../src/modules/journals/default-journal.js';

const PAPERS = '/api/v1/papers';

/** Adds a corresponding author and a valid original+blinded manuscript, without submitting. */
async function readyForSubmit(author: TestUser, paperId: string): Promise<void> {
  await addCoAuthor(author, paperId, { authorOrder: 1, isCorresponding: true });
  const upload = await uploadFiles(author, paperId, {
    manuscript: await samplePdf('original'),
    blinded: await samplePdf('blinded'),
  });
  if (upload.status !== 201) {
    throw new Error(`upload failed: ${upload.status} ${JSON.stringify(upload.body)}`);
  }
}

describe('Journal submission validation matrix (chunk 4, design §4.5)', () => {
  let author: TestUser;
  let defaultJournalId: string;
  let secondJournalId: string;
  let openIssueId: string;
  let releasedIssueId: string;
  let activeCategoryId: string;
  let inactiveCategoryId: string;
  let foreignIssueId: string; // belongs to the default journal, not secondJournalId
  let foreignCategoryId: string;

  beforeAll(async () => {
    await resetDatabase();
    author = await createUser({ role: UserRole.AUTHOR });
    defaultJournalId = (
      await prisma.journal.findUniqueOrThrow({ where: { slug: DEFAULT_JOURNAL_SLUG } })
    ).id;

    const second = await prisma.journal.create({
      data: { slug: 'validation-journal', name: 'Validation Journal', shortName: 'VJ' },
    });
    secondJournalId = second.id;

    const volume = await prisma.volume.create({
      data: { journalId: secondJournalId, number: 1, year: 2026, status: VolumeStatus.OPEN },
    });
    const openIssue = await prisma.issue.create({
      data: { journalId: secondJournalId, volumeId: volume.id, number: 1 },
    });
    openIssueId = openIssue.id;
    const releasedIssue = await prisma.issue.create({
      data: {
        journalId: secondJournalId,
        volumeId: volume.id,
        number: 2,
        releasedAt: new Date(),
        status: 'RELEASED',
      },
    });
    releasedIssueId = releasedIssue.id;

    const active = await prisma.journalSubjectCategory.create({
      data: { journalId: secondJournalId, name: 'Marine Biology', displayOrder: 1 },
    });
    activeCategoryId = active.id;
    const inactive = await prisma.journalSubjectCategory.create({
      data: { journalId: secondJournalId, name: 'Discontinued', displayOrder: 2, isActive: false },
    });
    inactiveCategoryId = inactive.id;

    const defaultVolume = await prisma.volume.create({
      data: { journalId: defaultJournalId, number: 901, year: 2026, status: VolumeStatus.OPEN },
    });
    const defaultIssue = await prisma.issue.create({
      data: { journalId: defaultJournalId, volumeId: defaultVolume.id, number: 901 },
    });
    foreignIssueId = defaultIssue.id;
    const defaultCategory = await prisma.journalSubjectCategory.create({
      data: { journalId: defaultJournalId, name: 'Foreign Category', displayOrder: 1 },
    });
    foreignCategoryId = defaultCategory.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const create = (body: Record<string, unknown>) =>
    api().post(PAPERS).set('Authorization', author.auth).send(body);
  const validJournalBody = (overrides: Record<string, unknown> = {}) => ({
    title: 'A Rigorous Study of Journal Submission Validation Rules',
    abstract:
      'We examine the validation rules that gate a journal submission end to end, at draft save and at submit, and show each one fails closed.',
    keywords: ['validation'],
    journalId: secondJournalId,
    subjectCategoryId: activeCategoryId,
    ...overrides,
  });

  it('creates a draft with no issue preference ("no preference" succeeds)', async () => {
    const res = await create(validJournalBody());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.requestedIssueId).toBeNull();
  });

  it('creates a draft requesting an open issue of the chosen journal', async () => {
    const res = await create(validJournalBody({ requestedIssueId: openIssueId }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.requestedIssueId).toBe(openIssueId);
  });

  it('refuses an issue that belongs to a different journal (404, not a raw DB error)', async () => {
    const res = await create(validJournalBody({ requestedIssueId: foreignIssueId }));
    expect(res.status, JSON.stringify(res.body)).toBe(404);
    expect(res.body.error.code).toBe('ISSUE_NOT_FOUND');
  });

  it('refuses an issue that has already been released (409)', async () => {
    const res = await create(validJournalBody({ requestedIssueId: releasedIssueId }));
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error.code).toBe('JOURNAL_ISSUE_ALREADY_RELEASED');
  });

  it('refuses a subject category that belongs to a different journal (404)', async () => {
    const res = await create(validJournalBody({ subjectCategoryId: foreignCategoryId }));
    expect(res.status, JSON.stringify(res.body)).toBe(404);
    expect(res.body.error.code).toBe('JOURNAL_SUBJECT_CATEGORY_NOT_FOUND');
  });

  it('refuses a deactivated subject category (409)', async () => {
    const res = await create(validJournalBody({ subjectCategoryId: inactiveCategoryId }));
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error.code).toBe('JOURNAL_SUBJECT_CATEGORY_INACTIVE');
  });

  it('refuses a draft on an archived journal at save (clean 409, not a raw DB error)', async () => {
    await prisma.journal.update({
      where: { id: secondJournalId },
      data: { status: JournalStatus.ARCHIVED },
    });
    const res = await create(validJournalBody());
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error.code).toBe('JOURNAL_NOT_ACTIVE');
    await prisma.journal.update({
      where: { id: secondJournalId },
      data: { status: JournalStatus.ACTIVE },
    });
  });

  it('a JOURNAL payload cross-rejects conference fields (400)', async () => {
    const res = await create(
      validJournalBody({ conferenceSlug: 'some-conf', trackId: crypto.randomUUID() }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(400);
  });

  it('a CONFERENCE payload cross-rejects journal fields (400)', async () => {
    const res = await create({
      title: 'A Rigorous Study of Journal Submission Validation Rules',
      abstract:
        'We examine the validation rules that gate a journal submission end to end, at draft save and at submit, and show each one fails closed.',
      keywords: ['validation'],
      submissionTarget: 'CONFERENCE',
      conferenceSlug: 'nonexistent-conference-slug',
      trackId: crypto.randomUUID(),
      journalId: secondJournalId,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
  });

  describe('updating an existing draft', () => {
    let paperId: string;

    beforeAll(async () => {
      const created = await create(validJournalBody());
      paperId = created.body.data.id;
    });

    const update = (body: Record<string, unknown>) =>
      api().patch(`${PAPERS}/${paperId}`).set('Authorization', author.auth).send(body);

    it('allows changing to another open issue of the same journal', async () => {
      const res = await update({ requestedIssueId: openIssueId });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data.requestedIssueId).toBe(openIssueId);
    });

    it('allows clearing a requested issue back to "no preference" (null)', async () => {
      const res = await update({ requestedIssueId: null });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data.requestedIssueId).toBeNull();
    });

    it('refuses an issue of a different journal at update (404)', async () => {
      const res = await update({ requestedIssueId: foreignIssueId });
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      expect(res.body.error.code).toBe('ISSUE_NOT_FOUND');
    });

    it('refuses an already-released issue at update (409)', async () => {
      const res = await update({ requestedIssueId: releasedIssueId });
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.error.code).toBe('JOURNAL_ISSUE_ALREADY_RELEASED');
    });

    it('refuses a deactivated category at update (409)', async () => {
      const res = await update({ subjectCategoryId: inactiveCategoryId });
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.error.code).toBe('JOURNAL_SUBJECT_CATEGORY_INACTIVE');
    });

    it('refuses any save once the journal is archived (clean 409)', async () => {
      await prisma.journal.update({
        where: { id: secondJournalId },
        data: { status: JournalStatus.ARCHIVED },
      });
      const res = await update({
        title: 'A Rigorous Study of Journal Submission, Revised Once More',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.error.code).toBe('JOURNAL_NOT_ACTIVE');
      await prisma.journal.update({
        where: { id: secondJournalId },
        data: { status: JournalStatus.ACTIVE },
      });
    });
  });

  describe('submitting (the authoritative re-check)', () => {
    it('refuses submission once the journal has been archived since the draft was saved', async () => {
      const created = await create(validJournalBody());
      const paperId = created.body.data.id;
      await readyForSubmit(author, paperId);
      await prisma.journal.update({
        where: { id: secondJournalId },
        data: { status: JournalStatus.ARCHIVED },
      });
      const res = await api().post(`${PAPERS}/${paperId}/submit`).set('Authorization', author.auth);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.error.code).toBe('JOURNAL_NOT_ACTIVE');
      await prisma.journal.update({
        where: { id: secondJournalId },
        data: { status: JournalStatus.ACTIVE },
      });
    });

    it('draft-save passes on an open issue, but submit still catches it once released meanwhile', async () => {
      const raceIssue = await prisma.issue.create({
        data: {
          journalId: secondJournalId,
          volumeId: (await prisma.issue.findUniqueOrThrow({ where: { id: openIssueId } })).volumeId,
          number: 50,
        },
      });
      const created = await create(validJournalBody({ requestedIssueId: raceIssue.id }));
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const paperId = created.body.data.id;
      await readyForSubmit(author, paperId);

      // Simulate a release happening between draft-save and submit, exactly as design §4.5 requires.
      await prisma.issue.update({
        where: { id: raceIssue.id },
        data: { releasedAt: new Date(), status: 'RELEASED' },
      });

      const res = await api().post(`${PAPERS}/${paperId}/submit`).set('Authorization', author.auth);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.error.code).toBe('JOURNAL_ISSUE_ALREADY_RELEASED');

      // the paper is never left requesting a released issue
      const paper = await prisma.paper.findUniqueOrThrow({ where: { id: paperId } });
      expect(paper.status).toBe('DRAFT');
      expect(paper.requestedIssueId).toBe(raceIssue.id);
    });

    it('succeeds end to end with no issue preference', async () => {
      const created = await create(validJournalBody());
      const paperId = created.body.data.id;
      await readyForSubmit(author, paperId);
      const res = await api().post(`${PAPERS}/${paperId}/submit`).set('Authorization', author.auth);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    });
  });
});
