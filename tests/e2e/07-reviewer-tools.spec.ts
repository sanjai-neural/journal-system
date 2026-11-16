import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { E2E } from '../../playwright.config';
import {
  API,
  apiLogin,
  bearer,
  loginAdmin,
  newApi,
  provisionEvaluator,
  registerVerifiedAuthor,
  type Actor,
} from './helpers/api';
import { screenAssignAndAccept, submitManuscript, submitReviewViaApi } from './helpers/flow';
import { loginAs } from './helpers/ui';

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
    const row = page.getByRole('row', { name: /Quinn Assessor|Rhea Assessor/ }).first();
    await expect(row).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: '4.0' }).first()).toContainText('/ 5');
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
