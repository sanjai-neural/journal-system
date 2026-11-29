import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { createPublishedConference } from './helpers/conference-factory.js';

/** ConferenceCodeService: per-conference advisory lock (docs/CONFERENCE_DESIGN.md §3.2). */
describe('Conference paper code generation: concurrency and independence', () => {
  let admin: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('issues unique, sequential codes under concurrent submissions to one conference', async () => {
    const { conference, track } = await createPublishedConference(admin);
    const authors = await Promise.all(
      Array.from({ length: 8 }, () => createUser({ role: UserRole.AUTHOR })),
    );

    const results = await Promise.all(
      authors.map((author, i) =>
        api()
          .post('/api/v1/papers')
          .set('Authorization', author.auth)
          .send({
            title: `Concurrent Submission Number ${i} With A Long Enough Title`,
            abstract:
              'An abstract that is at least fifty characters long for validation purposes here.',
            keywords: ['x'],
            submissionTarget: 'CONFERENCE',
            conferenceSlug: conference.slug,
            trackId: track.id,
          }),
      ),
    );

    for (const res of results) expect(res.status).toBe(201);
    const codes = results.map((r) => r.body.data.paperCode as string);
    expect(new Set(codes).size).toBe(codes.length); // all unique

    const yearSuffix = String(conference.editionYear).slice(-2);
    const prefix = `${conference.acronym}${yearSuffix}-`;
    for (const code of codes) expect(code.startsWith(prefix)).toBe(true);

    const sequences = codes.map((c) => parseInt(c.slice(prefix.length), 10)).sort((a, b) => a - b);
    expect(sequences).toEqual(Array.from({ length: codes.length }, (_, i) => i + 1));
  });

  it('gives two different conferences independent counters even with the same edition year', async () => {
    const yearForBoth = new Date().getFullYear() + 5;
    const { conference: confA, track: trackA } = await createPublishedConference(admin, {
      acronym: 'ALPHA',
      editionYear: yearForBoth,
    });
    const { conference: confB, track: trackB } = await createPublishedConference(admin, {
      acronym: 'BETAA',
      editionYear: yearForBoth,
    });

    const authorA1 = await createUser({ role: UserRole.AUTHOR });
    const authorA2 = await createUser({ role: UserRole.AUTHOR });
    const authorB1 = await createUser({ role: UserRole.AUTHOR });

    const submit = (author: TestUser, slug: string, trackId: string) =>
      api()
        .post('/api/v1/papers')
        .set('Authorization', author.auth)
        .send({
          title: 'Independent Counter Test Paper Title Long Enough',
          abstract:
            'An abstract that is at least fifty characters long for validation purposes here.',
          keywords: ['x'],
          submissionTarget: 'CONFERENCE',
          conferenceSlug: slug,
          trackId,
        });

    const a1 = await submit(authorA1, confA.slug, trackA.id);
    const b1 = await submit(authorB1, confB.slug, trackB.id);
    const a2 = await submit(authorA2, confA.slug, trackA.id);

    expect(a1.body.data.paperCode).toBe(`ALPHA${String(yearForBoth).slice(-2)}-0001`);
    expect(a2.body.data.paperCode).toBe(`ALPHA${String(yearForBoth).slice(-2)}-0002`);
    expect(b1.body.data.paperCode).toBe(`BETAA${String(yearForBoth).slice(-2)}-0001`);
  });
});
