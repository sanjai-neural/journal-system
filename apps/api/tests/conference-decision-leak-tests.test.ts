import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, outbox, type TestUser } from './helpers/factory.js';
import { PaperStatusService } from '../src/modules/papers/paper-status.service.js';
import {
  reviewedConferencePaper,
  type ReviewedConferencePaperResult,
} from './helpers/conference-factory.js';

/**
 * Decision secrecy — every leak surface in docs/CONFERENCE_REVIEW_DESIGN.md §4, plus the two extras
 * (amendment e). Recording a decision must change nothing visible; a SYNTHETIC release (stamping
 * `releasedAt` and moving `Paper.status` exactly as the real batch-release action will, C3c, not yet
 * built) must then — and only then — make it visible, proving the gate actually opens rather than being
 * permanently closed by construction.
 */
describe('Conference decision secrecy — leak surfaces', () => {
  let admin: TestUser;
  let author: TestUser;
  let e1: TestUser;
  let e2: TestUser;
  let fixture: ReviewedConferencePaperResult;
  let decisionId: string;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    e1 = await createUser({ role: UserRole.EVALUATOR });
    e2 = await createUser({ role: UserRole.EVALUATOR });
    fixture = await reviewedConferencePaper(admin, author, e1, e2);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('recording a decision changes nothing on the whole Paper row (amendment e.i)', async () => {
    const before = await prisma.paper.findUniqueOrThrow({ where: { id: fixture.paper.id } });

    const res = await api()
      .post(`/api/v1/admin/conference-papers/${fixture.paper.id}/decision`)
      .set('Authorization', admin.auth)
      .send({ outcome: 'ACCEPT', decisionLetter: 'A clear and well-supported contribution.' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    decisionId = res.body.data.id;

    const after = await prisma.paper.findUniqueOrThrow({ where: { id: fixture.paper.id } });
    expect(after).toEqual(before);
  });

  it('sends no notification and no e-mail at record time', async () => {
    const before = await prisma.notification.count({ where: { userId: author.id } });
    const mailBefore = outbox.to(author.email).length;

    const res = await api()
      .post(`/api/v1/admin/conference-papers/${fixture.paper.id}/decision`)
      .set('Authorization', admin.auth)
      .send({ outcome: 'ACCEPT', decisionLetter: 'x'.repeat(25), overrideReason: 'x'.repeat(30) });
    expect(res.status).toBe(201);
    decisionId = res.body.data.id;

    expect(await prisma.notification.count({ where: { userId: author.id } })).toBe(before);
    expect(outbox.to(author.email).length).toBe(mailBefore);
  });

  it('author paper detail, feedback and timeline show nothing before release', async () => {
    const detail = await api()
      .get(`/api/v1/papers/${fixture.paper.id}`)
      .set('Authorization', author.auth);
    expect(detail.status).toBe(200);
    expect(detail.body.data.status).toBe(PaperStatus.DECISION_PENDING);
    expect(JSON.stringify(detail.body)).not.toMatch(/ACCEPT|REJECT|decisionLetter/);

    const feedback = await api()
      .get(`/api/v1/papers/${fixture.paper.id}/feedback`)
      .set('Authorization', author.auth);
    expect(feedback.status).toBe(200);
    expect(feedback.body.data.rounds).toEqual([]);

    const timeline = await api()
      .get(`/api/v1/papers/${fixture.paper.id}/timeline`)
      .set('Authorization', author.auth);
    expect(timeline.status).toBe(200);
    expect(JSON.stringify(timeline.body)).not.toMatch(
      /ACCEPT|REJECT|decisionLetter|CONFERENCE_DECISION/,
    );
  });

  it("the assigned evaluator's own assignment view shows nothing about the decision", async () => {
    const res = await api()
      .get(`/api/v1/evaluator/assignments/${fixture.a1}`)
      .set('Authorization', e1.auth);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/ConferenceDecision|decisionLetter/);
  });

  it('the public conference page shows nothing about any decision', async () => {
    const res = await api().get(`/api/v1/public/conferences/${fixture.conference.slug}`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/ACCEPT|REJECT|decisionLetter|ConferenceDecision/);
  });

  it('the audit entry is admin-only, under a distinct action name never read by the author timeline', async () => {
    const entries = await prisma.auditLog.findMany({
      where: { entityType: 'ConferenceDecision', entityId: decisionId },
    });
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.action !== 'PAPER_STATUS_CHANGED')).toBe(true);
    // No non-admin route reads AuditLog at all (grep-verified in the design; re-asserted structurally here):
    // the author's own timeline query is scoped to Paper actions only, so even an unmodified timeline query
    // cannot surface this entry (already exercised above by the raw-JSON check on GET .../timeline).
  });

  it('after a synthetic release, the gate opens: feedback now shows the decision and reviews', async () => {
    // Baseline before this action: submission/screening already sent the author a couple of routine
    // notifications during setup, unrelated to decision secrecy — what matters here is that stamping
    // releasedAt and transitioning status (standing in for release, not yet built) adds none of its own.
    const notificationsBefore = await prisma.notification.count({ where: { userId: author.id } });
    const mailBefore = outbox.to(author.email).length;

    // Synthetic release: stamps releasedAt and moves Paper.status exactly as the real batch-release action
    // will (C3c, not yet built) — proving the mechanism actually opens, not merely that it is permanently
    // silent. Never done through any route; no release route exists yet.
    await prisma.conferenceDecision.update({
      where: { id: decisionId },
      data: { releasedAt: new Date() },
    });
    await prisma.$transaction((tx) =>
      PaperStatusService.transition(tx, fixture.paper.id, PaperStatus.ACCEPTED, { role: 'SYSTEM' }),
    );

    const feedback = await api()
      .get(`/api/v1/papers/${fixture.paper.id}/feedback`)
      .set('Authorization', author.auth);
    expect(feedback.status).toBe(200);
    expect(feedback.body.data.paperStatus).toBe(PaperStatus.ACCEPTED);
    expect(feedback.body.data.rounds).toHaveLength(1);
    expect(feedback.body.data.rounds[0].decision).toMatchObject({ decisionType: 'ACCEPT' });
    expect(feedback.body.data.rounds[0].reviews.map((r: { label: string }) => r.label)).toEqual([
      'Reviewer 1',
      'Reviewer 2',
    ]);

    const detail = await api()
      .get(`/api/v1/papers/${fixture.paper.id}`)
      .set('Authorization', author.auth);
    expect(detail.body.data.status).toBe(PaperStatus.ACCEPTED);

    // Neither the recording nor this synthetic status move sends a notification/e-mail — that is release's
    // job (amendment f), not built in this chunk.
    expect(await prisma.notification.count({ where: { userId: author.id } })).toBe(
      notificationsBefore,
    );
    expect(outbox.to(author.email).length).toBe(mailBefore);
  });
});

describe('Static: only the allow-listed modules reference ConferenceDecision (amendment e.ii)', () => {
  // Case-insensitive: catches both the PascalCase model/type name and the Prisma client's camelCase
  // `prisma.conferenceDecision` property, which a naive case-sensitive grep would miss entirely.
  const ALLOWED_FILES = new Set([
    'apps/api/prisma/schema.prisma',
    'apps/api/src/modules/conferences/conference-decisions.service.ts',
    'apps/api/src/modules/conferences/conference-decisions.routes.ts',
    'apps/api/src/modules/conferences/conference-decisions.validation.ts',
    // Imports/mounts the router by name; never queries the model itself.
    'apps/api/src/routes/admin.routes.ts',
    'apps/api/src/modules/papers/author-feedback.service.ts',
    // C3c: batch release reads/stamps the decision; the e-mail outbox reads it to build the mail; the
    // routes file imports the release service and e-mail-outbox functions by name.
    'apps/api/src/modules/conferences/conference-release.service.ts',
    'apps/api/src/modules/conferences/conference-release-email.service.ts',
    'apps/api/src/modules/conferences/conferences.routes.ts',
    // Its `conferenceDecision(...)` e-mail template method name matches the case-insensitive regex.
    'apps/api/src/services/email/notification-emails.ts',
    'apps/api/tests/conference-decisions.test.ts',
    'apps/api/tests/conference-guard-widening.test.ts',
    'apps/api/tests/conference-decision-leak-tests.test.ts',
    'apps/api/tests/conference-journal-numbers-unchanged.test.ts',
    'apps/api/tests/conference-release.test.ts',
    'apps/api/tests/conference-release-concurrency.test.ts',
    'apps/api/tests/helpers/conference-factory.ts',
    'apps/api/tests/conference-release-outbox.test.ts',
    'apps/api/tests/conference-release-performance.test.ts',
    'apps/api/src/jobs/release-scheduler.ts',
  ]);

  it('no other source or test file mentions ConferenceDecision', () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const searchDirs = ['apps/api/src', 'apps/api/tests', 'apps/api/prisma'];
    const offenders: string[] = [];

    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'migrations') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.(ts|prisma)$/.test(entry.name)) continue;
        const relative = path.relative(repoRoot, full).replace(/\\/g, '/');
        if (ALLOWED_FILES.has(relative)) continue;
        const text = fs.readFileSync(full, 'utf8');
        if (/conferenceDecision/i.test(text)) offenders.push(relative);
      }
    };
    for (const dir of searchDirs) walk(path.join(repoRoot, dir));

    expect(offenders).toEqual([]);
  });
});
