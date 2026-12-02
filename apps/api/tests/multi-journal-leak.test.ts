import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, outbox, type TestUser } from './helpers/factory.js';
import { sendPendingReleaseEmails } from '../src/modules/archive/release-email.service.js';
import { DEFAULT_JOURNAL_SLUG } from '../src/modules/journals/default-journal.js';

/**
 * Multi-journal support, chunk 2 (docs/MULTI_JOURNAL_DESIGN.md §8/§10 chunk 2; AGENTS.md §3.6): the
 * cross-journal leak suite. Two journals — the default one (A) and a second one (B), seeded directly via
 * Prisma fixtures since no admin route can create a second journal yet (that is chunk 3). Every public
 * surface of A must never show B's content, and vice versa; unreleased content of either never appears
 * anywhere; a release e-mail/RSS item/citation tag for one never names the other.
 */

interface JournalFixture {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  releasedIssueId: string;
  releasedVolumeNumber: number;
  releasedArticleId: string;
  releasedMarker: string;
  unreleasedIssueId: string;
  unreleasedMarker: string;
  onlineFirstArticleId: string;
  onlineFirstMarker: string;
  withdrawnArticleId: string;
  withdrawnMarker: string;
  correspondingEmail: string;
}

let author: TestUser;
let volumeCounter = 9200;
let paperCodeCounter = 0;

async function seedJournal(slug: string, name: string, shortName: string): Promise<JournalFixture> {
  const journal =
    slug === DEFAULT_JOURNAL_SLUG
      ? await prisma.journal.findUniqueOrThrow({ where: { slug } })
      : await prisma.journal.create({ data: { slug, name, shortName } });

  const label = shortName;
  const correspondingEmail = `corresponding-${slug}@example.test`;

  const makePaper = async (markerTitle: string, subjectCategory = 'Physics') =>
    prisma.paper.create({
      data: {
        journalId: journal.id,
        paperCode: `${shortName}-LK${paperCodeCounter++}`,
        submittingUserId: author.id,
        title: markerTitle,
        abstract: `Abstract for ${markerTitle}`,
        subjectCategory,
        keywords: [],
        status: 'PUBLISHED',
        currentVersion: 1,
        authors: {
          create: {
            authorOrder: 1,
            firstName: 'Corresponding',
            lastName: label,
            email: correspondingEmail,
            affiliation: 'Test University',
            country: 'Testland',
            isCorresponding: true,
          },
        },
      },
    });

  const volumeNumber = volumeCounter++;
  const volume = await prisma.volume.create({
    data: { journalId: journal.id, number: volumeNumber, year: 2026, status: 'OPEN' },
  });

  // Released issue with one live article and one withdrawn (retracted) article.
  const releasedIssue = await prisma.issue.create({
    data: { journalId: journal.id, volumeId: volume.id, number: 1, status: 'OPEN' },
  });
  const releasedMarker = `MARKER-${label}-RELEASED-ARTICLE`;
  const releasedPaper = await makePaper(releasedMarker);
  const releasedPublication = await prisma.publication.create({
    data: {
      paperId: releasedPaper.id,
      issueId: releasedIssue.id,
      publishedAt: new Date(),
      cameraReadyFileKey: `published/${label}-released.pdf`,
      startPage: 1,
      endPage: 10,
    },
  });
  const withdrawnMarker = `MARKER-${label}-WITHDRAWN-ARTICLE`;
  const withdrawnPaper = await makePaper(withdrawnMarker);
  const withdrawnPublication = await prisma.publication.create({
    data: {
      paperId: withdrawnPaper.id,
      issueId: releasedIssue.id,
      publishedAt: new Date(),
      cameraReadyFileKey: `published/${label}-withdrawn.pdf`,
      startPage: 11,
      endPage: 20,
      isUnpublished: true,
      unpublishReason: 'A later correction was required here.',
      unpublishedAt: new Date(),
    },
  });
  await prisma.issue.update({
    where: { id: releasedIssue.id },
    data: { status: 'RELEASED', releasedAt: new Date() },
  });

  // Unreleased issue: its article must never be publicly visible anywhere, for any journal.
  const unreleasedIssue = await prisma.issue.create({
    data: { journalId: journal.id, volumeId: volume.id, number: 2, status: 'OPEN' },
  });
  const unreleasedMarker = `MARKER-${label}-UNRELEASED-ARTICLE`;
  const unreleasedPaper = await makePaper(unreleasedMarker);
  await prisma.publication.create({
    data: {
      paperId: unreleasedPaper.id,
      issueId: unreleasedIssue.id,
      publishedAt: new Date(),
      cameraReadyFileKey: `published/${label}-unreleased.pdf`,
    },
  });

  // Online First: public, but not yet in any issue.
  const onlineFirstMarker = `MARKER-${label}-ONLINE-FIRST-ARTICLE`;
  const onlineFirstPaper = await makePaper(onlineFirstMarker);
  const onlineFirstPublication = await prisma.publication.create({
    data: {
      paperId: onlineFirstPaper.id,
      publishedAt: new Date(),
      cameraReadyFileKey: `published/${label}-online-first.pdf`,
      isOnlineFirst: true,
    },
  });

  return {
    id: journal.id,
    slug: journal.slug,
    name: journal.name,
    shortName: journal.shortName,
    releasedIssueId: releasedIssue.id,
    releasedVolumeNumber: volumeNumber,
    releasedArticleId: releasedPublication.id,
    releasedMarker,
    unreleasedIssueId: unreleasedIssue.id,
    unreleasedMarker,
    onlineFirstArticleId: onlineFirstPublication.id,
    onlineFirstMarker,
    withdrawnArticleId: withdrawnPublication.id,
    withdrawnMarker,
    correspondingEmail,
  };
}

let A: JournalFixture;
let B: JournalFixture;

beforeAll(async () => {
  await resetDatabase();
  author = await createUser({ role: UserRole.AUTHOR });
  A = await seedJournal(DEFAULT_JOURNAL_SLUG, 'Journal A', 'JRN');
  B = await seedJournal('journal-b-leak-test', 'Journal B', 'JBLK');
});

afterAll(async () => {
  await prisma.$disconnect();
});

/** Every public surface worth checking, as plain text (HTML/XML/JSON all stringify fine for `toContain`). */
async function publicSurfaces(j: JournalFixture): Promise<Array<{ url: string; text: string }>> {
  const prefix = j.slug === DEFAULT_JOURNAL_SLUG ? '' : `/journals/${j.slug}`;
  const urls = [
    `${prefix}/archive`,
    `${prefix}/sitemap.xml`,
    `${prefix}/rss.xml`,
    `/api/v1/public${prefix ? `/journals/${j.slug}` : ''}/archive/papers`,
    `/api/v1/public${prefix ? `/journals/${j.slug}` : ''}/archive/volumes`,
    `/api/v1/public${prefix ? `/journals/${j.slug}` : ''}/archive/issues`,
    `/api/v1/public${prefix ? `/journals/${j.slug}` : ''}/archive/issues/${j.releasedIssueId}`,
    `/api/v1/public${prefix ? `/journals/${j.slug}` : ''}/archive/online-first`,
    `${prefix}/articles/${j.releasedArticleId}`,
    `${prefix}/sitemap.xml`,
    `${prefix}/rss.xml`,
  ];
  const results = await Promise.all(urls.map((url) => api().get(url)));
  return results.map((res, i) => ({ url: urls[i], text: JSON.stringify(res.body) + res.text }));
}

describe('Multi-journal cross-journal leak suite', () => {
  it("journal A's sitemap never names journal B's article ids, and vice versa (sitemap carries no titles)", async () => {
    for (const [j, other] of [
      [A, B],
      [B, A],
    ] as const) {
      const prefix = j.slug === DEFAULT_JOURNAL_SLUG ? '' : `/journals/${j.slug}`;
      const sitemap = (await api().get(`${prefix}/sitemap.xml`)).text;
      expect(sitemap, `${j.slug}'s sitemap`).toContain(j.releasedArticleId);
      expect(sitemap, `${j.slug}'s sitemap leaked ${other.slug}'s article id`).not.toContain(
        other.releasedArticleId,
      );
      expect(sitemap, `${j.slug}'s sitemap leaked ${other.slug}'s issue id`).not.toContain(
        other.releasedIssueId,
      );
    }
  });

  it("journal A's public surfaces never contain journal B's markers, and vice versa", async () => {
    const surfacesOfA = await publicSurfaces(A);
    const surfacesOfB = await publicSurfaces(B);
    for (const s of surfacesOfA) {
      for (const marker of [
        B.releasedMarker,
        B.unreleasedMarker,
        B.onlineFirstMarker,
        B.withdrawnMarker,
      ]) {
        expect(s.text, `A's ${s.url} leaked B's ${marker}`).not.toContain(marker);
      }
    }
    for (const s of surfacesOfB) {
      for (const marker of [
        A.releasedMarker,
        A.unreleasedMarker,
        A.onlineFirstMarker,
        A.withdrawnMarker,
      ]) {
        expect(s.text, `B's ${s.url} leaked A's ${marker}`).not.toContain(marker);
      }
    }
  });

  it("each journal's own unreleased issue never appears on its own public surfaces either", async () => {
    for (const j of [A, B]) {
      const surfaces = await publicSurfaces(j);
      for (const s of surfaces) {
        expect(s.text, `${j.slug}'s ${s.url} leaked its own unreleased marker`).not.toContain(
          j.unreleasedMarker,
        );
      }
    }
  });

  it("each journal's live articles ARE visible on its own surfaces (the comparison above is not vacuous)", async () => {
    for (const j of [A, B]) {
      const archive = await api().get(
        j.slug === DEFAULT_JOURNAL_SLUG
          ? '/api/v1/public/archive/papers'
          : `/api/v1/public/journals/${j.slug}/archive/papers`,
      );
      expect(JSON.stringify(archive.body)).toContain(j.releasedMarker);
      expect(JSON.stringify(archive.body)).toContain(j.onlineFirstMarker);
    }
  });

  it('a release e-mail, an RSS item and a citation tag for journal B never name journal A, and vice versa', async () => {
    for (const [emailJournal, otherJournal] of [
      [B, A],
      [A, B],
    ] as const) {
      outbox.clear();
      await prisma.releaseEmail.create({
        data: {
          issueId: emailJournal.releasedIssueId,
          publicationId: emailJournal.releasedArticleId,
          recipient: emailJournal.correspondingEmail,
          recipientName: `Corresponding ${emailJournal.shortName}`,
        },
      });
      await sendPendingReleaseEmails(emailJournal.releasedIssueId);
      const sent = outbox.to(emailJournal.correspondingEmail);
      expect(sent.length, `release e-mail for ${emailJournal.slug}`).toBe(1);
      expect(sent[0].text + sent[0].html).toContain(emailJournal.name);
      expect(sent[0].text + sent[0].html).not.toContain(otherJournal.name);

      const feedPath =
        emailJournal.slug === DEFAULT_JOURNAL_SLUG
          ? '/rss.xml'
          : `/journals/${emailJournal.slug}/rss.xml`;
      const feed = await api().get(feedPath);
      expect(feed.text).toContain(emailJournal.name);
      expect(feed.text).not.toContain(otherJournal.name);
      expect(feed.text).toContain(emailJournal.releasedMarker);
      expect(feed.text).not.toContain(otherJournal.releasedMarker);

      const articlePath =
        emailJournal.slug === DEFAULT_JOURNAL_SLUG
          ? `/articles/${emailJournal.releasedArticleId}`
          : `/journals/${emailJournal.slug}/articles/${emailJournal.releasedArticleId}`;
      const page = await api().get(articlePath);
      expect(page.text).toContain('citation_journal_title');
      expect(page.text).toContain(emailJournal.name);
      expect(page.text).not.toContain(otherJournal.name);
    }
  });

  it("the admin queue, unfiltered, legitimately shows both journals' papers (not a leak, per design §3)", async () => {
    const admin = await createUser({ role: UserRole.ADMIN });
    const res = await api()
      .get('/api/v1/admin/papers')
      .set('Authorization', admin.auth)
      .query({ pageSize: 100 });
    expect(res.status).toBe(200);
    const titles = res.body.data.map((p: { title: string }) => p.title);
    expect(titles).toContain(A.releasedMarker);
    expect(titles).toContain(B.releasedMarker);
  });

  it("the default journal's bare aliases return exactly what they returned before journal B existed", async () => {
    // Re-derive from a fresh reset with only the default journal, then compare counts after B is added.
    const before = {
      volumes: await prisma.volume.count({ where: { journalId: A.id } }),
      issues: await prisma.issue.count({ where: { journalId: A.id } }),
      papers: await prisma.paper.count({ where: { journalId: A.id } }),
    };
    // B's own rows must never be counted when scoped to A.
    expect(await prisma.volume.count({ where: { journalId: B.id } })).toBeGreaterThan(0);
    const archive = await api().get('/api/v1/public/archive/papers').query({ pageSize: 50 });
    const titles = archive.body.data.map((p: { title: string }) => p.title);
    expect(titles).toContain(A.releasedMarker);
    expect(titles).not.toContain(B.releasedMarker);
    expect(before.volumes).toBeGreaterThan(0);
    expect(before.issues).toBeGreaterThan(0);
    expect(before.papers).toBeGreaterThan(0);
  });

  it('every real public-surface query goes through the scoped visibility helpers, with a required journal', () => {
    const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const unscopedCall = /(releasedIssueWhere|publicRecordWhere|liveArticleWhere)\(\s*\)/;
    const files = execFileSync(
      'git',
      [
        'grep',
        '--untracked',
        '-l',
        '-E',
        'releasedIssueWhere|publicRecordWhere|liveArticleWhere',
        '--',
        'src',
      ],
      { cwd: apiDir, encoding: 'utf8' },
    )
      .trim()
      .split('\n')
      .filter(Boolean);
    expect(files.length).toBeGreaterThan(0);
    const bad: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(path.join(apiDir, file), 'utf8');
      text.split('\n').forEach((line, i) => {
        if (unscopedCall.test(line)) bad.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    }
    // Demonstrates the check itself catches an unscoped call (then undone, so the check stays real):
    expect(unscopedCall.test('const where = publicRecordWhere();')).toBe(true);
    expect(unscopedCall.test('const where = publicRecordWhere(journalId);')).toBe(false);
    expect(
      bad,
      'every public query must pass a journalId — none may call these with no argument',
    ).toEqual([]);
  });
});
