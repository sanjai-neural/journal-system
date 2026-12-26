import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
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
import { deskScreen, submitManuscript, submitReviewViaApi } from './helpers/flow';
import { loginAs, settleAnimations } from './helpers/ui';

/**
 * The four workflow pages of the admin Submissions area, as an editor sees one paper move through them: New →
 * Reviewing (both evaluators accept) → Review submitted (both reviews in) → decided, with the menu totals changing; the
 * filters of "All papers" in the address; old links; and axe and layout on all four pages at 1440, 1024 and 390 px.
 * The database is shared with the rest of the run, so totals are compared as differences and against the API.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const author = {
  email: `stella.${stamp}@stage-authors.example.test`,
  first: 'Stella',
  last: 'Stagewriter',
};
const one = { first: 'Uma', last: `Stageone${stamp}` };
const two = { first: 'Viktor', last: `Stagetwo${stamp}` };
const full = (n: { first: string; last: string }) => `${n.first} ${n.last}`;
const PAGES = [
  {
    path: '/admin/papers',
    title: 'New submissions',
    empty: 'No papers are waiting for assignment',
  },
  { path: '/admin/papers/reviewing', title: 'Reviewing', empty: 'No papers are being reviewed' },
  {
    path: '/admin/papers/review-submitted',
    title: 'Review submitted',
    empty: 'No papers are waiting for your decision',
  },
  { path: '/admin/papers/all', title: 'All papers', empty: 'No submissions yet' },
] as const;

let api: APIRequestContext;
let admin: Actor;
let evaluatorOne: Actor;
let evaluatorTwo: Actor;
let paper: { id: string; paperCode: string; title: string };
let assignments: string[];
let page: Page;

interface Counts {
  new: number;
  reviewing: number;
  reviewSubmitted: number;
  all: number;
}
const apiCounts = async (): Promise<Counts> =>
  unwrap<Counts>(
    await api.get(`${API}/admin/papers/stage-counts`, { headers: bearer(admin) }),
    'stage counts',
  );
const menu = (): Locator => page.getByRole('group', { name: 'Submissions' });
const menuLink = (title: string): Locator =>
  menu().getByRole('link', { name: new RegExp(`^${title}\\s*\\d+ papers?$`) });
/** The four badges as the editor reads them, waited for until they equal the expectation. */
const expectBadges = async (counts: Counts): Promise<void> => {
  await expect
    .poll(async () =>
      (await menu().locator('[data-count]').allTextContents()).map((t) => Number.parseInt(t, 10)),
    )
    .toEqual([counts.new, counts.reviewing, counts.reviewSubmitted, counts.all]);
};
const row = (): Locator => page.getByRole('row').filter({ hasText: paper.paperCode });
const find = async (path: string): Promise<void> => {
  await page.goto(`${path}?search=${paper.paperCode}`);
};
const nowhere = async (path: string): Promise<void> => {
  await find(path);
  await expect(
    page.getByRole('heading', { name: 'No submissions match these filters' }),
  ).toBeVisible();
};
const axe = async (): Promise<string[]> => {
  await settleAnimations(page);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};
const accept = async (who: Actor, assignmentId: string): Promise<void> => {
  await unwrap(
    await api.post(`${API}/evaluator/assignments/${assignmentId}/respond`, {
      headers: bearer(who),
      data: { action: 'ACCEPT' },
    }),
    'accept invitation',
  );
};
const review = (who: Actor, assignmentId: string) =>
  submitReviewViaApi(api, who, assignmentId, {
    recommendation: 'ACCEPT',
    commentsForAuthor: 'A clear, careful and well presented manuscript that is ready to be used.',
    confidentialComments: 'Nothing further for the editors.',
  });
const published = async (): Promise<string> =>
  JSON.stringify(await (await api.get(`${API}/public/archive/papers?pageSize=100`)).json());

let start: Counts;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  api = await newApi();
  admin = await loginAdmin(api);
  const authorActor = await registerVerifiedAuthor(api, author);
  const evaluator = (key: string, n: { first: string; last: string }) =>
    provisionEvaluator(api, admin, {
      email: `${key}.${stamp}@stage-reviewers.example.test`,
      first: n.first,
      last: n.last,
      affiliation: 'Reviewer Institute',
    });
  evaluatorOne = await evaluator('one', one);
  evaluatorTwo = await evaluator('two', two);
  paper = await submitManuscript(
    api,
    authorActor,
    author,
    `A Manuscript Followed Through Every Submission Page ${stamp}`,
  );
  await deskScreen(api, admin, paper.id);
  start = await apiCounts();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
});

test.afterAll(async () => {
  await page?.context().close();
  await api?.dispose();
});

test('New submissions: the menu shows four live totals and the editor assigns both evaluators there', async () => {
  await page.goto('/admin/papers');
  await expect(page.getByRole('heading', { level: 1, name: 'New submissions' })).toBeVisible();
  await expect(menuLink('New submissions')).toHaveAttribute('aria-current', 'page');
  await expect(menu().getByRole('link')).toHaveCount(4);
  await expectBadges(start);

  await find('/admin/papers');
  for (const [slot, person] of [
    [1, one],
    [2, two],
  ] as const) {
    await row()
      .getByRole('button', { name: `Assign reviewer ${slot}` })
      .click();
    await page.getByRole('combobox', { name: /^Search reviewers/ }).fill(person.last);
    await page.getByRole('option', { name: new RegExp(person.last) }).click();
    await expect(
      row().getByRole('button', { name: `Reviewer ${slot}, ${full(person)}, Invited` }),
    ).toBeVisible();
  }
  const detail = await unwrap<{
    rounds: Array<{ assignments: Array<{ id: string; slotNumber: number }> }>;
  }>(await api.get(`${API}/admin/papers/${paper.id}`, { headers: bearer(admin) }), 'detail');
  assignments = [...detail.rounds[0].assignments]
    .sort((a, b) => a.slotNumber - b.slotNumber)
    .map((a) => a.id);
  await expectBadges(start); // invitations move nothing
});

test('one acceptance keeps it under New; the second moves it to Reviewing by itself', async () => {
  await accept(evaluatorOne, assignments[0]);
  await find('/admin/papers');
  await expect(row()).toBeVisible();
  await expectBadges(start);

  await accept(evaluatorTwo, assignments[1]);
  await nowhere('/admin/papers');
  await expectBadges({ ...start, new: start.new - 1, reviewing: start.reviewing + 1 });
  expect(await apiCounts()).toEqual({
    ...start,
    new: start.new - 1,
    reviewing: start.reviewing + 1,
  });
});

test('Reviewing: both evaluators with dots, progress, due dates and a working reminder', async () => {
  await menuLink('Reviewing').click();
  await expect(page).toHaveURL(/\/admin\/papers\/reviewing$/);
  await expect(menuLink('Reviewing')).toHaveAttribute('aria-current', 'page');
  await find('/admin/papers/reviewing');
  await expect(page.getByRole('columnheader', { name: 'Reviewers' })).toBeVisible();
  const headers = await page.getByRole('columnheader').allInnerTexts();
  expect(headers.map((h) => h.trim().toLowerCase())).toEqual([
    'id',
    'title',
    'reviewers',
    'progress',
    'review due',
  ]);
  for (const person of [one, two]) {
    await expect(row().getByRole('img', { name: `${full(person)}, accepted` })).toBeVisible();
  }
  await expect(row().locator('[data-cell="progress"]')).toHaveText('0/2 submitted');
  await expect(row().locator('[data-due] time')).toHaveCount(2);
  await expect(row().getByText('Overdue')).toHaveCount(0);
  // each due line is level with its evaluator's line
  for (const slot of [1, 2]) {
    const evaluatorLine = (await row().locator(`[data-slot="${slot}"]`).boundingBox())!;
    const dueLine = (await row().locator(`[data-due="${slot}"]`).boundingBox())!;
    expect(Math.abs(evaluatorLine.y - dueLine.y), `slot ${slot}`).toBeLessThanOrEqual(1);
  }

  await row()
    .getByRole('button', { name: `Remind ${full(one)} about ${paper.paperCode}` })
    .click();
  await expect(page.getByRole('status').filter({ hasText: 'Reminder sent.' })).toBeVisible();
  const reminders = await unwrap<Array<{ entityId: string }>>(
    await api.get(`${API}/admin/audit-logs?action=REVIEW_REMINDER_SENT&pageSize=50`, {
      headers: bearer(admin),
    }),
    'audit log',
  );
  expect(reminders.some((e) => e.entityId === assignments[0])).toBe(true);
});

test('an overdue review is marked in words, and stays accessible', async () => {
  // no route can move a real deadline into the past, so the real answer is edited on its way to the page
  const listCall = /\/api\/v1\/admin\/papers\?/;
  await page.route(listCall, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const item of body.data) {
      const waiting = item.slots[1].assignment;
      if (waiting) Object.assign(waiting, { isOverdue: true, deadlineAt: '2026-09-28T12:00:00Z' });
    }
    await route.fulfill({ response, json: body });
  });
  await find('/admin/papers/reviewing');
  await expect(row().locator('[data-due="2"]')).toContainText('Overdue');
  await expect(row().locator('[data-due="1"]')).not.toContainText('Overdue');
  // the widest line (a long month, the marker and the button) stays inside its column
  const cell = (await row().locator('td').last().boundingBox())!;
  const marker = (await row().locator('[data-due="2"]').getByText('Overdue').boundingBox())!;
  expect(marker.x + marker.width).toBeLessThanOrEqual(cell.x + cell.width);
  const box = (await row().locator('[data-due="2"]').getByRole('button').boundingBox())!;
  expect(box.x + box.width, 'remind inside the padding').toBeLessThanOrEqual(
    cell.x + cell.width - 8,
  );
  expect(box.x, 'remind after the marker').toBeGreaterThanOrEqual(marker.x + marker.width);
  expect(await axe()).toEqual([]);
  await page.unroute(listCall);
});

test('Reviewing: progress follows each submitted review, which can then no longer be reminded', async () => {
  await find('/admin/papers/reviewing');
  await review(evaluatorOne, assignments[0]);
  await page.reload();
  await expect(row().locator('[data-cell="progress"]')).toHaveText('1/2 submitted');
  await expect(row().getByRole('img', { name: `${full(one)}, review submitted` })).toBeVisible();
  await expect(row().getByRole('button', { name: /^Remind / })).toHaveCount(1);
});

test('Review submitted: both recommendations, average and agreement; nothing is published', async () => {
  await review(evaluatorTwo, assignments[1]);
  await nowhere('/admin/papers/reviewing');
  await expectBadges({
    ...start,
    new: start.new - 1,
    reviewSubmitted: start.reviewSubmitted + 1,
  });

  await menuLink('Review submitted').click();
  await find('/admin/papers/review-submitted');
  const recommendations = row().getByRole('list', {
    name: `Recommendations for ${paper.paperCode}`,
  });
  const items = recommendations.getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText(full(one));
  await expect(items.nth(1)).toContainText(full(two));
  const [left, right] = [(await items.nth(0).boundingBox())!, (await items.nth(1).boundingBox())!];
  expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1); // side by side
  expect(right.x).toBeGreaterThan(left.x + left.width - 1);
  await expect(row().locator('[data-cell="score"]')).toHaveText('4.0 / 5');
  await expect(row().locator('[data-agreement]')).toHaveText('Both accept');
  expect((await row().boundingBox())!.height).toBeLessThanOrEqual(88);

  // two "accept" recommendations publish nothing and decide nothing
  expect(await published()).not.toContain(paper.paperCode);
  const detail = await unwrap<{ status: string; decisions: unknown[] }>(
    await api.get(`${API}/admin/papers/${paper.id}`, { headers: bearer(admin) }),
    'detail',
  );
  expect(detail).toMatchObject({ status: 'DECISION_PENDING', decisions: [] });
});

test('"Review and decide" opens the decision studio; deciding moves the paper on and updates the menu', async () => {
  await row()
    .getByRole('link', { name: `Review and decide: ${paper.paperCode}` })
    .click();
  await expect(page).toHaveURL(new RegExp(`/admin/papers/${paper.id}$`));
  await expect(page.getByRole('tab', { name: 'Reviews & decision' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // on a paper's own page the group is marked, not one of the four lists
  await expect(menu().locator('[aria-current="page"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Render decision' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: /^Accept/ }).check();
  await dialog
    .getByLabel('Decision letter to the author')
    .fill('Dear author, the two reviews are positive and your manuscript is accepted.');
  await dialog.getByRole('button', { name: 'Send decision' }).click();
  await expect(page.locator('[data-paper-status="ACCEPTED"]')).toBeVisible();
  // no reload: the totals follow the decision
  await expectBadges({ ...start, new: start.new - 1 });

  await menuLink('Review submitted').click();
  await expect(page).toHaveURL(/\/review-submitted$/);
  await expect(page.getByText(paper.paperCode)).toHaveCount(0);
  // accepted is still not published: production and publication are separate steps
  expect(await published()).not.toContain(paper.paperCode);
});

test('All papers: filters live in the address, survive reload and Back, and match the API', async () => {
  await menuLink('All papers').click();
  const bar = page.getByRole('search', { name: 'Filter submissions' });
  await bar.getByRole('button', { name: 'More filters' }).click(); // advanced fields start hidden
  await bar.getByLabel('Stage group').selectOption('decided');
  await expect(page).toHaveURL(/\/admin\/papers\/all\?stage=decided$/);
  await bar.getByLabel('Search submissions').fill(paper.paperCode);
  await expect(page).toHaveURL(new RegExp(`search=${paper.paperCode}&stage=decided`));
  await expect(row().locator('[data-paper-status="ACCEPTED"]')).toBeVisible();
  await expect(row().locator('[data-updated]')).toContainText('Updated');
  await expect(page.getByRole('navigation', { name: 'Pagination' })).toContainText('1 result');

  await page.reload(); // a shared link shows the same list with the same fields
  await expect(row()).toBeVisible();
  await expect(bar.getByLabel('Stage group')).toHaveValue('decided');
  await expect(bar.getByLabel('Search submissions')).toHaveValue(paper.paperCode);

  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/papers\/all\?stage=decided$/);
  await expect(bar.getByLabel('Search submissions')).toHaveValue('');
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/papers\/all$/);
  await expect(bar.getByLabel('Stage group')).toHaveValue('');

  // submitted today, in the editor's own time zone, includes today's paper
  const today = await page.evaluate(() => new Date().toLocaleDateString('en-CA'));
  await bar.getByLabel('Submitted from').fill(today);
  await bar.getByLabel('Submitted to').fill(today);
  await bar.getByLabel('Search submissions').fill(paper.paperCode);
  await expect(row()).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`from=${today}&to=${today}`));
  await bar.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page).toHaveURL(/\/admin\/papers\/all$/);

  // the clear remounted the bar fresh; advanced fields start hidden again
  await bar.getByRole('button', { name: 'More filters' }).click();
  await bar.getByLabel('Sort by').selectOption({ label: 'Recently updated' });
  await expect(page).toHaveURL(/sortBy=updatedAt&sortOrder=desc/);
  const expected = (
    await unwrap<Array<{ paperCode: string }>>(
      await api.get(`${API}/admin/papers?pageSize=15&sortBy=updatedAt&sortOrder=desc`, {
        headers: bearer(admin),
      }),
      'sorted',
    )
  ).map((p) => p.paperCode);
  await expect
    .poll(async () =>
      // Scoped to the paper-code span, not the whole ID cell: that cell also carries the "Direct" badge
      // for an editorially-published paper, which would otherwise bleed into this text (see the same fix
      // in 14-evaluator-slots.spec.ts).
      (await page.locator('tbody [data-testid="paper-code"]').allInnerTexts()).map((t) => t.trim()),
    )
    .toEqual(expected);
  await expect(page.getByRole('navigation', { name: 'Pagination' })).toContainText(
    new RegExp(`^${(await apiCounts()).all} results? ·`),
  );

  await bar.getByRole('checkbox', { name: 'Reviewer declined / needs replacement' }).check();
  await expect(page).toHaveURL(/declined=true/);
  const declined = await api.get(`${API}/admin/papers?evaluatorDeclined=true`, {
    headers: bearer(admin),
  });
  const total = (await declined.json()).meta.totalCount as number;
  if (total > 0) {
    await expect(page.getByRole('navigation', { name: 'Pagination' })).toContainText(
      new RegExp(`^${total} results?`),
    );
  } else {
    await expect(
      page.getByRole('heading', { name: 'No submissions match these filters' }),
    ).toBeVisible();
  }
});

test('old links and dashboard cards still lead to the right place', async () => {
  for (const [from, to] of [
    ['/admin/submissions', /\/admin\/papers$/],
    [`/admin/submissions/${paper.id}`, new RegExp(`/admin/papers/${paper.id}$`)],
    ['/admin/papers?status=ACCEPTED', /\/admin\/papers\/all\?status=ACCEPTED$/],
    [`/admin/papers/${paper.id}`, new RegExp(`/admin/papers/${paper.id}$`)],
  ] as const) {
    await page.goto(from);
    await expect(page, from).toHaveURL(to);
    await page.waitForLoadState('networkidle'); // leaving while the sign-in is being renewed would lose it
  }
  await page.goto('/admin');
  const queues = page.getByRole('region', { name: 'Editorial queues' });
  await expect(queues.getByRole('link', { name: /Under review/i })).toHaveAttribute(
    'href',
    '/admin/papers/reviewing',
  );
  await expect(queues.getByRole('link', { name: /Decision pending/i })).toHaveAttribute(
    'href',
    '/admin/papers/review-submitted',
  );
  await queues.getByRole('link', { name: /Withdrawals/i }).click();
  await expect(page).toHaveURL(/\/admin\/papers\/all\?status=WITHDRAWAL_REQUESTED$/);
});

test('all four pages: axe clean and without sideways scrolling at 1440, 1024 and 390 px', async () => {
  test.setTimeout(180_000);
  // give each workflow page something to show
  const fill = async (title: string, upTo: 'reviewing' | 'review-submitted') => {
    const authorActor = await registerVerifiedAuthor(api, {
      ...author,
      email: `${upTo}.${stamp}@stage-authors.example.test`,
    });
    const filled = await submitManuscript(api, authorActor, author, `${title} ${stamp}`);
    await deskScreen(api, admin, filled.id);
    const assigned = await unwrap<{ assignments: Array<{ assignmentId: string }> }>(
      await api.post(`${API}/admin/papers/${filled.id}/assignments`, {
        headers: bearer(admin),
        data: { evaluatorIds: [evaluatorOne.id, evaluatorTwo.id] },
      }),
      'assign',
    );
    const ids = assigned.assignments.map((a) => a.assignmentId);
    await accept(evaluatorOne, ids[0]);
    await accept(evaluatorTwo, ids[1]);
    if (upTo === 'review-submitted') {
      await review(evaluatorOne, ids[0]);
      await review(evaluatorTwo, ids[1]);
    }
  };
  const waiting = await registerVerifiedAuthor(api, {
    ...author,
    email: `new.${stamp}@stage-authors.example.test`,
  });
  await submitManuscript(api, waiting, author, `A Manuscript Not Yet Screened By Anyone ${stamp}`);
  await fill('A Manuscript Under Review For The Accessibility Pass', 'reviewing');
  await fill('A Manuscript Awaiting A Decision For The Accessibility Pass', 'review-submitted');

  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const target of PAGES) {
      const where = `${target.title} at ${width}`;
      await page.goto(target.path);
      await expect(page.getByRole('heading', { level: 1, name: target.title })).toBeVisible();
      const content =
        width >= 1280
          ? page.getByRole('table')
          : page.getByRole('list', { name: `${target.title}: submitted manuscripts` });
      await expect(content, where).toBeVisible();
      if (width < 1024) {
        // below the sidebar's own breakpoint the menu is a closed drawer; open it to check the entry
        await page.getByRole('button', { name: 'Open menu' }).click();
        await expect(menuLink(target.title), where).toHaveAttribute('aria-current', 'page');
        await page.getByRole('button', { name: 'Close menu' }).click();
      } else {
        await expect(menuLink(target.title), where).toHaveAttribute('aria-current', 'page');
        await expect(menuLink(target.title), where).toBeInViewport({ ratio: 1 });
      }
      if (width < 1280) {
        // every block of a card is set in the same 14 px as the table
        const sizes = await page
          .locator('li [data-part] :is(p, li, time):not(.sr-only)')
          .evaluateAll((els) => els.map((el) => Number.parseFloat(getComputedStyle(el).fontSize)));
        expect(Math.max(...sizes), `card text size: ${where}`).toBeLessThanOrEqual(14);
      }
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `page overflow: ${where}`).toBeLessThanOrEqual(0);
      if (width >= 1280) {
        const spills = await page
          .locator('tbody td, tbody th')
          .evaluateAll((cells) =>
            cells.flatMap((cell) =>
              [...cell.querySelectorAll('a, button, span, p, time, li')]
                .filter(
                  (el) =>
                    !el.closest('.sr-only, [role="tooltip"], .truncate') &&
                    el.getBoundingClientRect().right > cell.getBoundingClientRect().right + 0.5,
                )
                .map((el) => el.textContent),
            ),
          );
        expect(spills, `cell overflow: ${where}`).toEqual([]);
        const heights = await page
          .locator('tbody tr')
          .evaluateAll((trs) => trs.map((tr) => tr.getBoundingClientRect().height));
        expect(Math.max(...heights), `row height: ${where}`).toBeLessThanOrEqual(88);
        // the review queue is shared across spec files; a stray one-line-titled paper left over from
        // another file's fixtures sits one wrapped line shorter than this run's own long-titled ones
        expect(Math.max(...heights) - Math.min(...heights), where).toBeLessThanOrEqual(16);
      }
      expect(await axe(), where).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('each page explains its empty list, accessibly', async () => {
  const listCall = /\/api\/v1\/admin\/papers\?/;
  await page.route(listCall, (route) =>
    route.fulfill({
      json: { success: true, data: [], meta: { page: 1, pageSize: 15, totalCount: 0 } },
    }),
  );
  for (const target of PAGES) {
    await page.goto(target.path);
    await expect(page.getByRole('heading', { name: target.empty })).toBeVisible();
    expect(await axe(), target.title).toEqual([]);
  }
  await page.unroute(listCall);
});
