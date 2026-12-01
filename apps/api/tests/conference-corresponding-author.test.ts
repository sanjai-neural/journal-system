import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { addCoAuthor, api, createUser, uploadFiles, type TestUser } from './helpers/factory.js';
import { samplePdf } from './helpers/files.js';
import { createConferenceDraft, createPublishedConference } from './helpers/conference-factory.js';

/**
 * C3c close-out item 3: can a conference paper reach DECISION_PENDING with no corresponding-author
 * e-mail at all (so a batch release would have nothing to notify or e-mail)? No — this is impossible by
 * construction, for a conference paper exactly as for a journal one, because both rules below are
 * target-agnostic (papers.service.ts / paper-authors.service.ts never branch on submissionTarget):
 *
 *   1. Submission itself refuses without exactly one designated corresponding author
 *      (papers.service.ts:487-494, 409/422 NO_CORRESPONDING_AUTHOR) — proven directly below.
 *   2. That author's `email` is a required, `.email()`-validated field at creation
 *      (createPaperAuthorSchema) and stays `.email()`-validated on any later edit
 *      (updatePaperAuthorSchema) — it can never become blank or malformed.
 *   3. Authors can only be added, edited, removed or re-designated while the paper is still DRAFT
 *      (paper-authors.service.ts:38-44, 409 PAPER_STATUS_CONFLICT otherwise) — so the corresponding
 *      author set at submission time, with its validly-formatted e-mail, is permanent for the rest of
 *      the paper's life, including DECISION_PENDING and beyond. Proven directly below for a conference
 *      paper, which is new: the rule already existed, but nothing exercised it against a CONFERENCE
 *      paper before this test.
 *
 * No release-time "no corresponding author e-mail" blocker is added to the release checklist: it would be
 * unreachable dead code given the above, and a release gate reason that can never fire is a worse outcome
 * than no reason at all — the task's own text asks to add the blocker only if reaching the state is
 * *possible*.
 */
describe('A conference paper can never reach DECISION_PENDING (or be submitted at all) without a corresponding author e-mail', () => {
  let admin: TestUser;
  let author: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('submission is refused (no corresponding author at all): 422 NO_CORRESPONDING_AUTHOR', async () => {
    const { conference, track } = await createPublishedConference(admin);
    const draft = await createConferenceDraft(author, conference.slug, track.id);
    await addCoAuthor(author, draft.id, { authorOrder: 1, isCorresponding: false });
    const upload = await uploadFiles(author, draft.id, {
      manuscript: await samplePdf('no-corresponding-original'),
      blinded: await samplePdf('no-corresponding-blinded'),
    });
    expect(upload.status).toBe(201);

    const submit = await api()
      .post(`/api/v1/papers/${draft.id}/submit`)
      .set('Authorization', author.auth);
    expect(submit.status).toBe(422);
    expect(submit.body.error.code).toBe('NO_CORRESPONDING_AUTHOR');

    // Never reached SUBMITTED, so it can never reach DECISION_PENDING either.
    expect((await prisma.paper.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe(
      'DRAFT',
    );
  });

  it("the corresponding author's e-mail, once submitted, can never be changed, cleared or removed again", async () => {
    const { conference, track } = await createPublishedConference(admin);
    const draft = await createConferenceDraft(author, conference.slug, track.id);
    const corresponding = await addCoAuthor(author, draft.id, {
      authorOrder: 1,
      isCorresponding: true,
      email: 'original-corresponding@example.test',
    });
    const upload = await uploadFiles(author, draft.id, {
      manuscript: await samplePdf('locked-author-original'),
      blinded: await samplePdf('locked-author-blinded'),
    });
    expect(upload.status).toBe(201);
    const submit = await api()
      .post(`/api/v1/papers/${draft.id}/submit`)
      .set('Authorization', author.auth);
    expect(submit.status).toBe(200);

    // Not DRAFT any more: every author-roster mutation is refused, 409 PAPER_STATUS_CONFLICT.
    const editAttempt = await api()
      .patch(`/api/v1/papers/${draft.id}/authors/${corresponding.id}`)
      .set('Authorization', author.auth)
      .send({ email: 'changed@example.test' });
    expect(editAttempt.status).toBe(409);
    expect(editAttempt.body.error.code).toBe('PAPER_STATUS_CONFLICT');

    const removeAttempt = await api()
      .delete(`/api/v1/papers/${draft.id}/authors/${corresponding.id}`)
      .set('Authorization', author.auth);
    expect(removeAttempt.status).toBe(409);
    expect(removeAttempt.body.error.code).toBe('PAPER_STATUS_CONFLICT');

    const addAttempt = await addCoAuthor(author, draft.id, {
      authorOrder: 2,
      isCorresponding: true,
      email: 'new-corresponding@example.test',
    }).catch((e: Error) => e);
    expect(addAttempt).toBeInstanceOf(Error); // the helper throws on a non-201; confirms it was refused

    const finalAuthor = await prisma.paperAuthor.findUniqueOrThrow({
      where: { id: corresponding.id },
    });
    expect(finalAuthor.email).toBe('original-corresponding@example.test');
    expect(finalAuthor.isCorresponding).toBe(true);
  });
});
