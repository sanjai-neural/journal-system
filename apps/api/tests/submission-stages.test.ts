import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { SUBMISSION_STAGE_STATUSES } from '@journal/shared-types';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  api,
  assignEvaluators,
  createDraft,
  createUser,
  screenPaper,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';
import { decide, reviewBody, reviewedPaper, SCORE_CRITERIA } from './helpers/flow.js';
import {
  agreementOf,
  averageOf,
  STAGE_STATUSES,
  SUBMISSION_STAGES,
} from '../src/modules/editorial/submission-stages.js';
import { giveAcceptedAndPaidFee, givePeerReviewEvidence } from './helpers/evidence.js';

/**
 * The four workflow pages of the admin Submissions area: GET /admin/papers?stage=…, its other new filters, and
 * GET /admin/papers/stage-counts (real routers, real database).
 */

const NON_DRAFT = Object.values(PaperStatus).filter((s) => s !== PaperStatus.DRAFT);

let admin: TestUser;
let author: TestUser;
let e1: TestUser;
let e2: TestUser;
let e3: TestUser;

interface Item {
  id: string;
  paperCode: string;
  title: string;
  status: PaperStatus;
  slots: Array<{
    assignment: {
      status: string;
      deadlineAt: string;
      isOverdue: boolean;
      submittedAt: string | null;
    } | null;
  }>;
  reviewSummary: null | {
    reviews: Array<{ slotNumber: number; evaluatorName: string; recommendation: string }>;
    averageScore: number | null;
    agreement: string | null;
    isEditorOnly: boolean;
  };
}

const list = async (query: string): Promise<{ items: Item[]; total: number }> => {
  const res = await api()
    .get(`/api/v1/admin/papers?pageSize=100&${query}`)
    .set('Authorization', admin.auth);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { items: res.body.data, total: res.body.meta.totalCount };
};
const counts = async () => {
  const res = await api().get('/api/v1/admin/papers/stage-counts').set('Authorization', admin.auth);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data as { new: number; reviewing: number; reviewSubmitted: number; all: number };
};
/** Where one paper shows up: the three workflow pages and "all". */
const pagesShowing = async (paperId: string): Promise<string[]> => {
  const found: string[] = [];
  for (const stage of ['new', 'reviewing', 'review-submitted']) {
    if ((await list(`stage=${stage}`)).items.some((p) => p.id === paperId)) found.push(stage);
  }
  return found;
};
const itemOf = async (paperId: string, query = ''): Promise<Item> => {
  const item = (await list(query)).items.find((p) => p.id === paperId);
  if (!item) throw new Error(`paper ${paperId} not listed for "${query}"`);
  return item;
};
const respond = (who: TestUser, assignmentId: string, action: 'ACCEPT' | 'DECLINE') =>
  api()
    .post(`/api/v1/evaluator/assignments/${assignmentId}/respond`)
    .set('Authorization', who.auth)
    .send(action === 'ACCEPT' ? { action } : { action, declineReason: 'Outside my field' });
const review = (who: TestUser, assignmentId: string, body: Record<string, unknown>) =>
  api()
    .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
    .set('Authorization', who.auth)
    .send(body);

/** A screened paper with both evaluators invited. */
const invited = async (title: string) => {
  const paper = await submitPaperViaApi(author, { title });
  await screenPaper(admin, paper.id);
  const res = await assignEvaluators(admin, paper.id, [e1, e2]);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const [s1, s2] = res.body.data.assignments as Array<{ assignmentId: string }>;
  return { paper, s1: s1.assignmentId, s2: s2.assignmentId };
};

const setUp = async () => {
  await resetDatabase();
  admin = await createUser({ role: UserRole.ADMIN });
  author = await createUser({ role: UserRole.AUTHOR, firstName: 'Ada', lastName: 'Lovelace' });
  const ev = (firstName: string, lastName: string) =>
    createUser({ role: UserRole.EVALUATOR, firstName, lastName, maxActiveReviews: 50 });
  e1 = await ev('Alan', 'Turing');
  e2 = await ev('Claude', 'Shannon');
  e3 = await ev('Edsger', 'Dijkstra');
};

afterAll(async () => {
  await prisma.$disconnect();
});

// --------------------------------------------------------------------------------------------------------------
describe('stage definitions', () => {
  it('put every status except DRAFT in exactly one stage', () => {
    const placed = Object.values(STAGE_STATUSES).flat();
    expect([...placed].sort()).toEqual([...NON_DRAFT].sort());
    expect(new Set(placed).size).toBe(placed.length);
  });

  it('are the same in the API and in the shared contract the web uses', () => {
    expect(STAGE_STATUSES).toEqual(SUBMISSION_STAGE_STATUSES);
  });

  it('call a pair agreeing only for two accepts or two rejects, and average every score', () => {
    expect(agreementOf(['ACCEPT', 'ACCEPT'])).toBe('BOTH_ACCEPT');
    expect(agreementOf(['REJECT', 'REJECT'])).toBe('BOTH_REJECT');
    expect(agreementOf(['ACCEPT', 'REJECT'])).toBe('MIXED');
    expect(agreementOf(['ACCEPT', 'MINOR_REVISION'])).toBe('MIXED');
    expect(agreementOf(['MAJOR_REVISION', 'MAJOR_REVISION'])).toBe('MIXED');
    expect(agreementOf(['ACCEPT'])).toBeNull();
    expect(agreementOf([])).toBeNull();
    expect(averageOf([])).toBeNull();
    expect(averageOf([3, 4, 4])).toBe(3.7);
    expect(averageOf([5, 5])).toBe(5);
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('GET /admin/papers by stage, one paper in every status', () => {
  const ids = new Map<PaperStatus, string>();
  let draftId: string;

  beforeAll(async () => {
    await setUp();
    for (const status of NON_DRAFT) {
      const paper = await submitPaperViaApi(author, {
        title: `Stage Fixture In Status ${status.replace(/_/g, ' ')}`,
      });
      // the database's publication gate allows production only after ACCEPTED, so walk there
      const path: PaperStatus[] =
        status === 'PUBLISHED'
          ? ['ACCEPTED', 'IN_PRODUCTION', 'PUBLISHED']
          : status === 'IN_PRODUCTION'
            ? ['ACCEPTED', 'IN_PRODUCTION']
            : [status];
      if (status === 'PAID_AWAITING_PUBLICATION') await giveAcceptedAndPaidFee(paper.id);
      // Rule 14: production also needs the acceptance evidence, so the fixture records it before the walk
      if (path.includes('IN_PRODUCTION')) await givePeerReviewEvidence(paper.id, admin, [e1, e2]);
      for (const step of path) {
        await prisma.paper.update({ where: { id: paper.id }, data: { status: step } });
      }
      ids.set(status, paper.id);
    }
    draftId = (await createDraft(author, { title: 'A Draft That Editors Must Never See' })).id;
  });

  it.each(SUBMISSION_STAGES)('stage=%s returns exactly its statuses', async (stage) => {
    const { items, total } = await list(`stage=${stage}`);
    expect(items.map((p) => p.status).sort()).toEqual([...STAGE_STATUSES[stage]].sort());
    expect(items.map((p) => p.id).sort()).toEqual(
      STAGE_STATUSES[stage].map((s) => ids.get(s)!).sort(),
    );
    expect(total).toBe(STAGE_STATUSES[stage].length);
  });

  it('never lists a draft: not without a stage, not in any stage, not even when asked for', async () => {
    const all = await list('');
    expect(all.total).toBe(NON_DRAFT.length);
    expect(all.items.map((p) => p.id)).not.toContain(draftId);
    for (const stage of SUBMISSION_STAGES) {
      expect((await list(`stage=${stage}`)).items.map((p) => p.id)).not.toContain(draftId);
      expect((await list(`stage=${stage}&status=DRAFT`)).total).toBe(0);
    }
    expect((await list('status=DRAFT')).total).toBe(0);
  });

  it('combines stage with an exact status (both must hold)', async () => {
    expect((await list('stage=new&status=SUBMITTED')).items.map((p) => p.status)).toEqual([
      'SUBMITTED',
    ]);
    expect((await list('stage=new&status=PUBLISHED')).total).toBe(0);
  });

  it('counts exactly what the lists show', async () => {
    expect(await counts()).toEqual({
      new: (await list('stage=new')).total,
      reviewing: (await list('stage=reviewing')).total,
      reviewSubmitted: (await list('stage=review-submitted')).total,
      all: (await list('')).total,
    });
    expect(await counts()).toEqual({
      new: 4,
      reviewing: 1,
      reviewSubmitted: 2,
      all: NON_DRAFT.length,
    });
  });

  it('refuses a stage that does not exist, and any parameter on the counts', async () => {
    for (const url of [
      '/api/v1/admin/papers?stage=drafts',
      '/api/v1/admin/papers?stage=NEW',
      '/api/v1/admin/papers?evaluatorDeclined=yes',
      '/api/v1/admin/papers/stage-counts?stage=new',
    ]) {
      const res = await api().get(url).set('Authorization', admin.auth);
      expect(res.status, url).toBe(400);
      expect(res.body.error.code, url).toBe('VALIDATION_ERROR');
    }
  });

  it('is admin-only, counts included', async () => {
    for (const url of [
      '/api/v1/admin/papers?stage=review-submitted',
      '/api/v1/admin/papers/stage-counts',
    ]) {
      expect((await api().get(url)).status, url).toBe(401);
      for (const who of [author, e1]) {
        const res = await api().get(url).set('Authorization', who.auth);
        expect(res.status, url).toBe(403);
        expect(res.body.data, url).toBeUndefined();
      }
    }
  });

  it('filters by submitted date, a bare day covering the whole day at both ends', async () => {
    const day = (id: string, at: string) =>
      prisma.paper.update({ where: { id }, data: { submittedAt: new Date(at) } });
    await day(ids.get('SUBMITTED')!, '2026-03-10T00:00:00.000Z');
    await day(ids.get('ACCEPTED')!, '2026-03-10T23:59:59.000Z');
    await day(ids.get('PUBLISHED')!, '2026-03-11T00:00:00.000Z');
    const within = await list('submittedFrom=2026-03-10&submittedTo=2026-03-10');
    expect(within.items.map((p) => p.status).sort()).toEqual(['ACCEPTED', 'SUBMITTED']);
    // a full timestamp is taken as given
    const exact = await list(
      'submittedFrom=2026-03-10T00:00:00.000Z&submittedTo=2026-03-10T12:00:00.000Z',
    );
    expect(exact.items.map((p) => p.status)).toEqual(['SUBMITTED']);
    for (const bad of ['2026-13-01', '2026-02-30', 'yesterday']) {
      const res = await api()
        .get(`/api/v1/admin/papers?submittedTo=${bad}`)
        .set('Authorization', admin.auth);
      expect(res.status, bad).toBe(400);
    }
  });

  it('sorts by submitted date (newest by default), title, status and last update, with stable pages', async () => {
    const codes = async (query: string) => (await list(query)).items.map((p) => p.paperCode);
    const rows = await prisma.paper.findMany({ where: { status: { not: 'DRAFT' } } });
    const by = (value: (r: (typeof rows)[number]) => number | string, dir: 1 | -1) =>
      [...rows]
        .sort((x, y) => {
          const [a, b] = [value(x), value(y)];
          return a === b ? y.paperNumber - x.paperNumber : a < b ? -dir : dir;
        })
        .map((r) => r.paperCode);
    expect(await codes('')).toEqual(by((r) => r.submittedAt!.getTime(), -1));
    expect(await codes('sortBy=title&sortOrder=asc')).toEqual(by((r) => r.title, 1));
    expect(await codes('sortBy=updatedAt&sortOrder=asc')).toEqual(
      by((r) => r.updatedAt.getTime(), 1),
    );
    // enum order is the lifecycle order
    expect(await codes('sortBy=status&sortOrder=asc')).toEqual(
      by((r) => Object.values(PaperStatus).indexOf(r.status), 1),
    );

    // all dates equal: every paper must still appear exactly once across the pages
    await prisma.paper.updateMany({ data: { submittedAt: new Date('2026-04-01T00:00:00Z') } });
    const paged: string[] = [];
    for (let page = 1; page <= 4; page += 1) {
      const res = await api()
        .get(`/api/v1/admin/papers?pageSize=4&page=${page}`)
        .set('Authorization', admin.auth);
      paged.push(...(res.body.data as Item[]).map((p) => p.paperCode));
    }
    expect(paged).toEqual(by((r) => r.paperNumber, -1));
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('a paper moves through the pages by the existing workflow', () => {
  beforeAll(setUp);

  it('New → Reviewing when the second evaluator accepts → Review submitted with the second review → out on a decision', async () => {
    const { paper, s1, s2 } = await invited('A Paper Followed Across The Four Submission Pages');
    expect(await pagesShowing(paper.id)).toEqual(['new']);
    const before = await counts();

    expect((await respond(e1, s1, 'ACCEPT')).status).toBe(200);
    expect(await pagesShowing(paper.id)).toEqual(['new']); // one acceptance is not enough
    expect(await counts()).toEqual(before);

    await acceptAssignment(e2, s2);
    expect(await pagesShowing(paper.id)).toEqual(['reviewing']);
    expect(await counts()).toEqual({ ...before, new: before.new - 1, reviewing: 1 });
    const running = await itemOf(paper.id, 'stage=reviewing');
    expect(running.status).toBe('UNDER_REVIEW');
    expect(running.reviewSummary).toBeNull();
    expect(running.slots.map((s) => s.assignment!.submittedAt)).toEqual([null, null]);
    expect(running.slots.map((s) => s.assignment!.isOverdue)).toEqual([false, false]);

    // an accepted review past its deadline is overdue
    await prisma.reviewAssignment.update({
      where: { id: s2 },
      data: { deadlineAt: new Date(Date.now() - 86_400_000) },
    });
    const late = await itemOf(paper.id, 'stage=reviewing');
    expect(late.slots.map((s) => s.assignment!.isOverdue)).toEqual([false, true]);
    expect(Date.parse(late.slots[1].assignment!.deadlineAt)).toBeLessThan(Date.now());

    expect((await review(e1, s1, reviewBody('ACCEPT', 'A'))).status).toBe(201);
    expect(await pagesShowing(paper.id)).toEqual(['reviewing']); // 1 of 2
    const half = await itemOf(paper.id, 'stage=reviewing');
    expect(half.slots.filter((s) => s.assignment!.submittedAt).length).toBe(1);
    expect(half.reviewSummary).toBeNull(); // nothing about a recommendation while the round runs

    expect((await review(e2, s2, reviewBody('ACCEPT', 'B'))).status).toBe(201);
    expect(await pagesShowing(paper.id)).toEqual(['review-submitted']);
    expect(await counts()).toEqual({ ...before, new: before.new - 1, reviewSubmitted: 1 });
    const waiting = await itemOf(paper.id, 'stage=review-submitted');
    expect(waiting.status).toBe('DECISION_PENDING');
    const stored = await prisma.reviewScore.findMany({
      where: { review: { assignmentId: { in: [s1, s2] } } },
    });
    expect(stored).toHaveLength(SCORE_CRITERIA.length * 2);
    expect(waiting.reviewSummary).toEqual({
      reviews: [
        { slotNumber: 1, evaluatorName: 'Alan Turing', recommendation: 'ACCEPT' },
        { slotNumber: 2, evaluatorName: 'Claude Shannon', recommendation: 'ACCEPT' },
      ],
      averageScore: 4,
      agreement: 'BOTH_ACCEPT',
      isEditorOnly: false,
    });

    // Rule 14: two "accept" recommendations publish nothing and decide nothing
    const archive = await api().get('/api/v1/public/archive/papers');
    expect(JSON.stringify(archive.body)).not.toContain(paper.paperCode);
    expect(await prisma.publication.count()).toBe(0);
    expect(await prisma.editorialDecision.count({ where: { paperId: paper.id } })).toBe(0);

    expect((await decide(admin, paper.id, 'ACCEPT')).status).toBe(201);
    expect(await pagesShowing(paper.id)).toEqual([]);
    expect((await itemOf(paper.id, 'stage=decided')).status).toBe('ACCEPTED');
    expect((await itemOf(paper.id)).reviewSummary).toBeNull();
    expect(await counts()).toEqual({ ...before, new: before.new - 1 });
    // accepted is still not published
    expect(JSON.stringify((await api().get('/api/v1/public/archive/papers')).body)).not.toContain(
      paper.paperCode,
    );
    expect(await prisma.publication.count()).toBe(0);
  });

  it('shows a mixed pair as mixed, and a revision waiting for re-review back under New', async () => {
    const { paper, s1, s2 } = await invited('A Paper Whose Two Evaluators Do Not Agree At All');
    await acceptAssignment(e1, s1);
    await acceptAssignment(e2, s2);
    expect((await review(e1, s1, reviewBody('ACCEPT', 'C'))).status).toBe(201);
    expect((await review(e2, s2, reviewBody('REJECT', 'D'))).status).toBe(201);
    expect((await itemOf(paper.id, 'stage=review-submitted')).reviewSummary!.agreement).toBe(
      'MIXED',
    );
    expect((await decide(admin, paper.id, 'MINOR_REVISION')).status).toBe(201);
    expect((await itemOf(paper.id, 'stage=revision')).status).toBe('REVISION_REQUIRED');
    expect(await pagesShowing(paper.id)).toEqual([]);

    await prisma.paper.update({ where: { id: paper.id }, data: { status: 'REVISION_SUBMITTED' } });
    expect(await pagesShowing(paper.id)).toEqual(['new']);
    const back = await itemOf(paper.id, 'stage=new');
    expect(back.slots.map((s) => s.assignment)).toEqual([null, null]); // a new round would be opened

    // the editor may instead decide alone: it waits for a decision with no reviews to summarise
    const alone = await api()
      .post(`/api/v1/admin/papers/${paper.id}/editor-only-round`)
      .set('Authorization', admin.auth)
      .send();
    expect(alone.status, JSON.stringify(alone.body)).toBe(201);
    expect((await itemOf(paper.id, 'stage=review-submitted')).reviewSummary).toEqual({
      reviews: [],
      averageScore: null,
      agreement: null,
      isEditorOnly: true,
    });
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('evaluatorDeclined: a decline in the current round', () => {
  beforeAll(setUp);

  const declinedCodes = async (extra = '') =>
    (await list(`evaluatorDeclined=true&${extra}`)).items.map((p) => p.paperCode).sort();

  it('keeps papers with a declined assignment, also once the slot is refilled, and nobody else', async () => {
    const quiet = await invited('A Paper Where Nobody Has Declined Anything Yet');
    const hit = await invited('A Paper Where One Evaluator Declined The Invitation');
    const none = await submitPaperViaApi(author, { title: 'A Paper That Has No Review Round' });
    expect(await declinedCodes()).toEqual([]);

    expect((await respond(e1, hit.s1, 'DECLINE')).status).toBe(200);
    expect(await declinedCodes()).toEqual([hit.paper.paperCode]);
    expect(await declinedCodes('stage=new')).toEqual([hit.paper.paperCode]);
    expect(await declinedCodes('stage=reviewing')).toEqual([]);
    expect((await list('evaluatorDeclined=false')).total).toBe(3);
    expect([quiet.paper.paperCode, none.paperCode]).not.toContain(hit.paper.paperCode);

    // literally "has a declined assignment in the current round": a replacement does not hide it
    const refill = await api()
      .put(`/api/v1/admin/papers/${hit.paper.id}/assignments/slots/1`)
      .set('Authorization', admin.auth)
      .send({ evaluatorId: e3.id, expectedAssignmentId: null });
    expect(refill.status, JSON.stringify(refill.body)).toBe(200);
    expect(await declinedCodes()).toEqual([hit.paper.paperCode]);
  });

  it('ignores a decline that belongs to a finished round', async () => {
    await prisma.reviewRound.updateMany({ data: { status: 'PENDING' } });
    const hit = (await list('evaluatorDeclined=true')).items[0];
    const round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: hit.id } });

    // the round is over and the paper is open again: the next round has not been opened yet
    await prisma.reviewRound.update({ where: { id: round.id }, data: { status: 'COMPLETED' } });
    await prisma.paper.update({ where: { id: hit.id }, data: { status: 'REVISION_SUBMITTED' } });
    expect(await declinedCodes()).toEqual([]);

    // a newer round without a decline is the current one
    await prisma.reviewRound.create({
      data: {
        paperId: hit.id,
        paperVersionId: round.paperVersionId,
        roundNumber: round.roundNumber + 1,
        status: 'PENDING',
        targetDeadline: new Date(Date.now() + 86_400_000),
      },
    });
    expect(await declinedCodes()).toEqual([]);

    // while a finished round is still the one on screen (waiting for the decision), its decline counts
    await prisma.reviewRound.deleteMany({
      where: { paperId: hit.id, roundNumber: round.roundNumber + 1 },
    });
    await prisma.paper.update({ where: { id: hit.id }, data: { status: 'DECISION_PENDING' } });
    expect(await declinedCodes()).toEqual([hit.paperCode]);
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('recommendations and scores stay with the editors (DTO leak guard)', () => {
  const ADMIN_ONLY = /reviewSummary|averageScore|"agreement"|BOTH_ACCEPT|evaluatorName/;
  let paperId: string;
  let a1: string;

  beforeAll(async () => {
    await setUp();
    const flow = await reviewedPaper(
      { admin, author, e1, e2 },
      { title: 'A Reviewed Paper Whose Summary Only Editors May Read' },
    );
    paperId = flow.paper.id;
    a1 = flow.a1;
  });

  it('the admin list has them (so the guard below is looking for something real)', async () => {
    const res = await api()
      .get('/api/v1/admin/papers?stage=review-submitted')
      .set('Authorization', admin.auth);
    expect(JSON.stringify(res.body)).toMatch(/"reviewSummary":\{.*"averageScore":4/);
    // the summary carries no comments and no per-criterion scores
    expect(JSON.stringify(res.body)).not.toMatch(/CONFIDENTIAL|remark|commentsForAuthor/);
  });

  it('no author, evaluator or public response carries them', async () => {
    const calls: Array<[TestUser | null, string]> = [
      [author, '/api/v1/papers'],
      [author, `/api/v1/papers/${paperId}`],
      [author, `/api/v1/papers/${paperId}/timeline`],
      [author, `/api/v1/papers/${paperId}/reviews`],
      [author, '/api/v1/author/dashboard'],
      [author, '/api/v1/notifications'],
      [e1, '/api/v1/evaluator/assignments'],
      [e1, `/api/v1/evaluator/assignments/${a1}`],
      [e1, '/api/v1/evaluator/dashboard'],
      [e1, '/api/v1/notifications'],
      [null, '/api/v1/public/archive/papers'],
    ];
    let answered = 0;
    for (const [who, url] of calls) {
      const req = api().get(url);
      const res = await (who ? req.set('Authorization', who.auth) : req);
      if (res.status === 200) answered += 1;
      expect(res.status, url).toBeLessThan(500);
      expect(JSON.stringify(res.body), url).not.toMatch(ADMIN_ONLY);
    }
    expect(answered).toBeGreaterThanOrEqual(8); // the guard really read responses
  });
});
