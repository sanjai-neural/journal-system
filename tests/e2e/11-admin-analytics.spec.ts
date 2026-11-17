import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import {
  API,
  bearer,
  loginAdmin,
  newApi,
  provisionEvaluator,
  registerVerifiedAuthor,
} from './helpers/api';
import {
  decideViaApi,
  screenAssignAndAccept,
  submitManuscript,
  submitReviewViaApi,
} from './helpers/flow';
import { loginAs, settleAnimations } from './helpers/ui';

/**
 * The analytics dashboard against the real API and whatever the earlier specs left in the E2E database. It checks that the
 * page shows exactly what the API computed, never an invented figure, and that an empty period is reported honestly.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const axe = async (page: Page) => {
  await settleAnimations(page);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};

type Dashboard = {
  hasData: boolean;
  outcomes: { acceptanceRate: number | null; decided: number; accepted: number; submitted: number };
  turnaround: Array<{ key: string; n: number; medianDays: number | null }>;
  overdue: { total: number };
  load: { utilisation: number | null };
  submissionsOverTime: Array<{ label: string; count: number }>;
};

async function fromApi(query = ''): Promise<Dashboard> {
  const api = await newApi();
  const admin = await loginAdmin(api);
  const res = await api.get(`${API}/admin/analytics/dashboard${query}`, { headers: bearer(admin) });
  expect(res.ok(), await res.text()).toBe(true);
  const body = (await res.json()).data as Dashboard;
  await api.dispose();
  return body;
}

const tile = (page: Page, name: string) =>
  page.getByTestId(`stat-${name.toLowerCase().replace(/\s+/g, '-')}`);

const stamp = Date.now().toString(36);

// Self-contained: one real paper goes through submission, screening, two reviews and an acceptance, so the dashboard has
// real data whichever specs ran before this one.
test.beforeAll(async () => {
  const api = await newApi();
  const admin = await loginAdmin(api);
  const person = {
    first: 'Anna',
    last: 'Analytics',
    email: `anna.${stamp}@analytics-authors.example.test`,
  };
  const author = await registerVerifiedAuthor(api, person);
  const reviewers = [
    await provisionEvaluator(api, admin, {
      email: `ra.${stamp}@analytics-one.example.test`,
      first: 'Rhea',
      last: 'Alpha',
    }),
    await provisionEvaluator(api, admin, {
      email: `rb.${stamp}@analytics-two.example.test`,
      first: 'Ravi',
      last: 'Beta',
    }),
  ] as const;
  const paper = await submitManuscript(
    api,
    author,
    person,
    `Counting Real Things In A Real Workflow ${stamp}`,
  );
  const ids = await screenAssignAndAccept(api, admin, paper.id, [reviewers[0], reviewers[1]]);
  for (const [i, reviewer] of reviewers.entries()) {
    await submitReviewViaApi(api, reviewer, ids[i], {
      recommendation: 'ACCEPT',
      commentsForAuthor:
        'A careful and convincing piece of work; I recommend acceptance without further changes.',
      confidentialComments: `confidential-${i}-${stamp}`,
    });
  }
  await decideViaApi(api, admin, paper.id, 'ACCEPT');
  await api.dispose();
});

test.beforeEach(async ({ page }) => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
});

test('shows exactly what the API computed, never an invented figure, and is WCAG AA', async ({
  page,
}) => {
  const data = await fromApi();
  expect(data.hasData).toBe(true);
  expect(data.outcomes.accepted).toBeGreaterThanOrEqual(1);
  await page.goto('/admin/analytics');
  await expect(page.getByRole('heading', { level: 1, name: 'Analytics' })).toBeVisible();

  const rate = data.outcomes.acceptanceRate;
  await expect(tile(page, 'Acceptance rate')).toContainText(rate === null ? '—' : `${rate}%`);
  const first = data.turnaround.find((s) => s.key === 'END_TO_END');
  await expect(tile(page, 'Median time to first decision')).toContainText(
    first && first.n > 0 ? `${first.medianDays} days` : '—',
  );
  await expect(tile(page, 'Overdue reviews')).toContainText(String(data.overdue.total));
  await expect(tile(page, 'Reviewer utilisation')).toContainText(
    data.load.utilisation === null ? '—' : `${data.load.utilisation}%`,
  );

  // each chart exists, and its table view carries the same numbers
  const card = page.getByRole('region', { name: 'Submissions over time' });
  await expect(card).toBeVisible();
  expect(await axe(page), 'charts view').toEqual([]);
  await card.getByRole('button', { name: 'View table' }).click();
  const table = card.getByRole('table', { name: 'Submissions per period' });
  await expect(table.getByRole('row')).toHaveCount(data.submissionsOverTime.length + 1);
  const total = data.submissionsOverTime.reduce((sum, p) => sum + p.count, 0);
  expect(total).toBe(data.outcomes.submitted);
  expect(await axe(page), 'table view').toEqual([]);

  // it names nobody
  expect(await page.getByRole('main').innerText()).not.toMatch(/@/);
});

test('an empty period says so, shows dashes rather than zeros, and keeps the snapshot of today', async ({
  page,
}) => {
  await page.goto('/admin/analytics?from=2020-01-01&to=2020-06-30');
  await expect(page.getByText('Nothing happened in this period')).toBeVisible();
  await expect(tile(page, 'Acceptance rate')).toContainText('—');
  await expect(tile(page, 'Acceptance rate')).toContainText('No papers decided yet');
  await expect(tile(page, 'Median time to first decision')).toContainText('—');
  await expect(tile(page, 'Median time to first decision')).toContainText('No cases in this range');
  await expect(page.getByRole('region', { name: 'Submissions over time' })).toHaveCount(0); // no empty chart is drawn
  // today's snapshot is still there, because it does not depend on the range
  await expect(page.getByRole('region', { name: 'Overdue reviews' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Reviewer load today' })).toBeVisible();
  expect(await axe(page), 'empty state').toEqual([]);
});

test('changing the range reloads the figures, and an impossible range is refused', async ({
  page,
}) => {
  await page.goto('/admin/analytics');
  await expect(page.getByRole('region', { name: 'Submissions over time' })).toBeVisible();
  await page.getByLabel('From', { exact: true }).fill('2020-01-01');
  await page.getByLabel('To', { exact: true }).fill('2020-03-31');
  await expect(page.getByText('Nothing happened in this period')).toBeVisible();
  await expect(page).toHaveURL(/from=2020-01-01/);

  await page.goto('/admin/analytics?from=2020-01-01&to=2026-11-17'); // more than three years
  await expect(page.getByRole('alert').filter({ hasText: /could not be loaded/ })).toBeVisible();
});
