import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { E2E } from '../../playwright.config';
import {
  API,
  apiLogin,
  bearer,
  createDraft,
  loginAdmin,
  newApi,
  provisionEvaluator,
  registerVerifiedAuthor,
  type Actor,
} from './helpers/api';
import {
  completeDraft,
  decideViaApi,
  deskScreen,
  screenAssignAndAccept,
  submitManuscript,
  submitReviewViaApi,
  submitRevisionViaApi,
} from './helpers/flow';
import { loginAs, settleAnimations } from './helpers/ui';

/** Phase D1 — reviewer tools, driven through the real UI against the real API. */
const stamp = Date.now().toString(36);
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
let evaluator: { email: string; password: string };

test.beforeAll(async () => {
  const api = await newApi();
  const admin = await loginAdmin(api);
  evaluator = await provisionEvaluator(api, admin, {
    email: `tools.eval.${stamp}@reviewer-tools.example.test`,
    first: 'Tove',
    last: 'Reviewer',
  });
  await api.dispose();
});

test.describe('evaluator profile and availability', () => {
  test('the evaluator switches availability, saves expertise and a reminder preference, and the page is WCAG AA', async ({
    page,
  }) => {
    await loginAs(page, evaluator.email, evaluator.password, /\/evaluator$/, 'evaluator');
    await page
      .getByRole('navigation', { name: /primary|portal|main/i })
      .getByRole('link', { name: 'Profile & availability' })
      .first()
      .click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Profile & availability' }),
    ).toBeVisible();

    const toggle = page.getByRole('switch');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByText('Not accepting new review invitations')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    await page.getByRole('switch').click();
    await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'true');

    await page.getByLabel('Specializations').fill('Photonics, Quantum Optics, photonics');
    await page.getByLabel('Remind me before a review deadline').selectOption('5');
    await page.getByLabel('ORCID iD').fill('0000-0002-1825-0097');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByText('Profile saved.')).toBeVisible();

    await page.reload();
    await expect(page.getByLabel('Specializations')).toHaveValue('Photonics, Quantum Optics');
    await expect(page.getByLabel('Remind me before a review deadline')).toHaveValue('5');

    await page.getByLabel('ORCID iD').fill('1234');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /orcid/i }).first()).toBeVisible();

    await page.waitForLoadState('networkidle');
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });
});

test.describe('review history and certificate', () => {
  const AUTHOR = {
    first: 'Greta',
    last: 'Hiddenauthor',
    email: `greta.${stamp}@hidden-authors.example.test`,
  };
  const OTHER_EVALUATOR = 'Orson';
  const TITLE = `Consensus Under Partial Synchrony ${stamp}`;
  const CONFIDENTIAL = `CONFIDENTIAL-HISTORY-${stamp}`;
  let paperCode = '';
  let reviewer: Actor;

  test.beforeAll(async () => {
    const api = await newApi();
    const admin = await loginAdmin(api);
    const author = await registerVerifiedAuthor(api, { ...AUTHOR, email: AUTHOR.email });
    reviewer = await provisionEvaluator(api, admin, {
      email: `hist.eval.${stamp}@history-lab.example.test`,
      first: 'Hana',
      last: 'Historian',
    });
    const other = await provisionEvaluator(api, admin, {
      email: `hist.other.${stamp}@orson-lab.example.test`,
      first: OTHER_EVALUATOR,
      last: 'Othername',
    });
    const paper = await submitManuscript(api, author, AUTHOR, TITLE);
    paperCode = paper.paperCode;
    const [mine] = await screenAssignAndAccept(api, admin, paper.id, [reviewer, other]);
    await submitReviewViaApi(api, reviewer, mine, {
      recommendation: 'MINOR_REVISION',
      commentsForAuthor:
        'The protocol is sound, but the evaluation needs one more baseline to be convincing to readers.',
      confidentialComments: CONFIDENTIAL,
    });
    await api.dispose();
  });

  test('the evaluator sees their submitted review, downloads a real PDF certificate, and the page is WCAG AA and leak-free', async ({
    page,
  }) => {
    await loginAs(page, reviewer.email, reviewer.password, /\/evaluator$/, 'evaluator');
    await page.getByRole('link', { name: 'Review history' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Review history' })).toBeVisible();

    const row = page.getByRole('row', { name: new RegExp(paperCode) });
    await expect(row).toBeVisible();
    await expect(row).toContainText(TITLE);
    await expect(row).toContainText('Minor revision');
    await expect(page.getByText('Reviews submitted')).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page
        .getByRole('button', { name: `Download certificate of reviewing for ${paperCode}` })
        .click(),
    ]);
    expect(download.suggestedFilename()).toBe(`review-certificate-${paperCode}.pdf`);
    const saved = await download.path();
    const bytes = fs.readFileSync(saved);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');

    const visible = await page.getByRole('main').innerText();
    for (const secret of [AUTHOR.first, AUTHOR.last, AUTHOR.email, OTHER_EVALUATOR, CONFIDENTIAL]) {
      expect(visible, `history page must not show ${secret}`).not.toContain(secret);
    }

    await page.waitForLoadState('networkidle');
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });

  test('an evaluator with no submitted reviews sees an honest empty state', async ({ page }) => {
    const api = await newApi();
    const admin = await loginAdmin(api);
    const fresh = await provisionEvaluator(api, admin, {
      email: `hist.fresh.${stamp}@fresh-lab.example.test`,
      first: 'Frida',
      last: 'Fresh',
    });
    await api.dispose();
    await loginAs(page, fresh.email, fresh.password, /\/evaluator$/, 'evaluator');
    await page.goto('/evaluator/history');
    await expect(page.getByText('No submitted reviews yet')).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  });
});

test.describe('admin-only review quality rating', () => {
  const AUTHOR = {
    first: 'Quirin',
    last: 'Hiddenwriter',
    email: `quirin.${stamp}@quiet-authors.example.test`,
  };
  const PRIVATE_NOTE = `PRIVATE-EDITOR-NOTE-${stamp}`;
  let paperId = '';
  let paperCode = '';
  let assignmentIds: [string, string];
  let evaluators: [Actor, Actor];
  let author: Actor;

  test.beforeAll(async () => {
    const api = await newApi();
    const admin = await loginAdmin(api);
    author = await registerVerifiedAuthor(api, AUTHOR);
    evaluators = [
      await provisionEvaluator(api, admin, {
        email: `q.one.${stamp}@quality-one.example.test`,
        first: 'Quinn',
        last: 'Assessor',
      }),
      await provisionEvaluator(api, admin, {
        email: `q.two.${stamp}@quality-two.example.test`,
        first: 'Rhea',
        last: 'Assessor',
      }),
    ];
    const paper = await submitManuscript(
      api,
      author,
      AUTHOR,
      `Scheduling Batch Workloads ${stamp}`,
    );
    paperId = paper.id;
    paperCode = paper.paperCode;
    assignmentIds = await screenAssignAndAccept(api, admin, paper.id, evaluators);
    for (const [index, evaluator] of evaluators.entries()) {
      await submitReviewViaApi(api, evaluator, assignmentIds[index], {
        recommendation: 'MINOR_REVISION',
        commentsForAuthor:
          'A careful piece of work; the discussion of related approaches could be broader and more balanced.',
        confidentialComments: `confidential-${index}-${stamp}`,
      });
    }
    await api.dispose();
  });

  test('an editor rates a review in the decision studio; the page is WCAG AA and the rating shows in the directory', async ({
    page,
  }) => {
    await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
    await page.goto(`/admin/papers/${paperId}`);
    await page.getByRole('tab', { name: 'Reviews & decision' }).click();

    const first = page.getByRole('group', { name: 'Rate the quality of this review' }).first();
    await expect(first).toBeVisible();
    await first.locator('label').nth(3).click(); // "4 — Good", the way a person picks it
    await expect(first.getByRole('radio', { name: '4 — Good' })).toBeChecked();
    const form = first.locator('xpath=ancestor::form');
    await form.getByLabel('Private note (optional)').fill(PRIVATE_NOTE);
    await form.getByRole('button', { name: 'Save rating' }).click();
    await expect(page.getByText('Review quality rating saved.')).toBeVisible();

    await page.reload();
    await page.getByRole('tab', { name: 'Reviews & decision' }).click();
    await expect(page.getByRole('button', { name: 'Update rating' })).toBeVisible();
    await expect(page.getByLabel('Private note (optional)').first()).toHaveValue(PRIVATE_NOTE);

    await page.waitForLoadState('networkidle');
    const studio = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(studio.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);

    await page.goto('/admin/evaluators');
    await expect(page.getByRole('columnheader', { name: 'Review quality' })).toBeVisible();
    // the directory is paginated and sorted by name, so find this run's evaluator through the page's own filter
    await page.getByLabel('Keyword').fill(`q.one.${stamp}@`);
    const row = page.getByRole('row').filter({ hasText: `q.one.${stamp}@` });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('4.0');
    await expect(row).toContainText('/ 5');
    const directory = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(directory.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });

  test('neither the evaluator nor the author can see the rating, in the pages or in the raw JSON', async ({
    page,
  }) => {
    const api = await newApi();
    const reviewer = await apiLogin(api, evaluators[0].email, evaluators[0].password, 'EVALUATOR');
    const writer = await apiLogin(api, author.email, author.password, 'AUTHOR');
    const raw: string[] = [];
    for (const [actor, paths] of [
      [
        reviewer,
        [
          '/evaluator/dashboard',
          '/evaluator/assignments',
          `/evaluator/assignments/${assignmentIds[0]}`,
          `/evaluator/assignments/${assignmentIds[0]}/peer-review`,
          '/evaluator/history',
          '/evaluator/workload',
          '/evaluator/profile',
          '/notifications',
        ],
      ],
      [
        writer,
        [
          '/papers',
          `/papers/${paperId}`,
          `/papers/${paperId}/feedback`,
          `/papers/${paperId}/timeline`,
          '/notifications',
        ],
      ],
    ] as const) {
      for (const path of paths) {
        const res = await api.get(`${API}${path}`, { headers: bearer(actor) });
        expect(res.status(), path).toBeLessThan(500);
        raw.push(await res.text());
      }
    }
    await api.dispose();
    for (const body of raw) {
      expect(body).not.toContain(PRIVATE_NOTE);
      expect(body).not.toMatch(/"(qualityRating|qualityAverage|qualityRatingCount)"/);
    }

    await loginAs(page, reviewer.email, reviewer.password, /\/evaluator$/, 'evaluator');
    await page.goto('/evaluator/history');
    await expect(page.getByRole('heading', { level: 1, name: 'Review history' })).toBeVisible();
    await page.goto(`/evaluator/assignments/${assignmentIds[0]}`);
    await page.waitForLoadState('networkidle');
    const text = await page.getByRole('main').innerText();
    expect(text).not.toContain(PRIVATE_NOTE);
    expect(text).not.toMatch(/quality rating|rated by/i);
    expect(paperCode.length).toBeGreaterThan(0);
  });
});

test.describe('keyword-based evaluator suggestions', () => {
  const AUTHOR = {
    first: 'Selma',
    last: 'Suggestwriter',
    email: `selma.${stamp}@suggest-authors.example.test`,
  };
  let paperId = '';
  // Every name and keyword carries this run's stamp, so evaluators left behind by earlier runs in the same database
  // can neither share a name with these nor match this manuscript's keywords (the suggestion list stays deterministic).
  const names = {
    strong: `Sven Strong${stamp}`,
    partial: `Pia Partial${stamp}`,
    clash: `Cleo Clash${stamp}`,
  };
  const topic = { quorum: `quorum${stamp}`, ledger: `ledger${stamp}` };

  test.beforeAll(async () => {
    const api = await newApi();
    const admin = await loginAdmin(api);
    const author = await registerVerifiedAuthor(api, AUTHOR);
    const make = async (
      key: keyof typeof names,
      email: string,
      specializations: string[],
      affiliation?: string,
    ) => {
      const [first, last] = names[key].split(' ');
      const actor = await provisionEvaluator(api, admin, { email, first, last, affiliation });
      await unwrapPatch(api, actor, specializations);
    };
    await make('strong', `sven.${stamp}@strong-lab.example.test`, [topic.quorum, topic.ledger]);
    await make('partial', `pia.${stamp}@partial-lab.example.test`, [topic.quorum]);
    // same affiliation string as the author's co-author record ("Test University"): must never be suggested
    await make(
      'clash',
      `cleo.${stamp}@clash-lab.example.test`,
      [topic.quorum, topic.ledger],
      'Test University',
    );
    const paper = await submitManuscript(
      api,
      author,
      AUTHOR,
      `Resilient Replication Protocols ${stamp}`,
      [topic.quorum, topic.ledger],
    );
    paperId = paper.id;
    await deskScreen(api, admin, paper.id);
    await api.dispose();
  });

  async function unwrapPatch(
    api: Awaited<ReturnType<typeof newApi>>,
    actor: Actor,
    specializations: string[],
  ) {
    const res = await api.patch(`${API}/evaluator/profile`, {
      headers: bearer(actor),
      data: { specializations },
    });
    expect(res.ok(), await res.text()).toBe(true);
  }

  test('the assignment dialog suggests matching evaluators, leaves out an author-affiliated one, and is WCAG AA', async ({
    page,
  }) => {
    await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
    await page.goto(`/admin/papers/${paperId}`);
    await page.getByRole('button', { name: 'Assign evaluators' }).first().click();
    const dialog = page.getByRole('dialog');
    const list = dialog.getByRole('list', { name: 'Suggested evaluators' });
    await expect(list).toBeVisible();

    const items = list.getByRole('listitem');
    await expect(items.first()).toContainText(names.strong);
    await expect(list).toContainText(names.partial);
    await expect(list).not.toContainText(names.clash);
    await expect(items.first()).toContainText('Matches:');
    await expect(dialog.getByText(/Left out:/)).toContainText(/[1-9]\d* same affiliation/);

    await list.getByRole('button', { name: `Select suggested evaluator ${names.strong}` }).click();
    await list.getByRole('button', { name: `Select suggested evaluator ${names.partial}` }).click();
    await expect(dialog.getByText('2/2 selected')).toBeVisible();
    await page.mouse.move(0, 0); // no hover state on either button
    // let the button colour transition finish so axe measures the final colours, not a mid-fade frame
    for (const name of [names.strong, names.partial]) {
      // rgb(37, 99, 235) = accent-600 (#2563eb), the shared Button's `primary` variant since the redesign
      // (docs/ui/DESIGN_SYSTEM.md stage 2) replaced its near-black with the brief's one action colour.
      await expect(
        list.getByRole('button', { name: `Selected suggested evaluator ${name}` }),
      ).toHaveCSS('background-color', 'rgb(37, 99, 235)');
    }

    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);

    await dialog.getByRole('button', { name: 'Send invitations' }).click();
    await expect(page.getByRole('status').filter({ hasText: /invit/i }).first()).toBeVisible();
  });
});

test.describe('author pre-submission checklist', () => {
  const AUTHOR = {
    first: 'Clara',
    last: 'Checklist',
    email: `clara.${stamp}@checklist-authors.example.test`,
  };
  let author: Actor;
  let draftId = '';

  test.beforeAll(async () => {
    const api = await newApi();
    author = await registerVerifiedAuthor(api, AUTHOR);
    draftId = (await createDraft(api, author, `A Draft That Is Not Ready Yet ${stamp}`)).id;
    await api.dispose();
  });

  async function openFinalStep(page: import('@playwright/test').Page) {
    await page.goto(`/author/papers/${draftId}`);
    await page.getByRole('button', { name: 'Continue Editing' }).click();
    await page.getByRole('button', { name: /Review & Submit/ }).click();
    await expect(page.getByRole('heading', { name: 'Pre-submission checklist' })).toBeVisible();
  }

  test('an incomplete draft shows what is missing in words, offers a fix, blocks submission and is WCAG AA; a complete one is ready', async ({
    page,
  }) => {
    await loginAs(page, author.email, author.password, /\/author$/, 'author');
    await openFinalStep(page);

    const required = page.getByRole('list', { name: 'Required items' });
    await expect(
      page.getByRole('status').filter({ hasText: 'required items complete' }),
    ).toContainText('Not ready to submit yet');
    const authorsItem = required.getByRole('listitem').filter({ hasText: 'Author list' });
    await expect(authorsItem).toContainText('Needs attention'); // stated in words, not only by colour
    await expect(required.getByRole('listitem').filter({ hasText: 'Title' }).first()).toContainText(
      'Complete',
    );
    await expect(page.getByRole('list', { name: 'Suggestions' })).toContainText('Keywords');
    await expect(page.getByRole('button', { name: 'Confirm & Submit Manuscript' })).toBeDisabled();

    await settleAnimations(page);
    const incomplete = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(incomplete.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual(
      [],
    );

    // "Fix" takes the author to the step that resolves it
    await page.getByRole('button', { name: 'Fix in Authors: Author list' }).click();
    await expect(page.getByRole('button', { name: 'Add Author' })).toBeVisible();

    // complete the draft through the real API, then come back to the checklist
    const api = await newApi();
    const actor = await apiLogin(api, author.email, author.password, 'AUTHOR');
    await completeDraft(api, actor, AUTHOR, draftId);
    await api.dispose();
    await openFinalStep(page);

    await expect(
      page.getByRole('status').filter({ hasText: 'required items complete' }),
    ).toContainText('9 of 9 required items complete · Ready to submit');
    await expect(required.getByText('Needs attention')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Confirm & Submit Manuscript' })).toBeEnabled();
    await settleAnimations(page);
    const ready = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(ready.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });
});

test.describe('author revision comparison', () => {
  const AUTHOR = {
    first: 'Vera',
    last: 'Versioned',
    email: `vera.${stamp}@versioned-authors.example.test`,
  };
  const SUMMARY = `We added the requested baselines and an ablation study, and rewrote the evaluation section ${stamp}.`;
  const CONFIDENTIAL = `CONFIDENTIAL-COMPARE-${stamp}`;
  const REVIEWER_COMMENT =
    'The protocol is sound, but the evaluation needs one more baseline to be convincing to readers.';
  const reviewers = [
    { first: 'Aurelio', last: 'Compareone' },
    { first: 'Bettina', last: 'Comparetwo' },
  ];
  let author: Actor;
  let paperId = '';

  test.beforeAll(async () => {
    const api = await newApi();
    const admin = await loginAdmin(api);
    author = await registerVerifiedAuthor(api, AUTHOR);
    const evaluators = [
      await provisionEvaluator(api, admin, {
        email: `cmp.one.${stamp}@compare-one.example.test`,
        ...reviewers[0],
      }),
      await provisionEvaluator(api, admin, {
        email: `cmp.two.${stamp}@compare-two.example.test`,
        ...reviewers[1],
      }),
    ] as [Actor, Actor];
    const paper = await submitManuscript(
      api,
      author,
      AUTHOR,
      `Comparing Two Versions Of One Manuscript ${stamp}`,
    );
    paperId = paper.id;
    const ids = await screenAssignAndAccept(api, admin, paper.id, evaluators);
    for (const [index, evaluator] of evaluators.entries()) {
      await submitReviewViaApi(api, evaluator, ids[index], {
        recommendation: 'MINOR_REVISION',
        commentsForAuthor: REVIEWER_COMMENT,
        confidentialComments: `${CONFIDENTIAL}-${index}`,
      });
    }
    await decideViaApi(api, admin, paper.id, 'MINOR_REVISION');
    await submitRevisionViaApi(api, author, paper.id, SUMMARY);
    await api.dispose();
  });

  test('the author compares version 1 with version 2, sees what the revision responds to, learns nothing about reviewers, and the page is WCAG AA', async ({
    page,
  }) => {
    await loginAs(page, author.email, author.password, /\/author$/, 'author');
    await page.goto(`/author/papers/${paperId}`);
    await page.getByRole('link', { name: 'Compare versions' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Compare versions' })).toBeVisible();

    const table = page.getByRole('table', { name: 'Comparison of version 1 and version 2' });
    await expect(table).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Version 1' })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Version 2' })).toBeVisible();
    await expect(table.getByRole('row', { name: /Response letter/ })).toContainText('Provided');
    await expect(page.getByText('Manuscript file changed')).toBeVisible();
    await expect(page.getByText(SUMMARY)).toBeVisible();

    const responds = page
      .getByRole('region', { name: /responds to/i })
      .or(page.locator('#responds-heading').locator('xpath=..'));
    await expect(responds).toContainText('Letter from the editors');
    await expect(responds).toContainText('Reviewer 1');
    await expect(responds).toContainText('Reviewer 2');
    await expect(responds).toContainText(REVIEWER_COMMENT);

    // the response letter downloads as a real PDF
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download the response letter for version 2' }).click(),
    ]);
    expect(
      fs
        .readFileSync(await download.path())
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');

    const visible = await page.getByRole('main').innerText();
    for (const secret of [...reviewers.flatMap((r) => [r.first, r.last]), CONFIDENTIAL]) {
      expect(visible, `must not show ${secret}`).not.toContain(secret);
    }

    await settleAnimations(page);
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });

  test('the author downloads the decision letter as a PDF from the manuscript page, which is WCAG AA and shows no reviewer identity', async ({
    page,
  }) => {
    await loginAs(page, author.email, author.password, /\/author$/, 'author');
    await page.goto(`/author/papers/${paperId}`);
    await expect(page.getByRole('heading', { name: /Editorial decisions/ })).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download the decision letter for round 1' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^decision-letter-JRN-\d{4}-\d{4}-round-1\.pdf$/);
    const bytes = fs.readFileSync(await download.path());
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(1000);

    // the status timeline tells the story in author-safe words
    const timeline = page.getByRole('list', { name: 'Submission timeline' });
    for (const label of [
      'Manuscript submitted',
      'Peer review started',
      'Revision requested',
      'Revision submitted',
    ]) {
      await expect(timeline).toContainText(label);
    }
    await expect(timeline).not.toContainText(/reviewer|evaluator|assign/i);

    const visible = await page.getByRole('main').innerText();
    for (const secret of [...reviewers.flatMap((r) => [r.first, r.last]), CONFIDENTIAL]) {
      expect(visible, `must not show ${secret}`).not.toContain(secret);
    }
    await settleAnimations(page);
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });

  test('the raw comparison JSON never contains reviewer identities or confidential comments', async () => {
    const api = await newApi();
    const actor = await apiLogin(api, author.email, author.password, 'AUTHOR');
    const res = await api.get(`${API}/papers/${paperId}/revisions/compare`, {
      headers: bearer(actor),
    });
    const body = await res.text();
    await api.dispose();
    expect(res.ok()).toBe(true);
    for (const secret of [...reviewers.flatMap((r) => [r.first, r.last]), CONFIDENTIAL]) {
      expect(body).not.toContain(secret);
    }
    expect(body).not.toMatch(/"(recommendation|confidentialComments|evaluatorId|fileChecksum)"/);
  });
});

test.describe('optional integrations stay off', () => {
  test('the public flags report both features off, the sign-in page offers no ORCID option, and the admin dashboard says so', async ({
    page,
  }) => {
    const api = await newApi();
    const res = await api.get(`${API}/public/features`);
    expect(await res.json()).toMatchObject({
      success: true,
      data: { orcidSignIn: { enabled: false }, similarityCheck: { enabled: false } },
    });
    await api.dispose();

    // signed out: the author sign-in page offers no ORCID option
    await page.goto('/author/login');
    await expect(page).toHaveURL(/\/author\/login$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('main')).not.toContainText(/orcid/i);

    // signed in as an editor: the dashboard states the same thing honestly
    await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
    const status = page.getByRole('list', { name: 'Integration status' });
    await expect(status).toBeVisible();
    await expect(
      status.getByRole('listitem').filter({ hasText: 'Sign in with ORCID' }),
    ).toContainText('Not configured');
    await expect(
      status.getByRole('listitem').filter({ hasText: 'Similarity check' }),
    ).toContainText('Not configured');
  });
});
