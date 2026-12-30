import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IssueStatus, JournalStatus, UserRole, VolumeStatus } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { DEFAULT_JOURNAL_SLUG } from '../src/modules/journals/default-journal.js';

const BASE = '/api/v1/author/journals';

describe('Author journals: the "Paper position" linked lists (chunk 4)', () => {
  let author: TestUser;
  let evaluator: TestUser;
  let defaultJournalId: string;
  let otherJournalId: string;
  let archivedJournalId: string;
  let openVolumeId: string;
  let unreleasedIssueId: string;
  let otherJournalIssueId: string;
  let activeCategoryId: string;
  let inactiveCategoryId: string;

  beforeAll(async () => {
    await resetDatabase();
    author = await createUser({ role: UserRole.AUTHOR });
    evaluator = await createUser({ role: UserRole.EVALUATOR });
    defaultJournalId = (
      await prisma.journal.findUniqueOrThrow({ where: { slug: DEFAULT_JOURNAL_SLUG } })
    ).id;

    const other = await prisma.journal.create({
      data: { slug: 'second-journal', name: 'Second Journal', shortName: 'SJ' },
    });
    otherJournalId = other.id;
    const archived = await prisma.journal.create({
      data: {
        slug: 'archived-journal',
        name: 'Archived Journal',
        shortName: 'AJ',
        status: JournalStatus.ARCHIVED,
      },
    });
    archivedJournalId = archived.id;

    const volume = await prisma.volume.create({
      data: { journalId: otherJournalId, number: 1, year: 2026, status: VolumeStatus.OPEN },
    });
    openVolumeId = volume.id;
    const closedVolume = await prisma.volume.create({
      data: { journalId: otherJournalId, number: 2, year: 2026, status: VolumeStatus.CLOSED },
    });
    const issue = await prisma.issue.create({
      data: { journalId: otherJournalId, volumeId: openVolumeId, number: 1 },
    });
    unreleasedIssueId = issue.id;
    await prisma.issue.create({
      data: {
        journalId: otherJournalId,
        volumeId: closedVolume.id,
        number: 2,
        releasedAt: new Date(),
        status: IssueStatus.RELEASED,
      },
    });
    const defaultVolume = await prisma.volume.create({
      data: { journalId: defaultJournalId, number: 900, year: 2026, status: VolumeStatus.OPEN },
    });
    const defaultIssue = await prisma.issue.create({
      data: { journalId: defaultJournalId, volumeId: defaultVolume.id, number: 900 },
    });
    otherJournalIssueId = defaultIssue.id;

    const active = await prisma.journalSubjectCategory.create({
      data: { journalId: otherJournalId, name: 'Astrophysics', displayOrder: 1 },
    });
    activeCategoryId = active.id;
    const inactive = await prisma.journalSubjectCategory.create({
      data: { journalId: otherJournalId, name: 'Retired Topic', displayOrder: 2, isActive: false },
    });
    inactiveCategoryId = inactive.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('is restricted to authenticated AUTHOR accounts', async () => {
    expect((await api().get(BASE)).status).toBe(401);
    expect((await api().get(BASE).set('Authorization', evaluator.auth)).status).toBe(403);
  });

  it('GET /author/journals: exact keys, active journals only', async () => {
    const res = await api().get(BASE).set('Authorization', author.auth);
    expect(res.status).toBe(200);
    const ids = res.body.data.map((j: { id: string }) => j.id);
    expect(ids).toContain(defaultJournalId);
    expect(ids).toContain(otherJournalId);
    expect(ids).not.toContain(archivedJournalId);
    const row = res.body.data.find((j: { id: string }) => j.id === otherJournalId);
    expect(Object.keys(row).sort()).toEqual(
      ['id', 'name', 'publicationFeeInr', 'shortName', 'slug'].sort(),
    );
  });

  it('GET /author/journals/:id/volumes: exact keys, open volumes only, scoped to this journal', async () => {
    const res = await api()
      .get(`${BASE}/${otherJournalId}/volumes`)
      .set('Authorization', author.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    const [row] = res.body.data;
    expect(row.id).toBe(openVolumeId);
    expect(Object.keys(row).sort()).toEqual(['id', 'number', 'title', 'year'].sort());

    // another journal's volumes never appear
    const defaultRes = await api()
      .get(`${BASE}/${defaultJournalId}/volumes`)
      .set('Authorization', author.auth);
    expect(defaultRes.body.data.map((v: { id: string }) => v.id)).not.toContain(openVolumeId);
  });

  it('GET /author/journals/:id/issues: exact keys, unreleased only, scoped to this journal', async () => {
    const res = await api()
      .get(`${BASE}/${otherJournalId}/issues`)
      .set('Authorization', author.auth);
    expect(res.status).toBe(200);
    const ids = res.body.data.map((i: { id: string }) => i.id);
    expect(ids).toEqual([unreleasedIssueId]); // the released one in this journal is excluded
    const [row] = res.body.data;
    expect(Object.keys(row).sort()).toEqual(
      ['id', 'number', 'title', 'isSpecialIssue', 'volumeId'].sort(),
    );

    // scoping: asking for this journal's issues never returns the default journal's issue
    expect(ids).not.toContain(otherJournalIssueId);
  });

  it('GET /author/journals/:id/issues?volumeId=: an unmatched volumeId yields nothing, never a leak', async () => {
    const res = await api()
      .get(`${BASE}/${otherJournalId}/issues`)
      .query({ volumeId: openVolumeId })
      .set('Authorization', author.auth);
    expect(res.body.data.map((i: { id: string }) => i.id)).toEqual([unreleasedIssueId]);

    // a volumeId that exists, but on a different journal than the one asked for: no match, no error
    const defaultVolume = await prisma.volume.findFirstOrThrow({
      where: { journalId: defaultJournalId },
    });
    const crossed = await api()
      .get(`${BASE}/${otherJournalId}/issues`)
      .query({ volumeId: defaultVolume.id })
      .set('Authorization', author.auth);
    expect(crossed.status).toBe(200);
    expect(crossed.body.data).toEqual([]);
  });

  it('GET /author/journals/:id/subject-categories: exact keys, active only, scoped to this journal', async () => {
    const res = await api()
      .get(`${BASE}/${otherJournalId}/subject-categories`)
      .set('Authorization', author.auth);
    expect(res.status).toBe(200);
    const ids = res.body.data.map((c: { id: string }) => c.id);
    expect(ids).toEqual([activeCategoryId]);
    expect(ids).not.toContain(inactiveCategoryId);
    expect(Object.keys(res.body.data[0]).sort()).toEqual(['id', 'name'].sort());

    const defaultRes = await api()
      .get(`${BASE}/${defaultJournalId}/subject-categories`)
      .set('Authorization', author.auth);
    expect(defaultRes.body.data.map((c: { id: string }) => c.id)).not.toContain(activeCategoryId);
  });
});
