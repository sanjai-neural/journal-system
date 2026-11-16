import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { buildChecklist } from '../src/modules/papers/submission-checklist.js';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  addCoAuthor,
  api,
  createDraft,
  createUser,
  submitPaperViaApi,
  uploadFiles,
  type TestUser,
} from './helpers/factory.js';
import { samplePdf } from './helpers/files.js';

/** The author's pre-submission checklist (Phase D1): server-authored, actionable, and about their own draft only. */
const allPassed = {
  hasTitle: true,
  hasAbstract: true,
  hasSubjectCategory: true,
  hasKeywords: true,
  hasAtLeastOneAuthor: true,
  hasCorrespondingAuthor: true,
  hasManuscriptFile: true,
  emailVerified: true,
  isDraft: true,
};
const LONG_ABSTRACT = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');

describe('buildChecklist (pure)', () => {
  const base = {
    checks: allPassed,
    abstract: LONG_ABSTRACT,
    keywords: ['a', 'b', 'c'],
    roster: [{ userId: 'u1', email: 'me@example.org' }],
    submitter: { id: 'u1', email: 'me@example.org' },
  };

  it('lists the nine required items in order with no hints once everything is satisfied', () => {
    const { items, advisories } = buildChecklist(base);
    expect(items.map((i) => i.id)).toEqual([
      'hasTitle',
      'hasAbstract',
      'hasSubjectCategory',
      'hasKeywords',
      'hasAtLeastOneAuthor',
      'hasCorrespondingAuthor',
      'hasManuscriptFile',
      'emailVerified',
      'isDraft',
    ]);
    expect(items.every((i) => i.passed && i.hint === null && i.fixStep === null)).toBe(true);
    expect(advisories).toEqual([]);
  });

  it('points each failing item to the wizard step that fixes it', () => {
    const { items } = buildChecklist({
      ...base,
      checks: {
        ...allPassed,
        hasTitle: false,
        hasCorrespondingAuthor: false,
        hasManuscriptFile: false,
        emailVerified: false,
      },
    });
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(by.hasTitle).toMatchObject({ passed: false, fixStep: 1 });
    expect(by.hasCorrespondingAuthor).toMatchObject({ passed: false, fixStep: 2 });
    expect(by.hasManuscriptFile).toMatchObject({ passed: false, fixStep: 3 });
    expect(by.emailVerified).toMatchObject({ passed: false, fixStep: null });
    expect(by.emailVerified.hint).toMatch(/verification link/i);
  });

  it('raises advisories (never blockers) for an abstract outside 150–350 words, fewer than three keywords and a submitter off the roster', () => {
    const { advisories } = buildChecklist({
      ...base,
      abstract:
        'Too short but long enough to pass the fifty character minimum for an abstract field.',
      keywords: ['one'],
      roster: [{ userId: null, email: 'someone.else@example.org' }],
    });
    expect(advisories.map((a) => a.id)).toEqual([
      'ABSTRACT_LENGTH',
      'KEYWORD_COUNT',
      'SUBMITTER_NOT_ON_ROSTER',
    ]);
    expect(
      buildChecklist({ ...base, abstract: Array(400).fill('w').join(' ') }).advisories[0].detail,
    ).toMatch(/400 words/);
  });

  it('recognises the submitter on the roster by account link or by e-mail (case-insensitive)', () => {
    const none = (roster: typeof base.roster) =>
      buildChecklist({ ...base, roster }).advisories.map((a) => a.id);
    expect(none([{ userId: 'u1', email: 'other@example.org' }])).toEqual([]);
    expect(none([{ userId: null, email: 'ME@Example.org' }])).toEqual([]);
  });

  it('does not nag about a missing abstract or keywords that are already blockers', () => {
    const { advisories } = buildChecklist({
      ...base,
      checks: { ...allPassed, hasAbstract: false, hasKeywords: false },
      abstract: '',
      keywords: [],
    });
    expect(advisories).toEqual([]);
  });
});

describe('GET /papers/:paperId/validate', () => {
  let author: TestUser;
  let intruder: TestUser;
  let evaluator: TestUser;
  let admin: TestUser;

  const validate = (paperId: string, as: TestUser = author) =>
    api().get(`/api/v1/papers/${paperId}/validate`).set('Authorization', as.auth);

  beforeAll(async () => {
    await resetDatabase();
    author = await createUser({
      role: UserRole.AUTHOR,
      firstName: 'Ada',
      lastName: 'Author',
      email: 'ada@checklist-authors.example.test',
    });
    intruder = await createUser({ role: UserRole.AUTHOR });
    evaluator = await createUser({ role: UserRole.EVALUATOR });
    admin = await createUser({ role: UserRole.ADMIN });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('guides an incomplete draft item by item and keeps the existing fields', async () => {
    const draft = await createDraft(author, { keywords: ['consensus'] });
    const res = await validate(draft.id);
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(Object.keys(data).sort()).toEqual([
      'advisories',
      'blockers',
      'checks',
      'isReadyToSubmit',
      'items',
    ]);
    expect(data.isReadyToSubmit).toBe(false);

    const by = Object.fromEntries(data.items.map((i: { id: string }) => [i.id, i]));
    expect(by.hasTitle.passed).toBe(true);
    expect(by.hasAtLeastOneAuthor).toMatchObject({ passed: false, fixStep: 2 });
    expect(by.hasManuscriptFile).toMatchObject({ passed: false, fixStep: 3 });
    expect(by.emailVerified.passed).toBe(true);
    // the items agree with the legacy checks and blockers
    for (const item of data.items) expect(item.passed, item.id).toBe(data.checks[item.id]);
    expect(data.blockers.length).toBe(
      data.items.filter((i: { passed: boolean }) => !i.passed).length,
    );
    // the sample abstract is short and there is one keyword: advisories, not blockers
    expect(data.advisories.map((a: { id: string }) => a.id)).toEqual(
      expect.arrayContaining(['ABSTRACT_LENGTH', 'KEYWORD_COUNT']),
    );
  });

  it('becomes ready once the roster and both files are in, and the submitter-off-roster advisory follows the roster', async () => {
    const draft = await createDraft(author);
    await addCoAuthor(author, draft.id, {
      email: 'someone.else@checklist-others.example.test',
      firstName: 'Sam',
      lastName: 'Else',
    });
    expect(
      (
        await uploadFiles(author, draft.id, {
          manuscript: await samplePdf('o'),
          blinded: await samplePdf('b'),
        })
      ).status,
    ).toBe(201);
    const off = await validate(draft.id);
    expect(off.body.data.isReadyToSubmit).toBe(true);
    expect(off.body.data.items.every((i: { passed: boolean }) => i.passed)).toBe(true);
    expect(off.body.data.advisories.map((a: { id: string }) => a.id)).toContain(
      'SUBMITTER_NOT_ON_ROSTER',
    );

    await addCoAuthor(author, draft.id, {
      email: author.email,
      firstName: 'Ada',
      lastName: 'Author',
      isCorresponding: false,
      authorOrder: 2,
    });
    const on = await validate(draft.id);
    expect(on.body.data.advisories.map((a: { id: string }) => a.id)).not.toContain(
      'SUBMITTER_NOT_ON_ROSTER',
    );
  });

  it('refuses unverified accounts and marks an already-submitted manuscript as unfixable here', async () => {
    // the server refuses to create drafts for unverified accounts, so verification is withdrawn after the draft exists
    const unverified = await createUser({ role: UserRole.AUTHOR });
    const draft = await createDraft(unverified);
    await prisma.user.update({
      where: { id: unverified.id },
      data: { isEmailVerified: false, emailVerifiedAt: null },
    });
    const res = await validate(draft.id, unverified);
    // the route itself is closed to unverified accounts; the in-service item (hint covered above) is defence in depth
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');

    const submitted = await submitPaperViaApi(author, {
      title: 'Checklist For A Manuscript Already Submitted',
    });
    const after = await validate(submitted.id);
    const isDraft = after.body.data.items.find((i: { id: string }) => i.id === 'isDraft');
    expect(isDraft).toMatchObject({ passed: false, fixStep: null });
    expect(after.body.data.isReadyToSubmit).toBe(false);
  });

  it('is private to the owner: other authors, evaluators, administrators and anonymous callers are refused', async () => {
    const draft = await createDraft(author, { title: 'A Private Draft Title Nobody Else May See' });
    expect((await api().get(`/api/v1/papers/${draft.id}/validate`)).status).toBe(401);
    for (const who of [intruder, evaluator, admin]) {
      const res = await validate(draft.id, who);
      expect([403, 404]).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toContain('items');
      expect(JSON.stringify(res.body)).not.toContain('Private Draft');
    }
    expect((await validate('not-a-uuid')).status).toBe(400);
  });

  it('exposes nothing but the checklist: no storage keys, checksums, file names, other people or review data', async () => {
    const paper = await submitPaperViaApi(author, {
      title: 'Checklist Leak Check For A Submitted Manuscript',
    });
    const draft = await createDraft(author, {
      title: 'Checklist Leak Check For A Draft Manuscript',
    });
    await addCoAuthor(author, draft.id, {});
    await uploadFiles(author, draft.id, {
      manuscript: await samplePdf('leak-o'),
      blinded: await samplePdf('leak-b'),
    });
    for (const id of [paper.id, draft.id]) {
      const text = JSON.stringify((await validate(id)).body);
      expect(text).not.toMatch(
        /FileKey|fileChecksum|checksum|storageKey|\.pdf|\.docx|sha256|filename/i,
      );
      expect(text).not.toMatch(
        /recommendation|confidential|qualityRating|evaluatorId|reviewId|assignment/i,
      );
      expect(text).not.toContain(intruder.email);
      expect(text).not.toContain(evaluator.email);
    }
  });
});
