import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import { ensureVolume } from './helpers/archive.js';
import { DEFAULT_JOURNAL_SLUG } from '../src/modules/journals/default-journal.js';

const JOURNALS = '/api/v1/admin/journals';

describe('Admin journal builder: CRUD, archive lifecycle, subject categories (chunk 3)', () => {
  let admin: TestUser;
  let author: TestUser;
  let defaultJournalId: string;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    await stepUpAdmin(admin);
    defaultJournalId = (
      await prisma.journal.findUniqueOrThrow({ where: { slug: DEFAULT_JOURNAL_SLUG } })
    ).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const create = (body: Record<string, unknown>) =>
    api().post(JOURNALS).set('Authorization', admin.auth).send(body);
  const validBody = (overrides: Record<string, unknown> = {}) => ({
    slug: 'journal-of-testing',
    name: 'Journal of Testing',
    shortName: 'JOT',
    ...overrides,
  });

  it('is restricted to ADMIN accounts', async () => {
    expect((await api().get(JOURNALS)).status).toBe(401);
    expect((await api().get(JOURNALS).set('Authorization', author.auth)).status).toBe(403);
  });

  it('lists the default journal, marked isDefault', async () => {
    const res = await api().get(JOURNALS).set('Authorization', admin.auth);
    expect(res.status).toBe(200);
    const row = res.body.data.find((j: { id: string }) => j.id === defaultJournalId);
    expect(row).toMatchObject({
      slug: 'journal',
      shortName: 'JRN',
      isDefault: true,
      status: 'ACTIVE',
    });
  });

  it('creates a journal (201), writes an audit row, and the detail includes its subject categories (empty)', async () => {
    const res = await create(validBody());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data).toMatchObject({
      slug: 'journal-of-testing',
      shortName: 'JOT',
      version: 1,
      isDefault: false,
      subjectCategories: [],
    });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'JOURNAL_CREATED' } });
    expect([audit.userId, audit.userRole]).toEqual([admin.id, 'ADMIN']);
    expect(audit.entityId).toBe(res.body.data.id);
  });

  it('refuses a duplicate slug and a duplicate short name, each with its own error code', async () => {
    const dupSlug = await create(validBody({ shortName: 'JOTB' }));
    expect(dupSlug.status).toBe(409);
    expect(dupSlug.body.error.code).toBe('JOURNAL_SLUG_TAKEN');

    const dupShortName = await create(validBody({ slug: 'journal-of-testing-two' }));
    expect(dupShortName.status).toBe(409);
    expect(dupShortName.body.error.code).toBe('JOURNAL_SHORTNAME_TAKEN');
  });

  it('rejects an invalid slug, short name and extra field', async () => {
    expect((await create(validBody({ slug: 'Not A Slug!' }))).status).toBe(400);
    expect((await create(validBody({ shortName: 'lower-case' }))).status).toBe(400);
    expect((await create({ ...validBody(), extra: 'nope' })).status).toBe(400);
  });

  it('updates fields and refuses a stale version', async () => {
    const created = await create(validBody({ slug: 'journal-update-test', shortName: 'JUT' }));
    const id = created.body.data.id;
    const updated = await api()
      .patch(`${JOURNALS}/${id}`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: 1, publisher: 'Example Press' });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(updated.body.data.publisher).toBe('Example Press');
    expect(updated.body.data.version).toBe(2);

    const stale = await api()
      .patch(`${JOURNALS}/${id}`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: 1, publisher: 'Someone Else' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('STALE_VERSION');

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'JOURNAL_UPDATED', entityId: id },
    });
    expect([audit.userId, audit.userRole]).toEqual([admin.id, 'ADMIN']);
  });

  it('refuses slug/shortName change once referenced by a volume (clean 409, not a raw DB error)', async () => {
    const created = await create(validBody({ slug: 'journal-locked-test', shortName: 'JLT' }));
    const id = created.body.data.id;
    await prisma.volume.create({ data: { journalId: id, number: 1, year: 2026 } });

    const changeSlug = await api()
      .patch(`${JOURNALS}/${id}`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: 1, slug: 'journal-locked-test-renamed' });
    expect(changeSlug.status).toBe(409);
    expect(changeSlug.body.error.code).toBe('JOURNAL_IDENTITY_LOCKED');

    const changeShortName = await api()
      .patch(`${JOURNALS}/${id}`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: 1, shortName: 'RENAMED' });
    expect(changeShortName.status).toBe(409);
    expect(changeShortName.body.error.code).toBe('JOURNAL_IDENTITY_LOCKED');

    // An unreferenced field (not slug/shortName) can still be changed at the same version.
    const changeName = await api()
      .patch(`${JOURNALS}/${id}`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: 1, name: 'Renamed Display Name' });
    expect(changeName.status).toBe(200);
  });

  it('archive/unarchive require recent step-up, write audit rows, and refuse an already-matching state', async () => {
    const created = await create(validBody({ slug: 'journal-archive-test', shortName: 'JAT' }));
    const id = created.body.data.id;

    const freshAdmin = await createUser({ role: UserRole.ADMIN });
    const noStepUp = await api()
      .post(`${JOURNALS}/${id}/archive`)
      .set('Authorization', freshAdmin.auth)
      .send({ expectedVersion: 1 });
    expect(noStepUp.status).toBe(403);
    expect(noStepUp.body.error.code).toBe('STEP_UP_REQUIRED');

    await stepUpAdmin(admin);
    const archived = await api()
      .post(`${JOURNALS}/${id}/archive`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: 1 });
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    expect(archived.body.data.status).toBe('ARCHIVED');

    const alreadyArchived = await api()
      .post(`${JOURNALS}/${id}/archive`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: 2 });
    expect(alreadyArchived.status).toBe(409);
    expect(alreadyArchived.body.error.code).toBe('JOURNAL_STATE_CONFLICT');

    const unarchived = await api()
      .post(`${JOURNALS}/${id}/unarchive`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: 2 });
    expect(unarchived.status).toBe(200);
    expect(unarchived.body.data.status).toBe('ACTIVE');

    const actions = (
      await prisma.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: 'asc' } })
    ).map((a) => a.action);
    expect(actions).toContain('JOURNAL_ARCHIVED');
    expect(actions).toContain('JOURNAL_UNARCHIVED');
    await stepUpAdmin(admin);
  });

  it('the public journal list includes an archived journal, still tagged ARCHIVED (not hidden)', async () => {
    const created = await create(validBody({ slug: 'journal-public-archived', shortName: 'JPA' }));
    const id = created.body.data.id;
    await stepUpAdmin(admin);
    await api()
      .post(`${JOURNALS}/${id}/archive`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: 1 });

    const publicList = await api().get('/api/v1/public/journals');
    expect(publicList.status).toBe(200);
    const row = publicList.body.data.find((j: { id: string }) => j.id === id);
    expect(row).toMatchObject({ slug: 'journal-public-archived', status: 'ARCHIVED' });
    const activeRow = publicList.body.data.find((j: { id: string }) => j.id === defaultJournalId);
    expect(activeRow).toMatchObject({ status: 'ACTIVE' });
  });

  it('delete requires recent step-up, refuses a referenced journal, and refuses the default journal', async () => {
    await stepUpAdmin(admin);
    const empty = await create(validBody({ slug: 'journal-delete-empty', shortName: 'JDE' }));
    const referenced = await create(validBody({ slug: 'journal-delete-ref', shortName: 'JDR' }));
    await prisma.volume.create({
      data: { journalId: referenced.body.data.id, number: 1, year: 2026 },
    });

    const freshAdmin = await createUser({ role: UserRole.ADMIN });
    const noStepUp = await api()
      .delete(`${JOURNALS}/${empty.body.data.id}`)
      .set('Authorization', freshAdmin.auth)
      .query({ expectedVersion: 1 });
    expect(noStepUp.status).toBe(403);

    await stepUpAdmin(admin);
    const refDelete = await api()
      .delete(`${JOURNALS}/${referenced.body.data.id}`)
      .set('Authorization', admin.auth)
      .query({ expectedVersion: 1 });
    expect(refDelete.status).toBe(409);
    expect(refDelete.body.error.code).toBe('JOURNAL_NOT_EMPTY');

    const defaultDelete = await api()
      .delete(`${JOURNALS}/${defaultJournalId}`)
      .set('Authorization', admin.auth)
      .query({ expectedVersion: 1 });
    expect(defaultDelete.status).toBe(409);
    expect(defaultDelete.body.error.code).toBe('DEFAULT_JOURNAL_PROTECTED');

    const okDelete = await api()
      .delete(`${JOURNALS}/${empty.body.data.id}`)
      .set('Authorization', admin.auth)
      .query({ expectedVersion: 1 });
    expect(okDelete.status).toBe(200);
    expect(await prisma.journal.findUnique({ where: { id: empty.body.data.id } })).toBeNull();
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'JOURNAL_DELETED', entityId: empty.body.data.id },
    });
    expect([audit.userId, audit.userRole]).toEqual([admin.id, 'ADMIN']);
  });

  describe('Subject categories', () => {
    let journalId: string;

    beforeAll(async () => {
      const created = await create(
        validBody({ slug: 'journal-categories-test', shortName: 'JCT' }),
      );
      journalId = created.body.data.id;
    });

    const categories = (id = journalId) => `${JOURNALS}/${id}/subject-categories`;

    it('lists hasActiveSubjectCategory: false for a journal with no categories yet', async () => {
      const res = await api().get(JOURNALS).set('Authorization', admin.auth);
      const row = res.body.data.find((j: { id: string }) => j.id === journalId);
      expect(row.hasActiveSubjectCategory).toBe(false);
    });

    it('creates a category, audited', async () => {
      const res = await api()
        .post(categories())
        .set('Authorization', admin.auth)
        .send({ name: 'Computer Science' });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.data).toMatchObject({
        name: 'Computer Science',
        isActive: true,
        paperCount: 0,
      });
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'JOURNAL_SUBJECT_CATEGORY_CREATED' },
      });
      expect([audit.userId, audit.userRole]).toEqual([admin.id, 'ADMIN']);

      const list = await api().get(JOURNALS).set('Authorization', admin.auth);
      expect(list.body.data.find((j: { id: string }) => j.id === journalId)).toMatchObject({
        hasActiveSubjectCategory: true,
      });
    });

    it('refuses a duplicate name, case-insensitively', async () => {
      const dup = await api()
        .post(categories())
        .set('Authorization', admin.auth)
        .send({ name: 'computer science' });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('JOURNAL_SUBJECT_CATEGORY_NAME_TAKEN');
    });

    it('allows the same name on a DIFFERENT journal (unique per journal, not globally)', async () => {
      const other = await create(validBody({ slug: 'journal-categories-other', shortName: 'JCO' }));
      const res = await api()
        .post(categories(other.body.data.id))
        .set('Authorization', admin.auth)
        .send({ name: 'Computer Science' });
      expect(res.status).toBe(201);
    });

    it('renames a category', async () => {
      const list = await api().get(categories()).set('Authorization', admin.auth);
      const id = list.body.data[0].id;
      const renamed = await api()
        .patch(`${categories()}/${id}`)
        .set('Authorization', admin.auth)
        .send({ name: 'Computing' });
      expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
      expect(renamed.body.data.name).toBe('Computing');
    });

    it('deactivates a free category, reactivates it, and refuses deactivating one a draft paper still uses', async () => {
      const created = await api()
        .post(categories())
        .set('Authorization', admin.auth)
        .send({ name: 'Mathematics' });
      const id = created.body.data.id;

      const deactivated = await api()
        .patch(`${categories()}/${id}`)
        .set('Authorization', admin.auth)
        .send({ isActive: false });
      expect(deactivated.status).toBe(200);
      expect(deactivated.body.data.isActive).toBe(false);

      const reactivated = await api()
        .patch(`${categories()}/${id}`)
        .set('Authorization', admin.auth)
        .send({ isActive: true });
      expect(reactivated.status).toBe(200);
      expect(reactivated.body.data.isActive).toBe(true);

      // No real submission route can target a non-default journal yet (chunk 4); create the draft directly,
      // on the SAME journal as the category (the composite FK requires it).
      const draftPaper = await prisma.paper.create({
        data: {
          journalId,
          paperCode: `JCT-INUSE-${id.slice(0, 8)}`,
          submittingUserId: author.id,
          title: 'A Draft Using The Mathematics Category',
          abstract: 'An abstract for a category-in-use test paper.',
          subjectCategoryId: id,
          keywords: [],
          status: 'DRAFT',
          currentVersion: 1,
        },
      });
      expect(draftPaper.id).toBeDefined();

      const blocked = await api()
        .patch(`${categories()}/${id}`)
        .set('Authorization', admin.auth)
        .send({ isActive: false });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe('JOURNAL_SUBJECT_CATEGORY_IN_USE');
    });
  });

  it('a real paper submitted through the real route gets a volume created via the real admin route, scoped correctly', async () => {
    const volumeId = await ensureVolume(admin, 9500, 2026);
    const volume = await prisma.volume.findUniqueOrThrow({ where: { id: volumeId } });
    expect(volume.journalId).toBe(defaultJournalId);
  });
});
