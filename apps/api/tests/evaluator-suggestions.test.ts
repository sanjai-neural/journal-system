import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import {
  phrasesOverlap,
  scoreEvaluator,
  titleTerms,
} from '../src/modules/assignments/evaluator-suggestion.service.js';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  api,
  assignEvaluators,
  createUser,
  screenPaper,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';

/** Keyword-based evaluator suggestions for editors (Phase D1). Conflicts and authors' affiliations are excluded. */
describe('keyword scoring (pure)', () => {
  it('matches whole-word phrases only, in either direction, ignoring case and punctuation', () => {
    expect(phrasesOverlap('Machine Learning', 'machine-learning systems')).toBe(true);
    expect(phrasesOverlap('graph', 'paragraph')).toBe(false);
    expect(phrasesOverlap('fault tolerance', 'Byzantine fault tolerance protocols')).toBe(true);
    expect(phrasesOverlap('', 'anything')).toBe(false);
    expect(phrasesOverlap('quantum', 'quantum optics')).toBe(true);
  });

  it('weights keywords 3, subject category 2 and at most three distinctive title words 1 each', () => {
    const terms = {
      keywords: ['consensus', 'fault tolerance', 'blockchain'],
      subjectCategory: 'Computer Science',
      titleTerms: titleTerms('Byzantine Fault Tolerance In Wide Area Networks For Banking'),
    };
    expect(terms.titleTerms).toEqual([
      'byzantine',
      'fault',
      'tolerance',
      'wide',
      'area',
      'networks',
      'banking',
    ]);
    const full = scoreEvaluator(terms, {
      discipline: 'Computer Science',
      specializations: ['Distributed consensus', 'Byzantine fault tolerance', 'Wide area networks'],
    });
    // consensus 3 + fault tolerance 3 + category 2 + title words (byzantine, fault, tolerance → cap 3) 3
    expect(full.score).toBe(11);
    expect(full.matchedTerms).toEqual(
      expect.arrayContaining(['consensus', 'fault tolerance', 'Computer Science', 'byzantine']),
    );
    expect(
      scoreEvaluator(terms, { discipline: 'Marine Biology', specializations: ['Coral reefs'] }),
    ).toEqual({
      score: 0,
      matchedTerms: [],
    });
  });
});

describe('GET /admin/papers/:paperId/evaluator-suggestions', () => {
  let admin: TestUser;
  let author: TestUser;
  let paper: { id: string };
  let strong: TestUser;
  let partial: TestUser;
  let idleTwin: TestUser;
  let busyTwin: TestUser;
  const names: Record<string, string> = {};

  const suggest = (paperId: string, as: TestUser = admin, query = '') =>
    api()
      .get(`/api/v1/admin/papers/${paperId}/evaluator-suggestions${query}`)
      .set('Authorization', as.auth);

  const evaluator = async (label: string, options: Parameters<typeof createUser>[0] = {}) => {
    const user = await createUser({
      role: UserRole.EVALUATOR,
      maxActiveReviews: 5,
      firstName: label,
      lastName: 'Evaluator',
      ...options,
    });
    names[user.id] = label;
    return user;
  };

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({
      role: UserRole.AUTHOR,
      firstName: 'Xenia',
      lastName: 'Identifiable',
      email: 'xenia@author-institute.example.edu',
      affiliation: 'Secret Author Institute of Technology',
    });
    const coAuthorEvaluatorEmail = 'dual.role@some-other-place.example.org';
    paper = await submitPaperViaApi(author, {
      title: 'Byzantine Fault Tolerance In Wide Area Networks',
      subjectCategory: 'Computer Science',
      keywords: ['distributed consensus', 'fault tolerance'],
      coAuthors: [
        {
          firstName: 'Cora',
          lastName: 'Coauthor',
          email: coAuthorEvaluatorEmail,
          affiliation: 'Distant Coauthor Laboratory',
        },
      ],
    });
    await screenPaper(admin, paper.id);

    strong = await evaluator('Strong', {
      discipline: 'Computer Science',
      specializations: ['Distributed consensus', 'Fault tolerance', 'Wide area networks'],
    });
    partial = await evaluator('Partial', {
      discipline: 'Computer Science',
      specializations: ['Fault tolerance'],
    });
    idleTwin = await evaluator('IdleTwin', {
      discipline: 'Computer Science',
      specializations: ['Distributed consensus'],
    });
    busyTwin = await evaluator('BusyTwin', {
      discipline: 'Computer Science',
      specializations: ['Distributed consensus'],
    });

    // excluded for different reasons
    await evaluator('Unrelated', {
      discipline: 'Marine Biology',
      specializations: ['Coral reefs'],
    });
    await evaluator('Unavailable', {
      specializations: ['Distributed consensus', 'Fault tolerance'],
      available: false,
    });
    await evaluator('SameAffiliationAsAuthor', {
      specializations: ['Distributed consensus', 'Fault tolerance'],
      affiliation: 'Distant Coauthor Laboratory',
    });
    await evaluator('SameDomainAsAuthor', {
      specializations: ['Distributed consensus', 'Fault tolerance'],
      email: 'colleague@author-institute.example.edu',
    });
    await evaluator('IsACoAuthor', {
      specializations: ['Distributed consensus'],
      email: coAuthorEvaluatorEmail,
    });

    // BusyTwin holds an open assignment on another paper (so it has more load than IdleTwin)
    const filler = await evaluator('Filler', {
      discipline: 'Marine Biology',
      specializations: ['Coral reefs'],
    });
    const other = await submitPaperViaApi(author, {
      title: 'An Unrelated Paper Used To Create Workload',
    });
    await screenPaper(admin, other.id);
    const created = await assignEvaluators(admin, other.id, [busyTwin, filler]);
    expect(created.status).toBe(201);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('is available to administrators only', async () => {
    expect((await api().get(`/api/v1/admin/papers/${paper.id}/evaluator-suggestions`)).status).toBe(
      401,
    );
    for (const who of [author, strong]) {
      const res = await suggest(paper.id, who);
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain('suggestions');
    }
  });

  it('validates the paper id, the limit and unknown papers', async () => {
    expect((await suggest('not-a-uuid')).status).toBe(400);
    expect((await suggest('00000000-0000-4000-8000-000000000000')).status).toBe(404);
    for (const query of ['?limit=0', '?limit=21', '?limit=abc', '?limit=2.5']) {
      expect((await suggest(paper.id, admin, query)).status, query).toBe(400);
    }
  });

  it('ranks by keyword match, then spare capacity, and explains each match', async () => {
    const res = await suggest(paper.id);
    expect(res.status).toBe(200);
    const list = res.body.data.suggestions as Array<{
      userId: string;
      score: number;
      matchedTerms: string[];
    }>;
    // Strong: 3+3 keywords + 2 category + 3 title words = 11. Partial: 3 + 2 + 2 title words (fault, tolerance) = 7.
    // The twins match only "distributed consensus": 3 + 2 = 5 each, so spare capacity decides between them.
    expect(list.map((s) => names[s.userId])).toEqual(['Strong', 'Partial', 'IdleTwin', 'BusyTwin']);
    expect(list.map((s) => s.score)).toEqual([11, 7, 5, 5]);

    expect(list[0].matchedTerms).toEqual(
      expect.arrayContaining(['distributed consensus', 'fault tolerance']),
    );
    expect(res.body.data.basis).toMatchObject({
      keywords: ['distributed consensus', 'fault tolerance'],
      subjectCategory: 'Computer Science',
    });
  });

  it('leaves out conflicts, the authors’ affiliations, unavailable, at-capacity and no-overlap evaluators, and counts them', async () => {
    const res = await suggest(paper.id, admin, '?limit=20');
    const named = (res.body.data.suggestions as Array<{ userId: string }>).map(
      (s) => names[s.userId],
    );
    for (const banned of [
      'Unrelated',
      'Unavailable',
      'SameAffiliationAsAuthor',
      'SameDomainAsAuthor',
      'IsACoAuthor',
      'Filler',
    ]) {
      expect(named, `${banned} must not be suggested`).not.toContain(banned);
    }
    expect(res.body.data.excluded).toMatchObject({
      conflict: 2, // shared institutional domain + a co-author
      sameAffiliation: 1,
      unavailable: 1,
    });
    expect(res.body.data.excluded.noKeywordOverlap).toBeGreaterThanOrEqual(2); // Unrelated + Filler
  });

  it('never suggests an evaluator who is at capacity or already holds a slot in the open round', async () => {
    const capped = await evaluator('Capped', {
      maxActiveReviews: 1,
      specializations: ['Distributed consensus', 'Fault tolerance'],
    });
    const filler2 = await evaluator('Filler2', {
      discipline: 'Marine Biology',
      specializations: ['Coral reefs'],
    });
    const other = await submitPaperViaApi(author, {
      title: 'Another Unrelated Paper Used To Fill Capacity',
    });
    await screenPaper(admin, other.id);
    expect((await assignEvaluators(admin, other.id, [capped, filler2])).status).toBe(201);

    const first = await suggest(paper.id, admin, '?limit=20');
    const before = (first.body.data.suggestions as Array<{ userId: string }>).map(
      (s) => names[s.userId],
    );
    expect(before).not.toContain('Capped');
    expect(first.body.data.excluded.atCapacity).toBe(1);

    // assigning Strong and Partial to this paper removes them from the suggestions for this paper
    expect((await assignEvaluators(admin, paper.id, [strong, partial])).status).toBe(201);
    const after = await suggest(paper.id, admin, '?limit=20');
    const afterNames = (after.body.data.suggestions as Array<{ userId: string }>).map(
      (s) => names[s.userId],
    );
    expect(afterNames).not.toContain('Strong');
    expect(afterNames).not.toContain('Partial');
    expect(afterNames).toEqual(expect.arrayContaining(['IdleTwin']));
  });

  it('honours the limit', async () => {
    const res = await suggest(paper.id, admin, '?limit=1');
    expect(res.body.data.suggestions).toHaveLength(1);
  });
});
