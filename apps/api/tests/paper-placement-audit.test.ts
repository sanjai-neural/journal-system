import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import { acceptedPaper, type FlowActors } from './helpers/flow.js';
import { ARCHIVE, createIssue, getIssue } from './helpers/archive.js';

/**
 * Design §4.3: an author's requested issue is informational only. The editor's own action — adding the
 * paper to an issue via the real admin route — is what actually places it; the request is never auto-
 * applied, and the choice is audited either way (AGENTS.md §3.6, chunk 4).
 */
describe('Editor placement: PAPER_PLACEMENT_CONFIRMED / PAPER_PLACEMENT_CHANGED (chunk 4)', () => {
  let ctx: FlowActors;

  beforeAll(async () => {
    await resetDatabase();
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({ role: UserRole.AUTHOR }),
      e1: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 500 }),
      e2: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 500 }),
    };
    await stepUpAdmin(ctx.admin);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const addToIssue = (issueId: string, paperId: string, expectedVersion: number) =>
    api()
      .post(`${ARCHIVE}/issues/${issueId}/articles`)
      .set('Authorization', ctx.admin.auth)
      .send({ paperId, expectedVersion });

  const placementAudit = (paperId: string) =>
    prisma.auditLog.findFirstOrThrow({
      where: {
        entityId: paperId,
        action: { in: ['PAPER_PLACEMENT_CONFIRMED', 'PAPER_PLACEMENT_CHANGED'] },
      },
    });

  it('confirms the requested issue: placing it there writes PAPER_PLACEMENT_CONFIRMED', async () => {
    const issueA = await createIssue(ctx.admin, 1, 1);
    const paper = await acceptedPaper(ctx, {
      requestedIssueId: issueA,
      title: 'A Confirmed Placement Study Of Distributed Systems',
    });
    // Nothing auto-places: the request alone never puts the paper in the issue.
    const beforePlacement = await getIssue(ctx.admin, issueA);
    expect(beforePlacement.articleCount ?? beforePlacement.publications?.length ?? 0).toBe(0);

    const issue = await getIssue(ctx.admin, issueA);
    const res = await addToIssue(issueA, paper.id, issue.version);
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const audit = await placementAudit(paper.id);
    expect(audit.action).toBe('PAPER_PLACEMENT_CONFIRMED');
    expect(audit.details).toMatchObject({ requestedIssueId: issueA, actualIssueId: issueA });
  });

  it('changes the placement: no preference, placed somewhere, writes PAPER_PLACEMENT_CHANGED', async () => {
    const issueB = await createIssue(ctx.admin, 2, 1);
    const paper = await acceptedPaper(ctx, {
      title: 'A Changed Placement Study With No Preference',
    });

    const issue = await getIssue(ctx.admin, issueB);
    const res = await addToIssue(issueB, paper.id, issue.version);
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const audit = await placementAudit(paper.id);
    expect(audit.action).toBe('PAPER_PLACEMENT_CHANGED');
    expect(audit.details).toMatchObject({ requestedIssueId: null, actualIssueId: issueB });
  });

  it('changes the placement: requested one issue, placed in a different one', async () => {
    const issueC = await createIssue(ctx.admin, 3, 1);
    const issueD = await createIssue(ctx.admin, 4, 1);
    const paper = await acceptedPaper(ctx, {
      requestedIssueId: issueC,
      title: 'A Study Requesting One Issue But Placed In Another',
    });

    const issue = await getIssue(ctx.admin, issueD);
    const res = await addToIssue(issueD, paper.id, issue.version);
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const audit = await placementAudit(paper.id);
    expect(audit.action).toBe('PAPER_PLACEMENT_CHANGED');
    expect(audit.details).toMatchObject({ requestedIssueId: issueC, actualIssueId: issueD });
  });

  it('the placement audit is never exposed on the author-facing paper detail or timeline', async () => {
    const issueE = await createIssue(ctx.admin, 5, 1);
    const paper = await acceptedPaper(ctx, {
      requestedIssueId: issueE,
      title: 'A Study Whose Placement Audit Stays Editor Only',
    });
    const issue = await getIssue(ctx.admin, issueE);
    await addToIssue(issueE, paper.id, issue.version);

    const detail = await api()
      .get(`/api/v1/papers/${paper.id}`)
      .set('Authorization', ctx.author.auth);
    expect(JSON.stringify(detail.body)).not.toMatch(/PLACEMENT/);

    const timeline = await api()
      .get(`/api/v1/papers/${paper.id}/timeline`)
      .set('Authorization', ctx.author.auth);
    expect(JSON.stringify(timeline.body)).not.toMatch(/PLACEMENT/);
  });
});
