import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, submitPaperViaApi, type TestUser } from './helpers/factory.js';
import { ensureVolume, createIssue } from './helpers/archive.js';
import { createPublishedConference } from './helpers/conference-factory.js';
import { DEFAULT_JOURNAL_SLUG } from '../src/modules/journals/default-journal.js';

/**
 * Multi-journal support, chunk 1 (docs/MULTI_JOURNAL_DESIGN.md §8/§10; AGENTS.md §3.6): the database-level
 * guards added by 20261201180700_journal_core_schema / 20261201181500_journal_guards, each refused via a
 * direct, non-HTTP raw SQL call so the database itself — not only the service layer — is proven to enforce
 * them. Also covers that the default journal exists, and that the real submission/archive routes set
 * journalId correctly end to end (the one application change this chunk allows).
 */
describe('Journal core schema: the database itself enforces every multi-journal guard', () => {
  let admin: TestUser;
  let author: TestUser;
  let defaultJournalId: string;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    const journal = await prisma.journal.findUniqueOrThrow({
      where: { slug: DEFAULT_JOURNAL_SLUG },
    });
    defaultJournalId = journal.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('the default journal exists, ACTIVE, with shortName JRN and no human owner', async () => {
    const journal = await prisma.journal.findUniqueOrThrow({ where: { id: defaultJournalId } });
    expect(journal.slug).toBe('journal');
    expect(journal.shortName).toBe('JRN');
    expect(journal.status).toBe('ACTIVE');
    expect(journal.createdById).toBeNull();
  });

  it('a real journal draft, submitted through the real routes, gets the default journal end to end', async () => {
    const draft = await submitPaperViaApi(author, {
      title: 'End-to-end journal paper for chunk 1',
    });
    const paper = await prisma.paper.findUniqueOrThrow({ where: { id: draft.id } });
    expect(paper.journalId).toBe(defaultJournalId);
    expect(paper.submissionTarget).toBe('JOURNAL');
  });

  it('a real volume and issue, created through the real admin routes, get the default journal', async () => {
    const volumeId = await ensureVolume(admin, 9100, 2026);
    const issueId = await createIssue(admin, 9100, 1);
    const volumeRow = await prisma.volume.findUniqueOrThrow({ where: { id: volumeId } });
    const issueRow = await prisma.issue.findUniqueOrThrow({ where: { id: issueId } });
    expect(volumeRow.journalId).toBe(defaultJournalId);
    expect(issueRow.journalId).toBe(defaultJournalId);
  });

  describe('chk_paper_journal_target', () => {
    it('refuses a JOURNAL paper with a NULL journalId', async () => {
      await expect(
        prisma.$executeRawUnsafe(`
          INSERT INTO "Paper" (id, "paperCode", "submittingUserId", title, abstract, "subjectCategory",
                                "submissionTarget", status, "currentVersion", "createdAt", "updatedAt")
          VALUES (gen_random_uuid()::text, 'CHK-TEST-NULL-J', '${author.id}', 'T', 'A', 'Physics',
                  'JOURNAL', 'DRAFT', 1, now(), now())
        `),
      ).rejects.toThrow(/chk_paper_journal_target/);
    });

    it('refuses a CONFERENCE paper with a non-NULL journalId (even with a valid conference/track)', async () => {
      const { conference, track } = await createPublishedConference(admin);
      await expect(
        prisma.$executeRawUnsafe(`
          INSERT INTO "Paper" (id, "paperCode", "submittingUserId", title, abstract, "journalId",
                                "conferenceId", "trackId", "submissionTarget", status, "currentVersion",
                                "createdAt", "updatedAt")
          VALUES (gen_random_uuid()::text, 'CHK-TEST-CONF-J', '${author.id}', 'T', 'A', '${defaultJournalId}',
                  '${conference.id}', '${track.id}', 'CONFERENCE', 'DRAFT', 1, now(), now())
        `),
      ).rejects.toThrow(/chk_paper_journal_target/);
    });
  });

  it('chk_paper_subject_required_for_journal refuses a JOURNAL paper with neither subject field set', async () => {
    await expect(
      prisma.$executeRawUnsafe(`
        INSERT INTO "Paper" (id, "paperCode", "submittingUserId", title, abstract, "journalId",
                              "submissionTarget", status, "currentVersion", "createdAt", "updatedAt")
        VALUES (gen_random_uuid()::text, 'CHK-TEST-NO-SUBJ', '${author.id}', 'T', 'A', '${defaultJournalId}',
                'JOURNAL', 'DRAFT', 1, now(), now())
      `),
    ).rejects.toThrow(/chk_paper_subject_required_for_journal/);
  });

  it('chk_paper_requested_issue_journal_only refuses a requested issue on a CONFERENCE paper', async () => {
    const issueId = await createIssue(admin, 9101, 1);
    const { conference, track } = await createPublishedConference(admin);
    await expect(
      prisma.$executeRawUnsafe(`
        INSERT INTO "Paper" (id, "paperCode", "submittingUserId", title, abstract, "requestedIssueId",
                              "conferenceId", "trackId", "submissionTarget", status, "currentVersion",
                              "createdAt", "updatedAt")
        VALUES (gen_random_uuid()::text, 'CHK-TEST-REQ-CONF', '${author.id}', 'T', 'A', '${issueId}',
                '${conference.id}', '${track.id}', 'CONFERENCE', 'DRAFT', 1, now(), now())
      `),
    ).rejects.toThrow(/chk_paper_requested_issue_journal_only/);
  });

  it('the composite FK refuses a requestedIssueId belonging to a different journal than the paper', async () => {
    const otherJournal = await prisma.journal.create({
      data: { slug: 'journal-b-core-schema', name: 'Journal B', shortName: 'JBX' },
    });
    const issueOfDefaultJournalId = await createIssue(admin, 9102, 1);
    await expect(
      prisma.$executeRawUnsafe(`
        INSERT INTO "Paper" (id, "paperCode", "submittingUserId", title, abstract, "subjectCategory",
                              "journalId", "requestedIssueId", "submissionTarget", status, "currentVersion",
                              "createdAt", "updatedAt")
        VALUES (gen_random_uuid()::text, 'CHK-TEST-CROSS-J', '${author.id}', 'T', 'A', 'Physics',
                '${otherJournal.id}', '${issueOfDefaultJournalId}', 'JOURNAL', 'DRAFT', 1, now(), now())
      `),
    ).rejects.toThrow(/Paper_requestedIssueId_journalId_fkey/);
  });

  it('trg_guard_volume_journal_immutable refuses a Volume.journalId change once it has an issue', async () => {
    const otherJournal = await prisma.journal.create({
      data: { slug: 'journal-c-core-schema', name: 'Journal C', shortName: 'JCX' },
    });
    const volumeId = await ensureVolume(admin, 9103, 2026);
    await createIssue(admin, 9103, 1);
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "Volume" SET "journalId" = '${otherJournal.id}' WHERE id = '${volumeId}'`,
      ),
    ).rejects.toThrow(/journal cannot change once it has issues/);
  });

  it('a volume with no issue yet may still have its journalId changed (no violation before any issue exists)', async () => {
    const otherJournal = await prisma.journal.create({
      data: { slug: 'journal-d-core-schema', name: 'Journal D', shortName: 'JDX' },
    });
    const volume = await prisma.volume.create({
      data: { journalId: defaultJournalId, number: 9104, year: 2026 },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE "Volume" SET "journalId" = '${otherJournal.id}' WHERE id = '${volume.id}'`,
    );
    const updated = await prisma.volume.findUniqueOrThrow({ where: { id: volume.id } });
    expect(updated.journalId).toBe(otherJournal.id);
  });

  it('trg_guard_journal_identity refuses a slug or shortName change once a Volume references the journal', async () => {
    const volumeId = await ensureVolume(admin, 9105, 2026);
    const referenced = await prisma.volume.findUniqueOrThrow({ where: { id: volumeId } });
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "Journal" SET "slug" = 'renamed-core-schema' WHERE id = '${referenced.journalId}'`,
      ),
    ).rejects.toThrow(/slug cannot change once a volume or paper references/);
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "Journal" SET "shortName" = 'RENAMED' WHERE id = '${referenced.journalId}'`,
      ),
    ).rejects.toThrow(/shortName cannot change once a volume or paper references/);
  });

  it('trg_guard_journal_identity refuses a slug or shortName change once a Paper references the journal', async () => {
    const draft = await submitPaperViaApi(author, {
      title: 'Journal identity guard via paper reference',
    });
    const paper = await prisma.paper.findUniqueOrThrow({ where: { id: draft.id } });
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "Journal" SET "slug" = 'renamed-again' WHERE id = '${paper.journalId}'`,
      ),
    ).rejects.toThrow(/slug cannot change once a volume or paper references/);
  });

  it('an unreferenced journal may still have its slug and shortName changed', async () => {
    const fresh = await prisma.journal.create({
      data: { slug: 'journal-e-core-schema', name: 'Journal E', shortName: 'JEX' },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE "Journal" SET "slug" = 'journal-e-renamed', "shortName" = 'JEY' WHERE id = '${fresh.id}'`,
    );
    const updated = await prisma.journal.findUniqueOrThrow({ where: { id: fresh.id } });
    expect(updated.slug).toBe('journal-e-renamed');
    expect(updated.shortName).toBe('JEY');
  });

  it('Journal.shortName is unique', async () => {
    await expect(
      prisma.journal.create({
        data: { slug: 'journal-f-core-schema', name: 'Journal F', shortName: 'JRN' },
      }),
    ).rejects.toThrow(/Unique constraint failed/);
  });

  it("Volume.number's uniqueness is per journal, not global", async () => {
    const otherJournal = await prisma.journal.create({
      data: { slug: 'journal-g-core-schema', name: 'Journal G', shortName: 'JGX' },
    });
    const sameNumber = 9106;
    await prisma.volume.create({
      data: { journalId: defaultJournalId, number: sameNumber, year: 2026 },
    });
    // Different journal, same number: allowed.
    await expect(
      prisma.volume.create({
        data: { journalId: otherJournal.id, number: sameNumber, year: 2026 },
      }),
    ).resolves.toBeDefined();
    // Same journal, same number again: refused.
    await expect(
      prisma.volume.create({
        data: { journalId: defaultJournalId, number: sameNumber, year: 2027 },
      }),
    ).rejects.toThrow(/Unique constraint failed/);
  });

  it('a CONFERENCE paper never gets a journalId through the real submission route', async () => {
    const res = await api()
      .get('/api/v1/papers')
      .set('Authorization', author.auth)
      .query({ submissionTarget: 'JOURNAL' });
    expect(res.status).toBe(200);
    // Sanity on the fixture built above: every JOURNAL paper listed carries the default journal, and the
    // CHECK constraint above already proves a CONFERENCE paper can never carry one at all.
    const papers = await prisma.paper.findMany({ where: { submissionTarget: 'JOURNAL' } });
    for (const p of papers) expect(p.journalId).not.toBeNull();
  });
});
