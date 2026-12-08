import { afterAll, describe, expect, it } from 'vitest';
import { SubmissionTarget } from '@prisma/client';
import { resolvePaperBrandName } from '../src/modules/papers/paper-brand-name.js';
import { env } from '../src/config/env.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { createUser } from './helpers/factory.js';
import { DEFAULT_JOURNAL_SLUG } from '../src/modules/journals/default-journal.js';

/**
 * AGENTS.md §3.6: a document generated for one paper (decision letter, review certificate) must name that
 * paper's own journal or conference, never the platform-wide default — the gap found in chunk 5 while
 * verifying "any place one journal's data could still reach the wrong audience" (decision-letter.service.ts
 * and evaluator-history.service.ts both read env.JOURNAL_NAME unconditionally before this fix).
 */
describe('resolvePaperBrandName', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("resolves a JOURNAL paper's own journal name, not the default", async () => {
    await resetDatabase();
    const journal = await prisma.journal.create({
      data: { slug: 'brand-journal', name: 'The Brand Journal', shortName: 'TBJ' },
    });
    const name = await resolvePaperBrandName({
      submissionTarget: SubmissionTarget.JOURNAL,
      journalId: journal.id,
      conferenceId: null,
    });
    expect(name).toBe('The Brand Journal');
  });

  it("resolves a CONFERENCE paper's own conference name, never the word journal", async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const conference = await prisma.conference.create({
      data: {
        slug: 'brand-conf',
        name: 'The Brand Conference',
        acronym: 'TBC',
        editionYear: 2026,
        description: 'd',
        contactEmail: 'chair@brand-conf.example.test',
        timezone: 'UTC',
        submissionDeadline: new Date('2026-01-01'),
        createdById: admin.id,
      },
    });
    const name = await resolvePaperBrandName({
      submissionTarget: SubmissionTarget.CONFERENCE,
      journalId: null,
      conferenceId: conference.id,
    });
    expect(name).toBe('The Brand Conference');
  });

  it('falls back to the platform default journal name only when neither is resolvable', async () => {
    const name = await resolvePaperBrandName({
      submissionTarget: SubmissionTarget.JOURNAL,
      journalId: '00000000-0000-4000-8000-000000000000',
      conferenceId: null,
    });
    expect(name).toBe(env.JOURNAL_NAME);
  });

  it('the default journal itself resolves to its own name (never the raw env fallback once seeded)', async () => {
    const journal = await prisma.journal.findUniqueOrThrow({
      where: { slug: DEFAULT_JOURNAL_SLUG },
    });
    const name = await resolvePaperBrandName({
      submissionTarget: SubmissionTarget.JOURNAL,
      journalId: journal.id,
      conferenceId: null,
    });
    expect(name).toBe(journal.name);
  });
});
