import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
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
import {
  screenAssignAndAccept,
  submitManuscript,
  submitReviewViaApi,
  type SubmittedPaper,
} from './helpers/flow';
import {
  completeStepUpIfPrompted,
  fixture,
  loginAs,
  PASSWORD,
  settleAnimations,
} from './helpers/ui';

/**
 * Editorial direct publication in the browser: a submitted paper with no evaluators is accepted without review,
 * published and publicly labelled; a paper under review is published after confirmation and its evaluators lose the
 * manuscript. With axe on the dialog, row menu, badge, filter and public label.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const NOTICE = 'Editorially accepted — not externally peer reviewed';
const REASON = 'Invited editorial for this issue; the board decided no external review is needed.';
const stamp = Date.now().toString(36);
const author = {
  email: `dana.${stamp}@direct-e2e-authors.example.test`,
  first: 'Dana',
  last: 'Directauthor',
};
const PUBLIC_ORIGIN = `http://localhost:${E2E.webPort}`;

let api: APIRequestContext;
let admin: Actor;
let writer: Actor;
let evaluators: Actor[];
let editorial: SubmittedPaper;
let reviewed: SubmittedPaper;
let assignments: [string, string];
let page: Page;
let visitor: Page;
let publicationId: string;

const axe = async (target: Page): Promise<string[]> => {
  await settleAnimations(target);
  const { violations } = await new AxeBuilder({ page: target }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};
const row = (paper: SubmittedPaper) => page.getByRole('row').filter({ hasText: paper.paperCode });
const dialog = () => page.getByRole('dialog', { name: 'Publish directly (editorial)' });
const manuscriptStatus = async (who: Actor, assignmentId: string) =>
  (
    await api.get(`${API}/evaluator/assignments/${assignmentId}/manuscript`, {
      headers: bearer(who),
    })
  ).status();

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  api = await newApi();
  admin = await loginAdmin(api);
  writer = await registerVerifiedAuthor(api, author);
  evaluators = [];
  for (const [key, last] of [
    ['one', `Directone${stamp}`],
    ['two', `Directtwo${stamp}`],
  ] as const) {
    evaluators.push(
      await provisionEvaluator(api, admin, {
        email: `${key}.${stamp}@direct-e2e-reviewers.example.test`,
        first: 'Rev',
        last,
        affiliation: 'Reviewer Institute',
      }),
    );
  }
  editorial = await submitManuscript(
    api,
    writer,
    author,
    `An Editorial On Honest Publication Records ${stamp}`,
  );
  reviewed = await submitManuscript(
    api,
    writer,
    author,
    `A Manuscript Set Aside While Under Review ${stamp}`,
  );
  assignments = await screenAssignAndAccept(api, admin, reviewed.id, [
    evaluators[0],
    evaluators[1],
  ]);
  await submitReviewViaApi(api, evaluators[0], assignments[0], {
    recommendation: 'MINOR_REVISION',
    commentsForAuthor: 'A clear manuscript that would benefit from a few small corrections.',
    confidentialComments: 'None.',
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
  visitor = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
});

test.afterAll(async () => {
  await page?.context().close();
  await visitor?.context().close();
  await api?.dispose();
});

test('publishes a submitted paper with no evaluators from the row menu', async () => {
  await page.goto(`/admin/papers?search=${editorial.paperCode}`);
  const trigger = page.getByRole('button', { name: `More actions for ${editorial.paperCode}` });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const item = page.getByRole('menuitem', { name: 'Publish directly (editorial)' });
  await expect(item).toBeFocused();
  // the menu opens against the left edge of its button
  const [button, menu] = [await trigger.boundingBox(), await page.getByRole('menu').boundingBox()];
  expect(Math.abs(button!.x - menu!.x)).toBeLessThanOrEqual(1);
  expect(await axe(page)).toEqual([]);
  await page.keyboard.press('Enter');

  await expect(dialog()).toContainText('No evaluator will review this paper.');
  await expect(dialog()).toContainText(NOTICE);
  await expect(dialog().getByLabel(/^Reason/)).toBeFocused();
  await expect(dialog().getByRole('checkbox')).toHaveCount(0);
  await dialog().getByRole('button', { name: 'Continue' }).click();
  await expect(dialog().getByText('Give a reason of at least 25 characters.')).toBeVisible();
  expect(await axe(page)).toEqual([]);

  await dialog()
    .getByLabel(/^Reason/)
    .fill(REASON);
  await dialog().getByLabel('Article type (optional)').selectOption('EDITORIAL');
  await dialog().getByRole('button', { name: 'Continue' }).click();
  await expect(dialog()).toContainText('Please confirm. This cannot be undone.');
  expect(await axe(page)).toEqual([]);
  await dialog().getByRole('button', { name: 'Skip peer review and accept' }).click();
  await completeStepUpIfPrompted(page);

  await expect(page).toHaveURL(`/admin/production?highlight=${editorial.id}`);
  await expect(page.locator('tr[data-highlighted]')).toContainText(editorial.paperCode);
  await expect(page.locator('tr[data-highlighted] [data-badge="direct"]')).toContainText('Direct');
  expect(await axe(page)).toEqual([]);
});

test('marks it "Direct" in words, filters by review path and shows editors the reason', async () => {
  await page.goto('/admin/papers/all');
  await page.getByRole('button', { name: 'More filters' }).click(); // advanced fields start hidden
  await page.getByLabel('Review path').selectOption('EDITORIAL_DIRECT');
  await expect(page).toHaveURL(/reviewPath=EDITORIAL_DIRECT/);
  await expect(row(editorial)).toBeVisible();
  await expect(row(reviewed)).toHaveCount(0);
  await expect(row(editorial).locator('[data-badge="direct"]')).toContainText('Direct');
  await expect(
    page.getByRole('button', { name: `More actions for ${editorial.paperCode}` }),
  ).toHaveCount(0);
  expect(await axe(page)).toEqual([]);

  await page.getByLabel('Review path').selectOption('PEER_REVIEWED');
  await expect(row(reviewed)).toBeVisible();
  await expect(row(editorial)).toHaveCount(0);

  await page.goto(`/admin/papers/${editorial.id}`);
  await expect(page.locator('[data-badge="direct"]').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish directly (editorial)' })).toHaveCount(0);
  await page.getByRole('tab', { name: /Reviews & decision/ }).click();
  await expect(page.getByText(REASON)).toBeVisible();
  await expect(page.getByText('No review round', { exact: false })).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

test('completes production, and the public pages carry the label', async () => {
  await page.goto('/admin/production');
  await row(editorial).getByRole('button', { name: 'Publish' }).click();
  const publish = page.getByRole('dialog', { name: 'Publish to the open-access archive' });
  await publish.getByLabel('Camera-ready PDF').setInputFiles(fixture('camera-ready.pdf'));
  await publish.getByRole('button', { name: 'Publish article' }).click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: /published/i })
      .first(),
  ).toBeVisible();

  const found = await unwrap<Array<{ id: string }>>(
    await api.get(`${API}/public/archive/papers?query=${encodeURIComponent(editorial.title)}`),
    'public search',
  );
  publicationId = found[0].id;

  await visitor.goto(`/archive/${publicationId}`);
  await expect(visitor.getByRole('heading', { level: 1, name: editorial.title })).toBeVisible();
  await expect(visitor.locator('[data-review-notice]')).toHaveText(NOTICE);
  expect(await axe(visitor)).toEqual([]);
  expect(await visitor.content()).not.toContain('board decided');

  await visitor.goto(`/archive?query=${encodeURIComponent(editorial.title)}`);
  await expect(visitor.getByRole('article').filter({ hasText: editorial.title })).toContainText(
    NOTICE,
  );
  expect(await axe(visitor)).toEqual([]);

  await visitor.goto('/');
  await expect(visitor.getByRole('listitem').filter({ hasText: editorial.title })).toContainText(
    NOTICE,
  );

  const crawler = await api.get(`${PUBLIC_ORIGIN}/articles/${publicationId}`);
  expect(await crawler.text()).toContain(NOTICE);
  const citation = await api.get(
    `${API}/public/archive/papers/${publicationId}/citation?format=bibtex`,
  );
  expect(await citation.text()).toContain(NOTICE);
});

test('the author sees "accepted by editorial decision", without the reason', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const authorPage = await context.newPage();
  await loginAs(authorPage, author.email, PASSWORD, /\/author$/);
  await authorPage.goto(`/author/papers/${editorial.id}`);
  await expect(authorPage.getByText('Accepted by editorial decision').first()).toBeVisible();
  await expect(authorPage.getByText('board decided')).toHaveCount(0);
  await expect(authorPage.getByText(/Reviewer 1/)).toHaveCount(0);
  expect(await axe(authorPage)).toEqual([]);
  await context.close();
});

test('publishes a paper under review after confirmation, and both evaluators lose the file', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const evaluator = await context.newPage();
  await loginAs(evaluator, evaluators[1].email, PASSWORD, /\/evaluator$/);
  await evaluator.goto(`/evaluator/assignments/${assignments[1]}`);
  const download = evaluator.getByRole('button', { name: /download anonymised manuscript/i });
  await expect(download).toBeVisible();
  expect(await manuscriptStatus(evaluators[0], assignments[0])).toBe(200);
  expect(await manuscriptStatus(evaluators[1], assignments[1])).toBe(200);

  await page.goto(`/admin/papers/${reviewed.id}`);
  await page.getByRole('button', { name: 'Publish directly (editorial)' }).click();
  const box = dialog().getByRole('checkbox', { name: /Cancel 1 open evaluator assignment/ });
  await expect(box).not.toBeChecked();
  await dialog()
    .getByLabel(/^Reason/)
    .fill(REASON);
  await dialog().getByRole('button', { name: 'Continue' }).click();
  await expect(dialog().getByText('Tick this box to continue')).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await box.check();
  await dialog().getByRole('button', { name: 'Continue' }).click();
  await expect(dialog()).toContainText('1 open evaluator assignment is cancelled.');
  await dialog().getByRole('button', { name: 'Skip peer review and accept' }).click();
  await completeStepUpIfPrompted(page);
  await expect(page).toHaveURL(`/admin/production?highlight=${reviewed.id}`);

  for (const index of [0, 1]) {
    expect(await manuscriptStatus(evaluators[index], assignments[index])).toBe(403);
  }
  await evaluator.reload();
  await expect(evaluator.getByText(/no longer active/i).first()).toBeVisible();
  await expect(download).toHaveCount(0);
  await context.close();
});
