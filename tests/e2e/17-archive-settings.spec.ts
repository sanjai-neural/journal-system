import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { PrismaClient } from '@prisma/client';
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
  decideViaApi,
  screenAssignAndAccept,
  submitManuscript,
  submitReviewViaApi,
  type SubmittedPaper,
} from './helpers/flow';
import { completeStepUpIfPrompted, loginAs, settleAnimations } from './helpers/ui';

/**
 * Archive Settings end to end, as an editor and then as a reader: journal details; a volume and an issue; accepted papers
 * added, reordered from the keyboard, given pages from their PDFs; previewed, scheduled, unscheduled and released; then
 * what the public sees (issue page, old ?volume=&issue= link, current issue, article, citation, crawler page, feed,
 * sitemap, Online First, retraction notice) — with axe on every new page and dialog, and no sideways scrolling.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const author = {
  email: `ari.${stamp}@archive-e2e-authors.example.test`,
  first: 'Ari',
  last: 'Archivist',
};
const VOLUME = 40 + (Date.now() % 900);
const PUBLIC_ORIGIN = `http://localhost:${E2E.webPort}`;
const prisma = new PrismaClient({ datasources: { db: { url: E2E.databaseUrl } } });

let api: APIRequestContext;
let admin: Actor;
let papers: SubmittedPaper[];
let page: Page;
let visitor: Page;
let issueId: string;

const pdf = async (pages: number, label: string): Promise<Buffer> => {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= pages; i += 1) {
    doc.addPage([400, 500]).drawText(`${label} page ${i}`, { x: 30, y: 250, size: 12 });
  }
  return Buffer.from(await doc.save());
};

const axe = async (target: Page): Promise<string[]> => {
  await settleAnimations(target);
  const { violations } = await new AxeBuilder({ page: target }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};
const overflow = (target: Page) =>
  target.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const articleRow = (paper: SubmittedPaper): Locator =>
  page.locator(`tr[data-article="${paper.paperCode}"]`);
const order = () =>
  page
    .locator('tr[data-article]')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-article')));
const toast = async (text: RegExp) =>
  expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
const issueAction = (name: string): Locator =>
  page.getByRole('group', { name: 'Issue actions' }).getByRole('button', { name, exact: true });
const publicArticles = async (query = ''): Promise<string> =>
  (await api.get(`${API}/public/archive/papers?pageSize=50${query}`)).text();

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  api = await newApi();
  admin = await loginAdmin(api);
  const writer = await registerVerifiedAuthor(api, author);
  const evaluators: Actor[] = [];
  for (const [key, last] of [
    ['one', `Archone${stamp}`],
    ['two', `Archtwo${stamp}`],
  ] as const) {
    evaluators.push(
      await provisionEvaluator(api, admin, {
        email: `${key}.${stamp}@archive-e2e-reviewers.example.test`,
        first: 'Rev',
        last,
        affiliation: 'Reviewer Institute',
      }),
    );
  }
  papers = [];
  for (const title of [
    'Archive Journey Paper On Stable Release Pipelines',
    'Archive Journey Paper On Deterministic Page Layout',
    'Archive Journey Paper Published Ahead Of Any Issue',
  ]) {
    const paper = await submitManuscript(api, writer, author, `${title} ${stamp}`);
    const ids = await screenAssignAndAccept(api, admin, paper.id, [evaluators[0], evaluators[1]]);
    for (const [index, id] of ids.entries()) {
      await submitReviewViaApi(api, evaluators[index], id, {
        recommendation: 'ACCEPT',
        commentsForAuthor: 'A clear, careful and well presented manuscript, ready to be accepted.',
        confidentialComments: 'None.',
      });
    }
    await decideViaApi(api, admin, paper.id, 'ACCEPT');
    papers.push(paper);
  }
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
  visitor = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
});

test.afterAll(async () => {
  await page?.context().close();
  await visitor?.context().close();
  await api?.dispose();
  await prisma.$disconnect();
});

test('Journal details: the menu group, a wrong ISSN refused with the field named, then saved', async () => {
  const menu = page.getByRole('navigation', { name: 'Portal sections' });
  const group = menu.getByRole('group', { name: 'Archive Settings' });
  await expect(group.getByRole('link')).toHaveText([
    'Journal details',
    'Volumes & issues',
    'Unassigned papers',
  ]);
  await group.getByRole('link', { name: 'Journal details' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Journal details' })).toBeVisible();
  await expect(group.getByRole('link', { name: 'Journal details' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.getByLabel('Journal name').fill('Journal of End-to-End Results');
  await page.getByLabel('Online ISSN').fill('0378-5954'); // wrong check digit
  await page.getByRole('button', { name: 'Save journal details' }).click();
  await completeStepUpIfPrompted(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Online issn' })).toBeVisible();
  await expect(page.getByLabel('Online ISSN')).toHaveAttribute('aria-invalid', 'true');
  expect(await axe(page)).toEqual([]);

  await page.getByLabel('Online ISSN').fill('0378-5955');
  await page.getByLabel('DOI prefix').fill('10.5555');
  await page.getByLabel('Publication frequency').selectOption('QUARTERLY');
  await page.getByLabel('Usual issues per volume').fill('4');
  await page.getByRole('button', { name: 'Save journal details' }).click();
  await completeStepUpIfPrompted(page);
  await toast(/Journal details saved/);
  await page.reload();
  await expect(page.getByLabel('Journal name')).toHaveValue('Journal of End-to-End Results');
  await expect(page.getByLabel('Online ISSN')).toHaveValue('0378-5955');
  expect(await axe(page)).toEqual([]);

  // Multi-journal support (AGENTS.md §3.6, chunk 2): public pages now read the real Journal row, not the
  // JournalSettings singleton this admin page edits — that repoint is chunk 3's. Set it directly here so
  // this test's later public-facing assertions (citation tags, feed, sitemap) still describe what was just
  // saved above, exactly as they did before chunk 2.
  await prisma.journal.update({
    where: { slug: 'journal' },
    data: { name: 'Journal of End-to-End Results', onlineIssn: '0378-5955' },
  });
});

test('creates a volume, then the next issue in it', async () => {
  await page.getByRole('link', { name: 'Volumes & issues' }).click();
  await page.getByRole('button', { name: 'New volume' }).first().click();
  let dialog = page.getByRole('dialog', { name: 'New volume' });
  await dialog.getByLabel('Volume number').fill(String(VOLUME));
  await dialog.getByLabel('Year').fill('2026');
  expect(await axe(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Create volume' }).click();
  await toast(/Volume created/);

  const actions = page.getByRole('group', { name: `Volume ${VOLUME} actions` });
  await actions.getByRole('button', { name: /Create next issue/ }).click();
  dialog = page.getByRole('dialog', { name: `New issue in volume ${VOLUME}` });
  await expect(dialog.getByLabel('Issue number')).toHaveValue('1');
  await dialog.getByLabel('Issue title (optional)').fill(`Release Engineering ${stamp}`);
  await dialog.getByLabel('This is a special issue').check();
  await dialog.getByLabel('Guest editors (optional)').fill('Dr. Guest Editor');
  await dialog.getByLabel(/Editorial note/).fill('This issue gathers work on releasing safely.');
  await dialog.getByRole('button', { name: 'Create issue' }).click();
  await expect(page).toHaveURL(/\/admin\/archive\/issues\/[0-9a-f-]{36}$/);
  issueId = page.url().split('/').pop()!;
  await expect(
    page.getByRole('heading', { level: 1, name: `Volume ${VOLUME}, Issue 1` }),
  ).toBeVisible();
  await expect(page.locator('[data-issue-status="DRAFT"]')).toHaveText('Draft');
  expect(await axe(page)).toEqual([]);

  await page.getByRole('link', { name: 'Volumes & issues' }).first().click();
  await expect(page.getByRole('table', { name: `Issues of Volume ${VOLUME}` })).toContainText(
    'Draft',
  );
  expect(await axe(page)).toEqual([]);
  await page.goto(`/admin/archive/issues/${issueId}`);
});

test('adds two accepted papers with the picker and uploads their camera-ready PDFs', async () => {
  for (const paper of papers.slice(0, 2)) {
    await page.getByRole('button', { name: 'Add paper' }).click();
    const dialog = page.getByRole('dialog', { name: /Add a paper to/ });
    // opening the picker puts the cursor in its search field
    await expect(dialog.getByRole('combobox')).toBeFocused();
    await page.keyboard.type(paper.paperCode);
    await expect(dialog.getByRole('option')).toHaveCount(1);
    await expect(dialog.getByRole('option')).toHaveAttribute('aria-selected', 'true');
    if (paper === papers[0]) expect(await axe(page)).toEqual([]);
    await expect(dialog.getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(articleRow(paper)).toBeVisible();
  }
  const checklist = page.getByRole('list', { name: 'Release blockers' });
  await expect(checklist.locator('[data-blocker="MISSING_CAMERA_READY"]')).toHaveCount(2);
  await expect(checklist.locator('[data-blocker="MISSING_PAGE_RANGE"]')).toHaveCount(2);
  await expect(issueAction('Open issue')).toBeVisible();
  await expect(issueAction('Release now')).toHaveCount(0); // a draft is not releasable

  for (const [index, pages] of [3, 5].entries()) {
    await page.getByLabel(`Camera-ready PDF for ${papers[index].paperCode}`).setInputFiles({
      name: 'camera-ready.pdf',
      mimeType: 'application/pdf',
      buffer: await pdf(pages, papers[index].paperCode),
    });
    await expect(articleRow(papers[index])).toContainText(`${pages} pages`);
  }
  await expect(checklist.locator('[data-blocker="MISSING_CAMERA_READY"]')).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
});

test('reorders with the keyboard alone; focus stays with the article and the order is saved', async () => {
  const [first, second] = papers;
  await expect.poll(order).toEqual([first.paperCode, second.paperCode]);
  const down = page.getByRole('button', { name: `Move ${first.paperCode} down` });
  await down.focus();
  await page.keyboard.press('Enter');
  await expect.poll(order).toEqual([second.paperCode, first.paperCode]);
  await expect(page.getByTestId('order-announcement')).toHaveText(
    `Moved ${first.paperCode} to position 2 of 2.`,
  );
  // "down" is now disabled, so focus is on the same article's "up"
  await expect(page.getByRole('button', { name: `Move ${first.paperCode} up` })).toBeFocused();
  await page.reload();
  await expect.poll(order).toEqual([second.paperCode, first.paperCode]);
  await page.getByRole('button', { name: `Move ${first.paperCode} up` }).focus();
  await page.keyboard.press('Space');
  await expect.poll(order).toEqual([first.paperCode, second.paperCode]);
  await page.reload();
  await expect.poll(order).toEqual([first.paperCode, second.paperCode]);
});

test('computes page ranges from the PDFs, previews the public view, and nothing is public yet', async () => {
  await page.getByRole('button', { name: 'Preview page ranges' }).click();
  const proposed = page.getByRole('table', { name: 'Proposed page ranges' });
  await expect(proposed.getByRole('row').nth(1)).toContainText('1–3');
  await expect(proposed.getByRole('row').nth(2)).toContainText('4–8');
  await expect(articleRow(papers[0])).toContainText('—'); // nothing changed yet
  expect(await axe(page)).toEqual([]);
  await page.getByRole('button', { name: 'Apply these page ranges' }).click();
  await toast(/Page ranges updated/);
  await expect(articleRow(papers[0])).toContainText('1–3');
  await expect(articleRow(papers[1])).toContainText('4–8');
  await expect(page.getByText(/The contents are complete/)).toBeVisible();

  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = page.getByRole('dialog', { name: /Preview/ });
  await expect(preview).toContainText('Special issue');
  await expect(preview).toContainText('This issue gathers work on releasing safely.');
  await expect(preview).toContainText('Not yet released');
  await expect(preview).toContainText(papers[0].title);
  await expect(preview.getByRole('link', { name: papers[0].title })).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Preview', exact: true })).toBeFocused();

  expect(await publicArticles()).not.toContain(papers[0].paperCode);
  expect(await publicArticles()).not.toContain(papers[0].title);
  expect((await api.get(`${API}/public/archive/issues/${issueId}`)).status()).toBe(404);
  await visitor.goto(`/archive/issues/${issueId}`);
  await expect(visitor.getByText('Issue not found')).toBeVisible();
});

test('opens, schedules (locked), unschedules, and a view gone stale says so', async () => {
  await issueAction('Open issue').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Open issue' }).click();
  await expect(page.locator('[data-issue-status="OPEN"]')).toBeVisible();
  await expect(page.getByText('All checks pass.', { exact: false })).toBeVisible();

  await issueAction('Schedule').click();
  const dialog = page.getByRole('dialog', { name: /Schedule Volume/ });
  const field = dialog.getByLabel(/Release date and time/);
  await field.fill('2020-01-01T10:00');
  await expect(dialog.getByRole('button', { name: 'Schedule release' })).toBeDisabled();
  await expect(dialog).toContainText('must be in the future');
  await field.fill('2099-01-01T10:00');
  expect(await axe(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Schedule release' }).click();
  await completeStepUpIfPrompted(page);
  await expect(page.locator('[data-issue-status="SCHEDULED"]')).toBeVisible();
  await expect(page.getByText(/A scheduled issue is locked/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add paper' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Move / })).toHaveCount(0);
  expect(await publicArticles()).not.toContain(papers[0].title);
  expect(await axe(page)).toEqual([]);

  // another editor unschedules while this page still shows "scheduled"
  const current = await unwrap<{ version: number }>(
    await api.get(`${API}/admin/archive/issues/${issueId}`, { headers: bearer(admin) }),
    'issue',
  );
  await unwrap(
    await api.post(`${API}/admin/archive/issues/${issueId}/unschedule`, {
      headers: bearer(admin),
      data: { expectedVersion: current.version },
    }),
    'unschedule elsewhere',
  );
  await issueAction('Unschedule').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Unschedule' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'changed by someone else' }).first(),
  ).toBeVisible();
  await expect(page.locator('[data-issue-status="OPEN"]')).toBeVisible(); // the truth
});

test('releases after a confirmation; the issue is then fixed and public', async () => {
  await issueAction('Release now').click();
  const dialog = page.getByRole('dialog', { name: 'Release the issue now' });
  await expect(dialog).toContainText(`This publishes 2 articles in Volume ${VOLUME}, Issue 1`);
  expect(await axe(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Release now' }).click();
  await completeStepUpIfPrompted(page);
  await expect(page.locator('[data-issue-status="RELEASED"]')).toBeVisible();
  await expect(page.getByText(/2 sent, 0 waiting, 0 failed/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Move / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add paper' })).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
});

test('readers browse by volume and issue; old ?volume=&issue= links still work', async () => {
  await visitor.goto('/archive');
  await expect(visitor.getByRole('heading', { name: 'Volumes and issues' })).toBeVisible();
  expect(await axe(visitor)).toEqual([]);
  await visitor.getByRole('link', { name: new RegExp(`Volume ${VOLUME}, Issue 1`) }).click();
  await expect(visitor).toHaveURL(new RegExp(`/archive/issues/${issueId}$`));
  await expect(
    visitor.getByRole('heading', { level: 1, name: `Release Engineering ${stamp}` }),
  ).toBeVisible();
  await expect(visitor.locator('[data-special-issue]')).toContainText('Dr. Guest Editor');
  await expect(visitor.getByRole('region', { name: 'Editorial note' })).toContainText(
    'releasing safely',
  );
  const toc = visitor.getByRole('region', { name: 'Table of contents' }).getByRole('listitem');
  await expect(toc).toHaveCount(2);
  await expect(toc.nth(0)).toContainText(papers[0].title);
  await expect(toc.nth(0)).toContainText('pp. 1–3');
  await expect(toc.nth(1)).toContainText('pp. 4–8');
  await expect(visitor.getByRole('main')).not.toContainText(author.email);
  expect(await axe(visitor)).toEqual([]);

  // the stable "current issue" address
  await visitor.goto('/archive/current-issue');
  await expect(visitor).toHaveURL(new RegExp(`/archive/issues/${issueId}$`));

  // an old query-string link
  await visitor.goto(`/archive?volume=${VOLUME}&issue=1`);
  await expect(visitor.getByRole('article')).toHaveCount(2);
  await expect(visitor.getByRole('article').first()).toContainText(`Vol. ${VOLUME}, Issue 1`);
  await expect(visitor.getByRole('link', { name: 'Open its table of contents' })).toHaveAttribute(
    'href',
    `/archive/issues/${issueId}`,
  );
  expect(await axe(visitor)).toEqual([]);

  await visitor.getByRole('link', { name: papers[0].title }).click();
  await expect(visitor.getByRole('link', { name: `Volume ${VOLUME}, Issue 1` })).toHaveAttribute(
    'href',
    `/archive/issues/${issueId}`,
  );
  await expect(visitor.getByRole('tabpanel')).toContainText(`${VOLUME}(1), 1–3`);
});

test('crawler page, feed, sitemap and robots.txt describe the released article', async () => {
  const articleId = (
    await unwrap<{ articles: Array<{ id: string }> }>(
      await api.get(`${API}/public/archive/issues/${issueId}`),
      'public issue',
    )
  ).articles[0].id;
  // through the web server, as a crawler would
  const landing = await (
    await visitor.request.get(`${PUBLIC_ORIGIN}/articles/${articleId}`)
  ).text();
  for (const tag of [
    `<meta name="citation_title" content="${papers[0].title}" />`,
    `<meta name="citation_author" content="${author.first} ${author.last}" />`,
    '<meta name="citation_journal_title" content="Journal of End-to-End Results" />',
    '<meta name="citation_issn" content="0378-5955" />',
    `<meta name="citation_volume" content="${VOLUME}" />`,
    '<meta name="citation_issue" content="1" />',
    '<meta name="citation_firstpage" content="1" />',
    '<meta name="citation_lastpage" content="3" />',
    `/api/v1/public/archive/papers/${articleId}/download" />`,
  ]) {
    expect(landing).toContain(tag);
  }
  const pdfResponse = await visitor.request.get(
    `${PUBLIC_ORIGIN}/api/v1/public/archive/papers/${articleId}/download`,
  );
  expect((await pdfResponse.body()).subarray(0, 4).toString()).toBe('%PDF');
  for (const [path, needle] of [
    ['/rss.xml', `/articles/${articleId}</link>`],
    ['/sitemap.xml', `/articles/${articleId}</loc>`],
    ['/robots.txt', 'Allow: /api/v1/public/archive/'],
  ]) {
    expect(await (await visitor.request.get(`${PUBLIC_ORIGIN}${path}`)).text()).toContain(needle);
  }
  await visitor.goto(`/articles/${articleId}`);
  await expect(visitor.getByRole('heading', { level: 1, name: papers[0].title })).toBeVisible();
  expect(await axe(visitor)).toEqual([]);
  await visitor.getByRole('link', { name: 'Read this article on the journal site' }).click();
  await expect(visitor).toHaveURL(new RegExp(`/archive/${articleId}$`));
});

test('the unassigned queue publishes a paper Online First, listed publicly as such', async () => {
  const paper = papers[2];
  await page.goto('/admin/archive/unassigned');
  const row = page.getByRole('row').filter({ hasText: paper.paperCode });
  await expect(row).toContainText('ACCEPTED');
  expect(await axe(page)).toEqual([]);
  await row.getByRole('button', { name: /Assign to issue/ }).click();
  await expect(page.getByRole('dialog', { name: 'Assign to an issue' })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await row.getByRole('button', { name: /Publish as Online First/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish as Online First' });
  await expect(dialog.getByRole('button', { name: 'Publish Online First' })).toBeDisabled();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'camera-ready.pdf',
    mimeType: 'application/pdf',
    buffer: await pdf(2, paper.paperCode),
  });
  expect(await axe(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Publish Online First' }).click();
  await completeStepUpIfPrompted(page);
  await toast(/Published Online First/);
  await expect(page.getByRole('row').filter({ hasText: paper.paperCode })).toHaveCount(0);

  await visitor.goto('/archive/online-first');
  const card = visitor.getByRole('article').filter({ hasText: paper.title });
  await expect(card).toContainText('Online First');
  await expect(card).not.toContainText('Vol.');
  expect(await axe(visitor)).toEqual([]);
});

test('a retracted article stays in the contents with a notice and no full text', async () => {
  const detail = await unwrap<{ articles: Array<{ publicationId: string }> }>(
    await api.get(`${API}/admin/archive/issues/${issueId}`, { headers: bearer(admin) }),
    'issue',
  );
  const id = detail.articles[1].publicationId;
  await stepUpAdmin(api, admin);
  await unwrap(
    await api.post(`${API}/admin/publications/${id}/unpublish`, {
      headers: bearer(admin),
      data: { unpublishReason: 'The layout measurements could not be reproduced by anyone.' },
    }),
    'retract',
  );
  // a reader arriving now: public pages may be served from a browser cache for up to a minute, so this uses a new one
  const reader = await visitor.context().browser()!.newContext();
  await visitor.close();
  visitor = await reader.newPage();
  await visitor.goto(`/archive/issues/${issueId}`);
  await expect(visitor.getByText('One article in this issue has been retracted')).toBeVisible();
  const toc = visitor.getByRole('region', { name: 'Table of contents' }).getByRole('listitem');
  await expect(toc.nth(1)).toContainText('Retracted');
  expect(await axe(visitor)).toEqual([]);
  expect((await api.get(`${API}/public/archive/papers/${id}/download`)).status()).toBe(410);
});

test('every new page fits at 1440, 1024 and 390 px', async () => {
  test.setTimeout(180_000);
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await visitor.setViewportSize({ width, height: 900 });
    for (const [target, path, heading] of [
      [page, '/admin/archive/settings', 'Journal details'],
      [page, '/admin/archive/issues', 'Volumes & issues'],
      [page, `/admin/archive/issues/${issueId}`, `Volume ${VOLUME}, Issue 1`],
      [page, '/admin/archive/unassigned', 'Unassigned papers'],
      [visitor, '/archive', 'Journal archive'],
      [visitor, `/archive/issues/${issueId}`, `Release Engineering ${stamp}`],
      [visitor, '/archive/online-first', 'Online First'],
    ] as const) {
      await target.goto(path);
      await expect(target.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await settleAnimations(target).catch(() => undefined);
      expect(await overflow(target), `${path} at ${width}`).toBeLessThanOrEqual(0);
      if (width === 390) expect(await axe(target), `${path} at ${width}`).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('multi-journal support: the default journal is also reachable, identically, under /journals/journal/... (AGENTS.md §3.6)', async () => {
  await visitor.goto('/journals');
  await expect(visitor.getByRole('heading', { level: 1, name: 'Journals' })).toBeVisible();
  const link = visitor.getByRole('link', { name: /Journal of End-to-End Results/ });
  await expect(link).toBeVisible();
  expect(await axe(visitor)).toEqual([]);
  await link.click();

  await expect(visitor.getByRole('heading', { level: 1, name: 'Journal archive' })).toBeVisible();
  await expect(visitor).toHaveURL(/\/journals\/journal\/archive$/);
  expect(await axe(visitor)).toEqual([]);

  await visitor.goto(`/journals/journal/archive/issues/${issueId}`);
  await expect(
    visitor.getByRole('heading', { level: 1, name: `Release Engineering ${stamp}` }),
  ).toBeVisible();
  expect(await axe(visitor)).toEqual([]);

  const article = visitor.getByRole('heading', { level: 1 }).first();
  await visitor.getByRole('link', { name: papers[0].title }).first().click();
  await expect(article).toContainText(papers[0].title);
  await expect(visitor).toHaveURL(/\/journals\/journal\/archive\/[0-9a-f-]{36}$/);
  expect(await axe(visitor)).toEqual([]);
});
