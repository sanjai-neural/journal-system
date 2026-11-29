import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { env } from '../src/config/env.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, addCoAuthor, createUser, outbox, type TestUser } from './helpers/factory.js';
import { samplePdf } from './helpers/files.js';
import { createConferenceDraft, createPublishedConference } from './helpers/conference-factory.js';

/**
 * Amendment D (docs/CONFERENCE_DESIGN.md §0.D): every e-mail a conference paper can trigger through a reused
 * flow must use the conference's own name, never env.JOURNAL_NAME or the word "journal".
 */
describe('Conference e-mail wording: conference name, never the journal’s (Amendment D)', () => {
  let admin: TestUser;
  let author: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
  });

  beforeEach(async () => {
    outbox.clear();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function submitConferencePaper(conferenceSlug: string, trackId: string) {
    author = await createUser({ role: UserRole.AUTHOR });
    const paper = await createConferenceDraft(author, conferenceSlug, trackId);
    await addCoAuthor(author, paper.id, { isCorresponding: true, authorOrder: 1 });
    const label = `conf-notify-${paper.paperCode}`;
    await api()
      .post(`/api/v1/papers/${paper.id}/files`)
      .set('Authorization', author.auth)
      .attach('manuscript', await samplePdf(`${label}-original`), 'manuscript.pdf')
      .attach('blindedManuscript', await samplePdf(`${label}-blinded`), 'blinded.pdf')
      .field('blindedConfirmed', 'true');
    const submit = await api()
      .post(`/api/v1/papers/${paper.id}/submit`)
      .set('Authorization', author.auth);
    expect(submit.status).toBe(200);
    return paper;
  }

  it('submission confirmation: uses the conference name, not the journal’s', async () => {
    const { conference, track } = await createPublishedConference(admin);
    await submitConferencePaper(conference.slug, track.id);

    const mail = outbox.to(author.email)[0];
    expect(mail).toBeDefined();
    expect(mail.html).toContain(conference.name);
    expect(mail.html).not.toContain(env.JOURNAL_NAME);
    expect(mail.text).not.toContain(env.JOURNAL_NAME);
  });

  it('desk rejection: uses the conference name, not the journal’s', async () => {
    const { conference, track } = await createPublishedConference(admin);
    const paper = await submitConferencePaper(conference.slug, track.id);
    outbox.clear();

    await api()
      .post(`/api/v1/admin/papers/${paper.id}/start-screening`)
      .set('Authorization', admin.auth);
    const reject = await api()
      .post(`/api/v1/admin/papers/${paper.id}/desk-screening`)
      .set('Authorization', admin.auth)
      .send({ action: 'DESK_REJECT', decisionNotes: 'Out of scope for this conference track.' });
    expect(reject.status).toBe(200);

    const mail = outbox.to(author.email)[0];
    expect(mail).toBeDefined();
    expect(mail.html).toContain(conference.name);
    expect(mail.html).not.toContain(env.JOURNAL_NAME);
    expect(mail.text).not.toContain(env.JOURNAL_NAME);
  });

  it('withdrawal resolved: uses the conference name, not the journal’s', async () => {
    const { conference, track } = await createPublishedConference(admin);
    const paper = await submitConferencePaper(conference.slug, track.id);
    outbox.clear();

    const request = await api()
      .post(`/api/v1/papers/${paper.id}/withdraw`)
      .set('Authorization', author.auth)
      .send({ reason: 'The authors wish to withdraw this conference submission.' });
    expect(request.status).toBe(200);

    const resolve = await api()
      .post(`/api/v1/admin/papers/${paper.id}/withdrawal`)
      .set('Authorization', admin.auth)
      .send({ action: 'APPROVE' });
    expect(resolve.status).toBe(200);

    const mail = outbox.to(author.email)[0];
    expect(mail).toBeDefined();
    expect(mail.html).toContain(conference.name);
    expect(mail.html).not.toContain(env.JOURNAL_NAME);
    expect(mail.text).not.toContain(env.JOURNAL_NAME);
  });

  it('control: a JOURNAL paper’s submission confirmation still uses the journal’s name', async () => {
    const journalAuthor = await createUser({ role: UserRole.AUTHOR });
    const draft = await api()
      .post('/api/v1/papers')
      .set('Authorization', journalAuthor.auth)
      .send({
        title: 'A Control Journal Paper Title Long Enough',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        subjectCategory: 'Computer Science',
        keywords: ['control'],
      });
    await addCoAuthor(journalAuthor, draft.body.data.id, { isCorresponding: true, authorOrder: 1 });
    await api()
      .post(`/api/v1/papers/${draft.body.data.id}/files`)
      .set('Authorization', journalAuthor.auth)
      .attach('manuscript', await samplePdf('control-original'), 'manuscript.pdf')
      .attach('blindedManuscript', await samplePdf('control-blinded'), 'blinded.pdf')
      .field('blindedConfirmed', 'true');
    await api()
      .post(`/api/v1/papers/${draft.body.data.id}/submit`)
      .set('Authorization', journalAuthor.auth);

    const mail = outbox.to(journalAuthor.email)[0];
    expect(mail).toBeDefined();
    expect(mail.html).toContain(env.JOURNAL_NAME);
  });
});
