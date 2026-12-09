import fs from 'node:fs';
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { E2E } from '../../playwright.config';
import {
  API,
  bearer,
  loginAdmin,
  newApi,
  provisionEvaluator,
  registerVerifiedAuthor,
  stepUpAdmin,
  unwrap,
  type Actor,
} from './helpers/api';
import {
  completeDraft,
  decideViaApi,
  screenAssignAndAccept,
  submitRevisionViaApi,
  deskScreen,
  submitManuscript,
} from './helpers/flow';
import { completeStepUpIfPrompted, ensureJournalSubjectCategory, loginAs } from './helpers/ui';
import { extractPdfText } from './helpers/pdf';

/**
 * Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §9.2, §10.4), end to end through the real UI:
 * a panel re-invited across a vacancy and a replacement, all the way to the 3-real-round cap and a
 * decision-letter download that proves a peer's comments never leak; a separate paper shows the admin
 * ending review mid-round, gated by a live step-up prompt; and a conference screen is checked unchanged.
 */
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const TITLE = `Adaptive Byzantine Consensus Under Continuity Review ${stamp}`;

const author = {
  email: `priya.${stamp}@continuity-authors.example.test`,
  first: 'Priya',
  last: 'Continuity',
};
const revA = {
  email: `revA.${stamp}@continuity-labA.example.test`,
  first: 'Amara',
  last: `Stays${stamp}`,
};
const revB = {
  email: `revB.${stamp}@continuity-labB.example.test`,
  first: 'Boris',
  last: `Leaves${stamp}`,
};
const spare = {
  email: `spare.${stamp}@continuity-spare.example.test`,
  first: 'Sana',
  last: `Spare${stamp}`,
};

const COMMENT = {
  r1A: `Round one reviewer A ${stamp}: the consistency proof is sound and the write-up is clear throughout.`,
  r1B: `Round one reviewer B ${stamp}: promising, but the fault-tolerance bound needs a sharper argument.`,
  r2A: `Round two reviewer A ${stamp}: the sharper bound now holds and the new proof is convincing.`,
  r2S: `Round two reviewer S ${stamp}: the revision is thorough and the experiments are now reproducible.`,
  r3A: `Round three reviewer A ${stamp}: every remaining point is addressed; I have no further concerns.`,
  r3S: `Round three reviewer S ${stamp}: fully satisfied with the final version; ready for publication.`,
};

let browserRef: Browser;
let api: APIRequestContext;
let adminActor: Actor;
let authorActor: Actor;
let evalA: Actor;
let evalB: Actor;
let evalSpare: Actor;
let admin: Page;
let authorPage: Page;
let pageA: Page;
let pageB: Page;
let pageSpare: Page;
const contexts: BrowserContext[] = [];
let paperId = '';
let paperUrl = '';
let assignmentA1 = '';
let assignmentB1 = '';
let assignmentA2 = '';
let assignmentSpare2 = '';

async function newPage(): Promise<Page> {
  const ctx = await browserRef.newContext({ acceptDownloads: true });
  contexts.push(ctx);
  return ctx.newPage();
}

const toast = (page: Page, text: string | RegExp) =>
  expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();

const adminPaperUrl = () => `/admin/papers/${paperId}`;

/** Drives a full review submission through the real evaluator UI, including the readyToPublish checkbox. */
async function submitReview(
  page: Page,
  review: { recommendation: RegExp; comment: string; confidential: string; ready: boolean },
): Promise<void> {
  const criteria = [
    'Research Originality',
    'Technical Quality',
    'Methodology',
    'Results and Analysis',
    'Writing and Presentation',
    'References and Citations',
  ];
  for (const criterion of criteria) {
    await page.getByRole('group', { name: criterion, exact: true }).locator('label').nth(3).click();
  }
  await page.getByLabel('Feedback for the author').fill(review.comment);
  await page.getByLabel('Confidential editorial comments').fill(review.confidential);
  await page.getByRole('radio', { name: review.recommendation }).check();
  const ready = page.getByRole('checkbox', { name: /ready to publish/i });
  if (review.ready) await ready.check();
  await page.getByRole('button', { name: 'Submit review' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Submit and lock' }).click();
  await toast(page, /Review submitted and locked/);
}

test.beforeAll(async ({ browser }) => {
  browserRef = browser;
  api = await newApi();
  adminActor = await loginAdmin(api);
  authorActor = await registerVerifiedAuthor(api, author);
  evalA = await provisionEvaluator(api, adminActor, { ...revA, discipline: 'Distributed Systems' });
  evalB = await provisionEvaluator(api, adminActor, { ...revB, discipline: 'Distributed Systems' });
  evalSpare = await provisionEvaluator(api, adminActor, {
    ...spare,
    discipline: 'Distributed Systems',
  });

  const paper = await submitManuscript(api, authorActor, author, TITLE);
  paperId = paper.id;
  paperUrl = `/author/papers/${paperId}`;

  [admin, authorPage, pageA, pageB] = await Promise.all([
    newPage(),
    newPage(),
    newPage(),
    newPage(),
  ]);
  await Promise.all([
    loginAs(admin, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin'),
    loginAs(authorPage, authorActor.email, authorActor.password, /\/author$/, 'author'),
    loginAs(pageA, evalA.email, evalA.password, /\/evaluator$/, 'evaluator'),
    loginAs(pageB, evalB.email, evalB.password, /\/evaluator$/, 'evaluator'),
  ]);
  await ensureJournalSubjectCategory(admin);

  const assignmentIds = await screenAssignAndAccept(api, adminActor, paperId, [evalA, evalB]);
  assignmentA1 = assignmentIds[0];
  assignmentB1 = assignmentIds[1];
});

test.afterAll(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  await api.dispose();
});

test.describe('round 1: panel bootstrap and the readyToPublish banner', () => {
  test('both evaluators review round 1 through the real UI, both marking it ready to publish', async () => {
    await pageA.goto(`/evaluator/assignments/${assignmentA1}`);
    await submitReview(pageA, {
      recommendation: /^Minor revision$/,
      comment: COMMENT.r1A,
      confidential: `CONF-R1-A-${stamp}`,
      ready: true,
    });
    await pageB.goto(`/evaluator/assignments/${assignmentB1}`);
    await submitReview(pageB, {
      recommendation: /^Minor revision$/,
      comment: COMMENT.r1B,
      confidential: `CONF-R1-B-${stamp}`,
      ready: true,
    });
  });

  test('the editor sees the "both ready to publish" banner and requests a minor revision', async () => {
    await admin.goto(adminPaperUrl());
    await admin.getByRole('tab', { name: 'Reviews & decision' }).click();
    await expect(admin.getByText(/Both evaluators marked this ready to publish/)).toBeVisible();

    await admin.getByRole('button', { name: 'Render decision' }).first().click();
    const dialog = admin.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Minor revision/ }).check();
    await dialog
      .getByLabel('Decision letter to the author')
      .fill(
        'Dear Dr. Continuity, please address a sharper fault-tolerance bound in a minor revision.',
      );
    await dialog.getByRole('button', { name: 'Send decision' }).click();
    await toast(admin, /decision recorded/i);
    await expect(admin.getByText('REVISION REQUIRED', { exact: true }).first()).toBeVisible();
  });
});

test.describe('round 2: continuity with a vacancy and a replacement', () => {
  test('the author submits version 2', async () => {
    await submitRevisionViaApi(
      api,
      authorActor,
      paperId,
      'Sharpened the fault-tolerance bound exactly as the reviewers requested in round one.',
    );
  });

  test('evaluator B becomes unavailable, through the real admin-users UI (with its own step-up)', async () => {
    await admin.goto('/admin/users');
    await admin.getByLabel('Search').fill(evalB.email);
    await admin.getByRole('button', { name: new RegExp(`^Deactivate ${revB.first}`) }).click();
    const dialog = admin.getByRole('dialog');
    await dialog
      .getByLabel(/Reason/)
      .fill('Left the editorial board and no longer reviews for us.');
    await dialog.getByRole('button', { name: 'Deactivate', exact: true }).click();
    await completeStepUpIfPrompted(admin);
    await expect(admin.getByRole('row').filter({ hasText: evalB.email })).toContainText(
      'Deactivated',
    );
  });

  test('"Continue with the same panel" re-invites Amara, leaves Boris\'s slot vacant, and the editor replaces it', async () => {
    await admin.goto(adminPaperUrl());
    await expect(admin.getByText('REVISION SUBMITTED', { exact: true }).first()).toBeVisible();
    await expect(admin.getByRole('button', { name: 'Assign evaluators' })).toHaveCount(0); // a panel exists: no free picker (mutation x)
    await admin.getByRole('button', { name: 'Continue with the same panel' }).first().click();

    const dialog = admin.getByRole('dialog', { name: 'Continue with the same panel' });
    await expect(dialog.getByText(`${revA.first} ${revA.last}`)).toBeVisible();
    await expect(dialog.getByText(`${revB.first} ${revB.last}`)).toBeVisible();
    await dialog.getByRole('button', { name: 'Re-invite the panel' }).click();
    await expect(
      dialog.getByText(
        new RegExp(`Slot 2 is vacant — ${revB.first} ${revB.last} is not currently available`),
      ),
    ).toBeVisible();

    await dialog.getByRole('button', { name: 'Replace Slot 2' }).click();
    const replace = admin.getByRole('dialog', { name: /Assign replacement for Slot 2/ });
    await expect(replace).toBeVisible();
    await replace.getByLabel('Filter evaluators').fill(spare.last);
    await replace.getByRole('radio', { name: new RegExp(`Select ${spare.first}`) }).check();
    await replace.getByRole('button', { name: 'Assign replacement' }).click();
    await toast(admin, /assigned/i);
  });

  test('Amara and the spare accept round 2; the author still sees nothing new about reviewers', async () => {
    const detail = await unwrap<{
      rounds: Array<{
        roundNumber: number;
        assignments: Array<{ id: string; slotNumber: number; status: string }>;
      }>;
    }>(
      await api.get(`${API}/admin/papers/${paperId}`, { headers: bearer(adminActor) }),
      'paper detail',
    );
    const round2 = detail.rounds.find((r) => r.roundNumber === 2)!;
    assignmentA2 = round2.assignments.find((a) => a.slotNumber === 1 && a.status === 'INVITED')!.id;
    assignmentSpare2 = round2.assignments.find(
      (a) => a.slotNumber === 2 && a.status === 'INVITED',
    )!.id;
    expect(assignmentA2).not.toBe(assignmentA1); // a fresh assignment for the new round

    pageSpare = await newPage();
    await loginAs(pageSpare, evalSpare.email, evalSpare.password, /\/evaluator$/, 'evaluator');
    await unwrap(
      await api.post(`${API}/evaluator/assignments/${assignmentA2}/respond`, {
        headers: bearer(evalA),
        data: { action: 'ACCEPT' },
      }),
      'Amara accepts round 2',
    );
    await unwrap(
      await api.post(`${API}/evaluator/assignments/${assignmentSpare2}/respond`, {
        headers: bearer(evalSpare),
        data: { action: 'ACCEPT' },
      }),
      'spare accepts round 2',
    );

    await authorPage.goto(paperUrl);
    await expect(authorPage.getByRole('heading', { name: TITLE })).toBeVisible();
    await authorPage.waitForLoadState('networkidle');
    const html = await authorPage.content();
    for (const secret of [
      revB.first,
      revB.last,
      spare.first,
      spare.last,
      'review panel',
      'ready to publish',
    ]) {
      expect(html.toLowerCase(), `author page must not contain "${secret}"`).not.toContain(
        secret.toLowerCase(),
      );
    }
  });

  test('round 2 is reviewed and the editor requests a major revision', async () => {
    await unwrap(
      await api.post(`${API}/evaluator/assignments/${assignmentA2}/review`, {
        headers: bearer(evalA),
        data: {
          recommendation: 'MAJOR_REVISION',
          scores: [
            'RESEARCH_ORIGINALITY',
            'TECHNICAL_QUALITY',
            'METHODOLOGY',
            'RESULTS_ANALYSIS',
            'WRITING_PRESENTATION',
            'REFERENCES_CITATIONS',
          ].map((criterion) => ({ criterion, score: 4, remarks: 'Reasonable.' })),
          commentsForAuthor: COMMENT.r2A,
          confidentialComments: `CONF-R2-A-${stamp}`,
          readyToPublish: true,
        },
      }),
      'Amara reviews round 2',
    );
    await unwrap(
      await api.post(`${API}/evaluator/assignments/${assignmentSpare2}/review`, {
        headers: bearer(evalSpare),
        data: {
          recommendation: 'MINOR_REVISION',
          scores: [
            'RESEARCH_ORIGINALITY',
            'TECHNICAL_QUALITY',
            'METHODOLOGY',
            'RESULTS_ANALYSIS',
            'WRITING_PRESENTATION',
            'REFERENCES_CITATIONS',
          ].map((criterion) => ({ criterion, score: 4, remarks: 'Reasonable.' })),
          commentsForAuthor: COMMENT.r2S,
          confidentialComments: `CONF-R2-S-${stamp}`,
          readyToPublish: false,
        },
      }),
      'spare reviews round 2',
    );
    await decideViaApi(
      api,
      adminActor,
      paperId,
      'MAJOR_REVISION',
      'Dear Dr. Continuity, please strengthen the experimental section as both reviewers suggest.',
    );
  });
});

test.describe('round 3: the real-round cap', () => {
  test('the author submits version 3', async () => {
    await submitRevisionViaApi(
      api,
      authorActor,
      paperId,
      'Strengthened the experimental section with the additional baselines both reviewers asked for.',
    );
  });

  test('continuing the panel a second time succeeds cleanly (no vacancy) and closes itself', async () => {
    await admin.goto(adminPaperUrl());
    await admin.getByRole('button', { name: 'Continue with the same panel' }).first().click();
    const dialog = admin.getByRole('dialog', { name: 'Continue with the same panel' });
    await dialog.getByRole('button', { name: 'Re-invite the panel' }).click();
    await toast(admin, /Re-invited the same panel/);
    await expect(dialog).toHaveCount(0);
  });

  test('both evaluators review round 3 and the decision form offers only Accept/Reject, with a cap notice', async () => {
    const detail = await unwrap<{
      rounds: Array<{
        roundNumber: number;
        assignments: Array<{ id: string; slotNumber: number; status: string }>;
      }>;
    }>(
      await api.get(`${API}/admin/papers/${paperId}`, { headers: bearer(adminActor) }),
      'paper detail',
    );
    const round3 = detail.rounds.find((r) => r.roundNumber === 3)!;
    const a3 = round3.assignments.find((a) => a.slotNumber === 1)!.id;
    const s3 = round3.assignments.find((a) => a.slotNumber === 2)!.id;
    await unwrap(
      await api.post(`${API}/evaluator/assignments/${a3}/respond`, {
        headers: bearer(evalA),
        data: { action: 'ACCEPT' },
      }),
      'Amara accepts round 3',
    );
    await unwrap(
      await api.post(`${API}/evaluator/assignments/${s3}/respond`, {
        headers: bearer(evalSpare),
        data: { action: 'ACCEPT' },
      }),
      'spare accepts round 3',
    );
    const score = () =>
      [
        'RESEARCH_ORIGINALITY',
        'TECHNICAL_QUALITY',
        'METHODOLOGY',
        'RESULTS_ANALYSIS',
        'WRITING_PRESENTATION',
        'REFERENCES_CITATIONS',
      ].map((criterion) => ({ criterion, score: 5, remarks: 'Excellent.' }));
    await unwrap(
      await api.post(`${API}/evaluator/assignments/${a3}/review`, {
        headers: bearer(evalA),
        data: {
          recommendation: 'ACCEPT',
          scores: score(),
          commentsForAuthor: COMMENT.r3A,
          confidentialComments: `CONF-R3-A-${stamp}`,
          readyToPublish: true,
        },
      }),
      'Amara reviews round 3',
    );
    await unwrap(
      await api.post(`${API}/evaluator/assignments/${s3}/review`, {
        headers: bearer(evalSpare),
        data: {
          recommendation: 'ACCEPT',
          scores: score(),
          commentsForAuthor: COMMENT.r3S,
          confidentialComments: `CONF-R3-S-${stamp}`,
          readyToPublish: true,
        },
      }),
      'spare reviews round 3',
    );

    await admin.goto(adminPaperUrl());
    await admin.getByRole('button', { name: 'Render decision' }).first().click();
    const dialog = admin.getByRole('dialog');
    await expect(dialog.getByText(/Review round cap reached/)).toBeVisible();
    await expect(dialog.getByText(/already had 3 real review rounds/)).toBeVisible();
    const fieldset = dialog.getByRole('group', { name: 'Decision' });
    await expect(fieldset.getByRole('radio')).toHaveCount(2); // mutation (w): MINOR/MAJOR never offered at the cap
    await fieldset.getByRole('radio', { name: /^Accept/ }).check();
    await dialog
      .getByLabel('Decision letter to the author')
      .fill('Dear Dr. Continuity, the manuscript is accepted for publication. Congratulations.');
    await dialog.getByRole('button', { name: 'Send decision' }).click();
    await toast(admin, /decision recorded/i);
    await expect(admin.getByText('ACCEPTED', { exact: true }).first()).toBeVisible();
  });

  test("Amara downloads the round-1 decision letter: her own comment is there, Boris's never is", async () => {
    await pageA.goto('/evaluator/history');
    await expect(pageA.getByRole('heading', { level: 1, name: 'Review history' })).toBeVisible();
    const link = pageA
      .getByRole('button', { name: /Download decision letter for round 1/ })
      .first();
    await expect(link).toBeVisible();

    const [download] = await Promise.all([pageA.waitForEvent('download'), link.click()]);
    expect(download.suggestedFilename()).toMatch(/^decision-letter-JRN-\d{4}-\d{4}-round-1\.pdf$/);
    const buffer = fs.readFileSync(await download.path());
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    const text = await extractPdfText(buffer);
    expect(text, 'own comment must be present').toContain(COMMENT.r1A);
    expect(text, "the peer's comment must never be present").not.toContain(COMMENT.r1B);
  });

  test('the author sees the final acceptance and still nothing about reviewers, panels or readiness', async () => {
    await authorPage.goto(paperUrl);
    await expect(authorPage.getByText('ACCEPTED', { exact: true }).first()).toBeVisible();
    await authorPage.waitForLoadState('networkidle');
    const html = (await authorPage.content()).toLowerCase();
    for (const secret of [
      revA.first,
      revA.last,
      revB.first,
      revB.last,
      spare.first,
      spare.last,
      'ready to publish',
      'continue with the same panel',
      'review panel',
    ]) {
      expect(html, `author page must not contain "${secret}"`).not.toContain(secret.toLowerCase());
    }
  });
});

test.describe('a conference screen is unchanged by evaluator continuity', () => {
  let conferenceId = '';
  let conferencePaperId = '';

  test('an admin screens a conference paper and the paper detail page offers no continuity actions', async () => {
    const slug = `e2e-continuity-conf-${stamp}`;
    const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString();
    const conference = await unwrap<{ id: string; expectedVersion: number }>(
      await api.post(`${API}/admin/conferences`, {
        headers: bearer(adminActor),
        data: {
          slug,
          name: `Continuity-Unaffected Conference ${stamp}`,
          acronym: 'CUC',
          editionYear: new Date().getFullYear() + 1,
          description: 'A conference used only to prove continuity screens do not affect it.',
          attendanceMode: 'VIRTUAL',
          contactEmail: `chair.${stamp}@continuity-conf.example.test`,
          timezone: 'UTC',
          submissionDeadline: future(30),
        },
      }),
      'create conference',
    );
    conferenceId = conference.id;
    const track = await unwrap<{ id: string }>(
      await api.post(`${API}/admin/conferences/${conferenceId}/tracks`, {
        headers: bearer(adminActor),
        data: { name: 'Systems', isActive: true },
      }),
      'create track',
    );
    await stepUpAdmin(api, adminActor);
    await unwrap(
      await api.post(`${API}/admin/conferences/${conferenceId}/publish`, {
        headers: bearer(adminActor),
        data: { expectedVersion: 1 },
      }),
      'publish conference',
    );

    const confAuthor = await registerVerifiedAuthor(api, {
      email: `cauthor.${stamp}@continuity-conf-authors.example.test`,
      first: 'Cora',
      last: 'Conference',
    });
    const draft = await unwrap<{ id: string }>(
      await api.post(`${API}/papers`, {
        headers: bearer(confAuthor),
        data: {
          title: `A Conference Paper Unaffected By Continuity ${stamp}`,
          abstract:
            'A short abstract establishing that conference screening is untouched by evaluator continuity.',
          keywords: ['systems'],
          submissionTarget: 'CONFERENCE',
          conferenceSlug: slug,
          trackId: track.id,
        },
      }),
      'create conference draft',
    );
    conferencePaperId = draft.id;
    await completeDraft(
      api,
      confAuthor,
      { first: 'Cora', last: 'Conference', email: confAuthor.email },
      conferencePaperId,
    );
    await unwrap(
      await api.post(`${API}/papers/${conferencePaperId}/submit`, { headers: bearer(confAuthor) }),
      'submit conference paper',
    );
    await deskScreen(api, adminActor, conferencePaperId);

    await admin.goto(`/admin/papers/${conferencePaperId}`);
    await expect(
      admin.getByText('AWAITING REVIEWER ASSIGNMENT', { exact: true }).first(),
    ).toBeVisible();
    await expect(admin.getByRole('button', { name: 'Assign evaluators' }).first()).toBeVisible();
    await expect(admin.getByRole('button', { name: 'Continue with the same panel' })).toHaveCount(
      0,
    );
    await expect(admin.getByRole('button', { name: 'End review' })).toHaveCount(0);
  });
});

test.describe('ending review mid-round, gated by a live step-up prompt', () => {
  const stamp2 = `${stamp}e`;
  const endTitle = `A Paper The Editor Ends Mid Review ${stamp2}`;
  const endAuthor = {
    email: `nadia.${stamp2}@end-review-authors.example.test`,
    first: 'Nadia',
    last: 'Ender',
  };
  const endRev1 = {
    email: `er1.${stamp2}@end-review-labs.example.test`,
    first: `Zeno${stamp2}`,
    last: `Vey${stamp2}`,
  };
  const endRev2 = {
    email: `er2.${stamp2}@end-review-labs.example.test`,
    first: `Yara${stamp2}`,
    last: `Quill${stamp2}`,
  };
  let endPaperId = '';
  let endPaperUrl = '';
  let admin2: Page;
  let endAuthorPage: Page;

  test.beforeAll(async () => {
    const endAuthorActor = await registerVerifiedAuthor(api, endAuthor);
    const r1 = await provisionEvaluator(api, adminActor, {
      ...endRev1,
      discipline: 'Distributed Systems',
    });
    const r2 = await provisionEvaluator(api, adminActor, {
      ...endRev2,
      discipline: 'Distributed Systems',
    });
    const paper = await submitManuscript(api, endAuthorActor, endAuthor, endTitle);
    endPaperId = paper.id;
    endPaperUrl = `/author/papers/${endPaperId}`;
    await screenAssignAndAccept(api, adminActor, endPaperId, [r1, r2]);

    admin2 = await newPage(); // a fresh context: never stepped up yet, so the prompt is genuinely exercised
    endAuthorPage = await newPage();
    await Promise.all([
      loginAs(admin2, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin'),
      loginAs(endAuthorPage, endAuthorActor.email, endAuthorActor.password, /\/author$/, 'author'),
    ]);
  });

  test('the editor ends review mid-round: a live step-up prompt, then the open-reviews confirm gate', async () => {
    await admin2.goto(`/admin/papers/${endPaperId}`);
    await expect(admin2.getByText('UNDER REVIEW', { exact: true }).first()).toBeVisible();
    await admin2.getByRole('button', { name: 'End review' }).click();
    const dialog = admin2.getByRole('dialog', { name: 'End review' });
    await dialog
      .getByLabel(/Reason/)
      .fill('The authors withdrew their claims in a separate venue; reviewing is moot here.');
    await dialog.getByRole('button', { name: 'End review' }).click();

    await completeStepUpIfPrompted(admin2); // the route requires a recent step-up: this is the first sensitive action this session

    await expect(dialog.getByText(/Peer review of this paper is under way/)).toBeVisible();
    const confirmSubmit = dialog.getByRole('button', { name: 'End review' });
    await expect(confirmSubmit).toBeDisabled(); // mutation (y): must stay disabled until confirmed
    await dialog.getByRole('checkbox').check();
    await expect(confirmSubmit).not.toBeDisabled();
    await confirmSubmit.click();

    await toast(admin2, /Review ended and the paper rejected/);
    await expect(admin2.getByText('REJECTED', { exact: true }).first()).toBeVisible();
  });

  test('the author sees an ordinary rejection and nothing else', async () => {
    await endAuthorPage.goto(endPaperUrl);
    await expect(endAuthorPage.getByText('REJECTED', { exact: true }).first()).toBeVisible();
    const html = (await endAuthorPage.content()).toLowerCase();
    for (const secret of [
      endRev1.first,
      endRev1.last,
      endRev2.first,
      endRev2.last,
      'end review',
      'admin_terminated',
      'review panel',
    ]) {
      expect(html, `author page must not contain "${secret}"`).not.toContain(secret.toLowerCase());
    }
  });
});
