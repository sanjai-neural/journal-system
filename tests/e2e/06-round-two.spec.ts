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
  unwrap,
  type Actor,
} from './helpers/api';
import { waitForEmail } from './helpers/outbox';
import { ensureJournalSubjectCategory, fixture, loginAs } from './helpers/ui';

/**
 * Round 2, as people use it: the author submits; the editor screens and assigns two evaluators; both review;
 * the editor requests a revision; the author uploads v2 with a response letter; the editor starts a SECOND review
 * round; the same evaluators review v2; the editor accepts.
 *
 * Throughout, the author must never see reviewer identities, recommendations or confidential comments — checked on
 * the rendered page AND on the raw JSON the author's own API calls return.
 */
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const TITLE = `Byzantine Agreement With Two Review Rounds ${stamp}`;
const ABSTRACT =
  'We give a Byzantine agreement protocol with optimal resilience and prove its safety and liveness, then evaluate it against three baselines.';

const author = {
  email: `rosa.${stamp}@round-two-authors.example.test`,
  first: 'Rosa',
  last: 'Roundtwo',
};
const rev1 = { email: `ines.${stamp}@alvarez-lab.example.test`, first: 'Ines', last: 'Alvarez' };
const rev2 = {
  email: `omar.${stamp}@haddad-institute.example.test`,
  first: 'Omar',
  last: 'Haddad',
};

const NOTE = {
  r1e1: `CONFIDENTIAL-R1-INES-${stamp}`,
  r1e2: `CONFIDENTIAL-R1-OMAR-${stamp}`,
  r2e1: `CONFIDENTIAL-R2-INES-${stamp}`,
  r2e2: `CONFIDENTIAL-R2-OMAR-${stamp}`,
};
const COMMENT = {
  r1e1: 'Round one, reviewer one: the proofs are rigorous and the evaluation section is thorough and well organised throughout.',
  r1e2: 'Round one, reviewer two: promising idea, but it needs additional baselines and an ablation study to be convincing.',
  r2e1: 'Round two, reviewer one: the new baselines resolve my earlier concern and the ablation study is convincing and complete.',
  r2e2: 'Round two, reviewer two: the revision addresses every point I raised; the experimental setup is now described clearly.',
};

/** Everything an author must never be able to learn about reviewers or the editors' private channel. */
const FORBIDDEN_FOR_AUTHOR = [
  ...Object.values(NOTE),
  rev1.first,
  rev1.last,
  rev2.first,
  rev2.last,
  rev1.email,
  rev2.email,
  'alvarez-lab',
  'haddad-institute',
  'Recommends',
];

let browserRef: Browser;
let api: APIRequestContext;
let adminActor: Actor;
let authorActor: Actor;
let admin: Page;
let authorPage: Page;
let r1: Page;
let r2: Page;
let paperUrl = '';
let paperId = '';
const assignmentUrl: Record<'round1' | 'round2', { r1?: string; r2?: string }> = {
  round1: {},
  round2: {},
};
const contexts: BrowserContext[] = [];

async function newActor(): Promise<Page> {
  const context = await browserRef.newContext({ acceptDownloads: true });
  contexts.push(context);
  return context.newPage();
}

const toast = (page: Page, text: string | RegExp) =>
  expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();

const adminPaperUrl = () => paperUrl.replace('/author/papers/', '/admin/papers/');

async function submitReview(
  page: Page,
  review: { recommendation: RegExp; confidential: string; comment: string; score: number },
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
    await page
      .getByRole('group', { name: criterion, exact: true })
      .locator('label')
      .nth(review.score - 1)
      .click();
  }
  await page.getByLabel('Feedback for the author').fill(review.comment);
  await page.getByLabel('Confidential editorial comments').fill(review.confidential);
  await page.getByRole('radio', { name: review.recommendation }).check();
  await page.getByRole('button', { name: 'Submit review' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Submit and lock' }).click();
  await toast(page, /Review submitted and locked/);
}

/** The author's page, and every author-facing API response, must contain none of the forbidden strings. */
async function expectAuthorLearnsNothingAboutReviewers(
  label: string,
  mustNotShow: string[] = [],
): Promise<void> {
  await authorPage.goto(paperUrl);
  await expect(authorPage.getByRole('heading', { name: TITLE })).toBeVisible();
  await authorPage.waitForLoadState('networkidle');
  const html = await authorPage.content();
  for (const secret of [...FORBIDDEN_FOR_AUTHOR, ...mustNotShow]) {
    expect(html, `[${label}] the author's page must not contain "${secret}"`).not.toContain(secret);
  }

  const calls = [
    `/papers/${paperId}/feedback`,
    `/papers/${paperId}/timeline`,
    `/papers/${paperId}`,
    `/papers/${paperId}/versions`,
  ];
  for (const path of calls) {
    const res = await api.get(`${API}${path}`, { headers: bearer(authorActor) });
    expect(res.status(), `${path} must be readable by the owner`).toBe(200);
    const json = await res.text();
    for (const secret of [...FORBIDDEN_FOR_AUTHOR, ...mustNotShow]) {
      expect(json, `[${label}] ${path} must not contain "${secret}"`).not.toContain(secret);
    }
    expect(json, `[${label}] ${path} must not expose reviewer fields`).not.toMatch(
      /"(evaluatorId|evaluator|reviewerId|confidentialComments|confidentialRemarks|recommendation)"/,
    );
  }
}

test.beforeAll(async ({ browser }) => {
  browserRef = browser;
  api = await newApi();
  adminActor = await loginAdmin(api);
  authorActor = await registerVerifiedAuthor(api, author);
  const evaluator1 = await provisionEvaluator(api, adminActor, {
    ...rev1,
    discipline: 'Distributed Systems',
  });
  const evaluator2 = await provisionEvaluator(api, adminActor, {
    ...rev2,
    discipline: 'Distributed Systems',
  });
  [admin, authorPage, r1, r2] = await Promise.all([newActor(), newActor(), newActor(), newActor()]);
  await Promise.all([
    loginAs(admin, E2E.adminEmail, E2E.adminPassword, /\/admin$/),
    loginAs(authorPage, authorActor.email, authorActor.password, /\/author$/),
    loginAs(r1, evaluator1.email, evaluator1.password, /\/evaluator$/),
    loginAs(r2, evaluator2.email, evaluator2.password, /\/evaluator$/),
  ]);
  await ensureJournalSubjectCategory(admin);
});

test.afterAll(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  await api.dispose();
});

test.describe('round 1', () => {
  test('the author submits a manuscript through the wizard', async () => {
    await authorPage.goto('/author/submit/journal');

    const journalSelect = authorPage.getByLabel('Journal *');
    await expect.poll(() => journalSelect.locator('option').count()).toBeGreaterThan(1); // the default journal has loaded (any name)
    await journalSelect.selectOption({ index: 1 });
    const categorySelect = authorPage.getByLabel('Subject Area *');
    await expect(categorySelect).toContainText('Computer Science');
    await categorySelect.selectOption({ label: 'Computer Science' });
    await authorPage.getByRole('button', { name: 'Continue' }).click();

    await authorPage.getByPlaceholder(/Advances in Quantum Error Correction/).fill(TITLE);
    await authorPage.getByPlaceholder(/Provide a comprehensive summary/).fill(ABSTRACT);
    await authorPage
      .getByPlaceholder('Type a keyword and press Add...')
      .fill('byzantine agreement');
    await authorPage.getByRole('button', { name: /^add$/i }).click();
    await authorPage.getByRole('button', { name: 'Create Draft & Continue' }).click();

    await authorPage.getByRole('button', { name: 'Add Author' }).click();
    const modal = authorPage.locator('form').filter({ hasText: 'Email Address' });
    const text = modal.locator('input[type="text"]');
    await text.nth(0).fill(author.first);
    await text.nth(1).fill(author.last);
    await modal.locator('input[type="email"]').fill(author.email);
    await text.nth(2).fill('Round Two University');
    await text.nth(3).fill('Germany');
    await modal.locator('button[type="submit"]').click();
    await expect(authorPage.getByText(`${author.first} ${author.last}`).first()).toBeVisible();

    await authorPage.locator('#manuscript-file-picker').setInputFiles(fixture('manuscript.pdf'));
    await authorPage
      .locator('#blinded-manuscript-file-picker')
      .setInputFiles(fixture('manuscript-blinded.pdf'));
    await authorPage.getByRole('checkbox', { name: /confirm.*blinded/i }).check();
    await authorPage.getByRole('button', { name: 'Upload & Save Version' }).click();
    await authorPage.getByRole('button', { name: 'Continue to Final Review' }).click();
    await authorPage.getByRole('button', { name: 'Confirm & Submit Manuscript' }).click();
    await expect(
      authorPage.getByRole('heading', { name: 'Manuscript Successfully Submitted!' }),
    ).toBeVisible();
    await authorPage.getByRole('button', { name: 'View Submission' }).click();
    await expect(authorPage).toHaveURL(/\/author\/papers\/[0-9a-f-]{36}$/);
    paperUrl = new URL(authorPage.url()).pathname;
    paperId = paperUrl.split('/').pop() as string;
  });

  test('the editor screens it and assigns two evaluators', async () => {
    await admin.goto(adminPaperUrl());
    await admin.getByRole('button', { name: 'Desk screening' }).click();
    await admin.getByRole('dialog').getByRole('button', { name: 'Send to review' }).click();
    await toast(admin, /sent to reviewer assignment/i);

    await admin.getByRole('button', { name: 'Assign reviewers' }).first().click();
    const dialog = admin.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: `Select ${rev1.first} ${rev1.last}` }).check();
    await dialog.getByRole('checkbox', { name: `Select ${rev2.first} ${rev2.last}` }).check();
    await dialog.getByRole('button', { name: 'Send invitations' }).click();
    await toast(admin, /invitations dispatched/i);
  });

  test('both evaluators accept and the round starts; they see no author information', async () => {
    for (const [page, key] of [
      [r1, 'r1'],
      [r2, 'r2'],
    ] as const) {
      await page.goto('/evaluator/assignments');
      await page.getByRole('tab', { name: /Invitations/ }).click();
      await page.getByRole('link', { name: TITLE }).click();
      assignmentUrl.round1[key] = new URL(page.url()).pathname;
      await page.getByRole('button', { name: 'Accept invitation' }).click();
      await expect(page.getByText('Accepted', { exact: true }).first()).toBeVisible();
      await expect(
        page.getByText(new RegExp(`${author.last}|Round Two University|round-two-authors`)),
      ).toHaveCount(0);
    }
    await admin.goto(adminPaperUrl());
    await expect(admin.getByText('UNDER REVIEW', { exact: true }).first()).toBeVisible();
  });

  test('both evaluators review round 1', async () => {
    await r1.goto(assignmentUrl.round1.r1 as string);
    await submitReview(r1, {
      recommendation: /^Accept$/,
      confidential: NOTE.r1e1,
      comment: COMMENT.r1e1,
      score: 5,
    });
    await r2.goto(assignmentUrl.round1.r2 as string);
    await submitReview(r2, {
      recommendation: /^Major revision$/,
      confidential: NOTE.r1e2,
      comment: COMMENT.r1e2,
      score: 3,
    });
  });

  test('the editor sees both reviews with confidential notes and requests a minor revision', async () => {
    await admin.goto(adminPaperUrl());
    await expect(admin.getByText('DECISION PENDING', { exact: true }).first()).toBeVisible();
    await admin.getByRole('tab', { name: 'Reviews & decision' }).click();
    await expect(admin.getByText(NOTE.r1e1)).toBeVisible();
    await expect(admin.getByText(NOTE.r1e2)).toBeVisible();

    await admin.getByRole('button', { name: 'Render decision' }).first().click();
    const dialog = admin.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Minor revision/ }).check();
    await dialog
      .getByLabel('Decision letter to the author')
      .fill(
        'Dear Dr. Roundtwo, thank you for your submission. We invite a minor revision that addresses the reviewers’ points on the evaluation.',
      );
    await dialog.getByRole('button', { name: 'Send decision' }).click();
    await toast(admin, /decision recorded/i);
    await expect(admin.getByText('REVISION REQUIRED', { exact: true }).first()).toBeVisible();
  });

  test('the author reads round-1 feedback: anonymous, with no recommendations and no confidential notes', async () => {
    await authorPage.goto(paperUrl);
    await expect(authorPage.getByText('Round 1 · manuscript v1')).toBeVisible();
    await expect(authorPage.getByText('Reviewer 1', { exact: true })).toBeVisible();
    await expect(authorPage.getByText('Reviewer 2', { exact: true })).toBeVisible();
    await expect(authorPage.getByText(COMMENT.r1e1)).toBeVisible();
    await expect(authorPage.getByText(COMMENT.r1e2)).toBeVisible();
    await expectAuthorLearnsNothingAboutReviewers('after the round-1 decision');
  });
});

test.describe('revision and round 2', () => {
  test('the author uploads version 2 with a response letter', async () => {
    await authorPage.getByRole('link', { name: 'Submit revision' }).click();
    await expect(authorPage).toHaveURL(/\/revision$/);
    const files = authorPage.locator('input[type="file"]');
    await files.nth(0).setInputFiles(fixture('revised.pdf'));
    await files.nth(1).setInputFiles(fixture('revised-blinded.pdf'));
    await files.nth(2).setInputFiles(fixture('response-letter.pdf'));
    await authorPage
      .getByLabel('What did you change?')
      .fill(
        'We added three baselines and an ablation study and rewrote the evaluation section as the reviewers requested.',
      );
    await authorPage.getByRole('checkbox', { name: /confirm.*blinded/i }).check();
    await authorPage.getByRole('button', { name: 'Submit revision' }).click();
    await expect(authorPage).toHaveURL(new RegExp(`${paperUrl}$`));
    await expect(authorPage.getByText('REVISION SUBMITTED', { exact: true }).first()).toBeVisible();
    await expect(authorPage.getByText('Version 2', { exact: true }).first()).toBeVisible();
    await expect(authorPage.getByText('Version 1', { exact: true }).first()).toBeVisible();
    await waitForEmail(author.email, 'revision received');
  });

  test('the editor starts a second review round with the same two evaluators', async () => {
    await admin.goto(adminPaperUrl());
    await expect(admin.getByText('REVISION SUBMITTED', { exact: true }).first()).toBeVisible();
    // the editor can choose NOT to re-review; here they choose to send it back to the reviewers
    await admin.getByRole('tab', { name: 'Reviews & decision' }).click();
    await expect(admin.getByRole('button', { name: 'Decide without re-review' })).toBeVisible();

    // Round 1 already bootstrapped a review panel for this paper (design §3.2), so the free-choice
    // "Assign evaluators" button is gone; the editor re-invites the same panel instead.
    await admin.getByRole('button', { name: 'Continue with the same panel' }).click();
    const dialog = admin.getByRole('dialog', { name: 'Continue with the same panel' });
    await expect(dialog.getByText(`${rev1.first} ${rev1.last}`)).toBeVisible();
    await expect(dialog.getByText(`${rev2.first} ${rev2.last}`)).toBeVisible();
    await dialog.getByRole('button', { name: 'Re-invite the panel' }).click();
    await toast(admin, /Re-invited the same panel/);
  });

  test('round 2 evaluates version 2 (checked against the API), and the author still sees nothing new about reviewers', async () => {
    const detail = await unwrap<{ rounds: Array<{ roundNumber: number; versionNumber: number }> }>(
      await api.get(`${API}/admin/papers/${paperId}`, { headers: bearer(adminActor) }),
      'admin paper detail',
    );
    const byRound = Object.fromEntries(detail.rounds.map((r) => [r.roundNumber, r.versionNumber]));
    expect(byRound).toEqual({ 1: 1, 2: 2 }); // Rule 13: every round evaluates exactly one version
    await expectAuthorLearnsNothingAboutReviewers('invitations out for round 2');
  });

  test('both evaluators accept the round-2 invitation and download the blinded version 2', async () => {
    for (const [page, key] of [
      [r1, 'r1'],
      [r2, 'r2'],
    ] as const) {
      await page.goto('/evaluator/assignments');
      await page.getByRole('tab', { name: /Invitations/ }).click();
      await page.getByRole('link', { name: TITLE }).click();
      assignmentUrl.round2[key] = new URL(page.url()).pathname;
      expect(assignmentUrl.round2[key]).not.toBe(assignmentUrl.round1[key]); // a new assignment for the new round
      await page.getByRole('button', { name: 'Accept invitation' }).click();
      await expect(page.getByText('Accepted', { exact: true }).first()).toBeVisible();
      await expect(
        page.getByText(new RegExp(`${author.last}|Round Two University|round-two-authors`)),
      ).toHaveCount(0);

      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: /download anonymised manuscript/i }).click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/-v2-blinded\.pdf$/);
    }
    await admin.goto(adminPaperUrl());
    await expect(admin.getByText('UNDER REVIEW', { exact: true }).first()).toBeVisible();
  });

  test('both evaluators review round 2', async () => {
    await r1.goto(assignmentUrl.round2.r1 as string);
    await submitReview(r1, {
      recommendation: /^Accept$/,
      confidential: NOTE.r2e1,
      comment: COMMENT.r2e1,
      score: 5,
    });
    await r2.goto(assignmentUrl.round2.r2 as string);
    await submitReview(r2, {
      recommendation: /^Accept$/,
      confidential: NOTE.r2e2,
      comment: COMMENT.r2e2,
      score: 4,
    });
  });

  test('before any decision the author sees none of round 2 — no comments, no identities, no confidential notes', async () => {
    await authorPage.goto(paperUrl);
    await expect(authorPage.getByRole('heading', { name: TITLE })).toBeVisible(); // or "none" means nothing
    await authorPage.waitForLoadState('networkidle');
    await expect(authorPage.getByText('Round 2 · manuscript v2')).toHaveCount(0);
    await expectAuthorLearnsNothingAboutReviewers('round 2 reviewed, undecided', [
      COMMENT.r2e1,
      COMMENT.r2e2,
    ]);
  });

  test('the editor reads the round-2 reviews, including the confidential notes, and accepts', async () => {
    await admin.goto(adminPaperUrl());
    await expect(admin.getByText('DECISION PENDING', { exact: true }).first()).toBeVisible();
    await admin.getByRole('tab', { name: 'Reviews & decision' }).click();
    await expect(admin.getByText(NOTE.r2e1)).toBeVisible();
    await expect(admin.getByText(NOTE.r2e2)).toBeVisible();

    await admin.getByRole('button', { name: 'Render decision' }).first().click();
    const dialog = admin.getByRole('dialog');
    await dialog.getByRole('radio', { name: /^Accept/ }).check();
    await dialog
      .getByLabel('Decision letter to the author')
      .fill(
        'Dear Dr. Roundtwo, the revised manuscript fully addresses the reviewers’ comments and is accepted for publication. Congratulations.',
      );
    await dialog.getByRole('button', { name: 'Send decision' }).click();
    await toast(admin, /decision recorded/i);
    await expect(admin.getByText('ACCEPTED', { exact: true }).first()).toBeVisible();
  });

  test('after acceptance the author sees both rounds, anonymously, and still no identities or confidential notes', async () => {
    await authorPage.goto(paperUrl);
    await expect(authorPage.getByText('ACCEPTED', { exact: true }).first()).toBeVisible();
    await expect(authorPage.getByText('Round 1 · manuscript v1')).toBeVisible();
    await expect(authorPage.getByText('Round 2 · manuscript v2')).toBeVisible();
    await expect(authorPage.getByText(COMMENT.r2e1)).toBeVisible();
    await expect(authorPage.getByText(COMMENT.r2e2)).toBeVisible();
    await expectAuthorLearnsNothingAboutReviewers('after the final decision');
  });

  test('the evaluators can see each other’s round-2 review only anonymously, and never the confidential note', async () => {
    await r1.goto(assignmentUrl.round2.r1 as string);
    await expect(r1.getByText('Reviewer B’s review')).toBeVisible();
    await expect(r1.getByText(NOTE.r2e2)).toHaveCount(0);
    await expect(r1.getByText(new RegExp(`${rev2.first}|${rev2.last}|haddad`))).toHaveCount(0);
    await r2.goto(assignmentUrl.round2.r2 as string);
    await expect(r2.getByText('Reviewer A’s review')).toBeVisible();
    await expect(r2.getByText(NOTE.r2e1)).toHaveCount(0);
    await expect(r2.getByText(new RegExp(`${rev1.first}|${rev1.last}|alvarez`))).toHaveCount(0);
  });
});
