import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { E2E } from '../../../playwright.config';
import {
  API,
  loginAdmin,
  newApi,
  provisionEvaluator,
  registerVerifiedAuthor,
  unwrap,
  type Actor,
} from '../helpers/api';
import { screenAssignAndAccept, submitManuscript } from '../helpers/flow';
import { completeStepUpIfPrompted, fixture, loginAs } from '../helpers/ui';

/**
 * UI redesign visual baseline (docs/ui/REDESIGN_PROGRESS.md): not a correctness check — it captures the same
 * 7 screens at 360px and 1280px so a human can diff "before" against "after" a restyle. Run explicitly with
 * UI_SCREENS_DIR=<name> (a bare directory name, e.g. before|after|after-2) to save into docs/ui/screens/<name>.
 * Without it (a normal run of the whole suite) the images go to Playwright's own, git-ignored output folder.
 */
const requestedDir = process.env.UI_SCREENS_DIR;
if (requestedDir && /[^a-zA-Z0-9_-]/.test(requestedDir)) {
  throw new Error(`UI_SCREENS_DIR must be a bare directory name, got "${requestedDir}"`);
}
const OUT =
  requestedDir && path.join(__dirname, '..', '..', '..', 'docs', 'ui', 'screens', requestedDir);
const WIDTHS = [360, 1280];

if (OUT) fs.mkdirSync(OUT, { recursive: true });

async function shoot(page: Page, slug: string): Promise<void> {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(150);
    const name = `${slug}-${width}.png`;
    await page.screenshot({
      path: OUT ? path.join(OUT, name) : test.info().outputPath(name),
      fullPage: true,
    });
  }
}

const stamp = Date.now().toString(36);
let api: APIRequestContext;
let admin: Actor;
let author: Actor;
let authorPerson: { email: string; first: string; last: string };
let evaluator: Actor;
let articleId: string;
let assignmentId: string;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  api = await newApi();
  admin = await loginAdmin(api);
  authorPerson = {
    email: `screens.author.${stamp}@ui-screens-authors.example.test`,
    first: 'Sasha',
    last: 'Screens',
  };
  author = await registerVerifiedAuthor(api, authorPerson);
  evaluator = await provisionEvaluator(api, admin, {
    email: `screens.eval.${stamp}@ui-screens-review.example.test`,
    first: 'Evie',
    last: 'Screens',
  });
  const otherEvaluator = await provisionEvaluator(api, admin, {
    email: `screens.eval2.${stamp}@ui-screens-review.example.test`,
    first: 'Rae',
    last: 'Screens',
  });

  // An evaluator assignment in progress, for the review-form screen.
  const reviewPaper = await submitManuscript(
    api,
    author,
    authorPerson,
    `A Paper For UI Screens Review ${stamp}`,
  );
  [assignmentId] = await screenAssignAndAccept(api, admin, reviewPaper.id, [
    evaluator,
    otherEvaluator,
  ]);

  // A published article, for the archive/article screens — editorial direct path, no review needed.
  const articlePaper = await submitManuscript(
    api,
    author,
    authorPerson,
    `An Editorial For UI Screens ${stamp}`,
  );
  const adminContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const adminPage = await adminContext.newPage();
  await loginAs(adminPage, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  await adminPage.goto(`/admin/papers?search=${articlePaper.paperCode}`);
  await adminPage
    .getByRole('button', { name: `More actions for ${articlePaper.paperCode}` })
    .click();
  await adminPage.getByRole('menuitem', { name: 'Publish directly (editorial)' }).click();
  const directDialog = adminPage.getByRole('dialog', { name: 'Publish directly (editorial)' });
  await directDialog
    .getByLabel(/^Reason/)
    .fill('Invited editorial for the UI redesign screenshot baseline; no review needed.');
  await directDialog.getByLabel('Article type (optional)').selectOption('EDITORIAL');
  await directDialog.getByRole('button', { name: 'Continue' }).click();
  await directDialog.getByRole('button', { name: 'Skip peer review and accept' }).click();
  await completeStepUpIfPrompted(adminPage);

  await adminPage.goto('/admin/production');
  await adminPage
    .getByRole('row', { name: new RegExp(articlePaper.paperCode) })
    .getByRole('button', { name: 'Publish' })
    .click();
  const publishDialog = adminPage.getByRole('dialog', {
    name: 'Publish to the open-access archive',
  });
  await publishDialog.getByLabel('Camera-ready PDF').setInputFiles(fixture('camera-ready.pdf'));
  await publishDialog.getByRole('button', { name: 'Publish article' }).click();
  await adminPage
    .getByRole('status')
    .filter({ hasText: /published/i })
    .first()
    .waitFor();

  const found = await unwrap<Array<{ id: string }>>(
    await api.get(`${API}/public/archive/papers?query=${encodeURIComponent(articlePaper.title)}`),
    'public search',
  );
  articleId = found[0].id;
  await adminContext.close();
});

test.afterAll(async () => {
  await api?.dispose();
});

test('home', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1').first()).toBeVisible();
  await shoot(page, 'home');
});

test('login', async ({ page }) => {
  await page.goto('/login');
  await expect(page.locator('h1').first()).toBeVisible();
  await shoot(page, 'login');
});

test('public archive', async ({ page }) => {
  await page.goto('/archive');
  await expect(page.locator('h1').first()).toBeVisible();
  await shoot(page, 'archive');
});

test('article page', async ({ page }) => {
  await page.goto(`/archive/${articleId}`);
  await expect(page.locator('h1').first()).toBeVisible();
  await shoot(page, 'article');
});

test('author dashboard', async ({ page }) => {
  await loginAs(page, authorPerson.email, author.password, /\/author$/);
  await shoot(page, 'author-dashboard');
});

test('admin papers list', async ({ page }) => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  await page.goto('/admin/papers');
  await expect(page.locator('h1').first()).toBeVisible();
  await shoot(page, 'admin-papers');
});

test('evaluator review form', async ({ page }) => {
  await loginAs(page, evaluator.email, evaluator.password, /\/evaluator$/, 'evaluator');
  await page.goto(`/evaluator/assignments/${assignmentId}`);
  await expect(page.locator('h1').first()).toBeVisible();
  await shoot(page, 'evaluator-review');
});
