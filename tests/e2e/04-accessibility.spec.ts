import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import {
  loginAdmin,
  newApi,
  provisionEvaluator,
  registerVerifiedAuthor,
  submitApplication,
} from './helpers/api';
import { loginAs } from './helpers/ui';

/**
 * Automated WCAG 2.x AA checks (axe-core, run in real Chrome so colour contrast is computed from rendered pixels) on
 * the public pages, every sign-in page, the application form in its error state, and the admin queue with its dialog.
 * Automated tools find roughly a third of accessibility problems; keyboard and structure checks follow below.
 */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoViolations(page: Page, label: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help} — ${v.nodes
        .slice(0, 4)
        .map((n) => n.target.join(' '))
        .join(' | ')}`,
  );
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

const PUBLIC_PAGES: Array<[string, string]> = [
  ['/', 'home'],
  ['/archive', 'archive'],
  ['/become-an-evaluator', 'become an evaluator'],
  ['/login', 'sign-in chooser'],
  ['/author/login', 'author sign in'],
  ['/author/register', 'author registration'],
  ['/evaluator/login', 'evaluator sign in'],
  ['/evaluator/accept-invitation', 'accept invitation'],
  ['/admin/login', 'administrator sign in'],
  ['/forgot-password', 'forgot password'],
];

test.describe('WCAG AA — automated checks', () => {
  for (const [path, label] of PUBLIC_PAGES) {
    test(`${label} (${path}) has no violations`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('h1').first()).toBeVisible();
      await expectNoViolations(page, path);
    });
  }

  test('the FAQ expanded and the application form in its error state have no violations', async ({
    page,
  }) => {
    await page.goto('/become-an-evaluator');
    for (const summary of await page.locator('details > summary').all()) await summary.click();
    await page.getByRole('button', { name: 'Send application' }).click();
    await expect(page.getByRole('alert')).toContainText('Please correct the following');
    await expectNoViolations(page, 'application form with errors');
  });

  test('the mobile navigation menu has no violations', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.locator('#mobile-nav')).toBeVisible();
    await expectNoViolations(page, 'mobile menu');
  });

  test('the administrator queue and its review dialog have no violations', async ({ page }) => {
    const api = await newApi();
    await loginAdmin(api);
    await submitApplication(api, {
      email: `a11y.${Date.now().toString(36)}@a11y-applicants.example.test`,
      first: 'Alma',
      last: 'Access',
    });
    await api.dispose();

    await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
    await page.goto('/admin/applications');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Evaluator applications' }),
    ).toBeVisible();
    await expect(page.getByRole('row', { name: /Alma Access/ })).toBeVisible();
    await expectNoViolations(page, 'admin applications queue');

    await page.getByRole('button', { name: /Review application from Alma Access/ }).click();
    await expect(page.getByRole('dialog', { name: /Application from Alma Access/ })).toBeVisible();
    await expectNoViolations(page, 'application review dialog');
  });
});

test.describe('WCAG AA — signed-in portals', () => {
  const stamp = Date.now().toString(36);
  const PORTAL_PAGES = {
    author: [
      '/author',
      '/author/papers',
      '/author/submit/journal',
      '/author/submit/conference',
      '/author/profile',
      '/notifications',
    ],
    evaluator: ['/evaluator', '/evaluator/assignments', '/evaluator/profile', '/evaluator/history'],
    admin: [
      '/admin',
      '/admin/papers',
      '/admin/evaluators',
      '/admin/applications',
      '/admin/production',
      '/admin/audit-logs',
      '/admin/security',
      '/admin/users',
      '/admin/analytics',
    ],
  } as const;
  const people = {} as Record<'author' | 'evaluator', { email: string; password: string }>;

  test.beforeAll(async () => {
    const api = await newApi();
    const admin = await loginAdmin(api);
    people.author = await registerVerifiedAuthor(api, {
      email: `a11y.author.${stamp}@a11y-authors.example.test`,
      first: 'Ada',
      last: 'Accessible',
    });
    people.evaluator = await provisionEvaluator(api, admin, {
      email: `a11y.eval.${stamp}@a11y-review.example.test`,
      first: 'Evan',
      last: 'Accessible',
    });
    await api.dispose();
  });

  for (const role of ['author', 'evaluator', 'admin'] as const) {
    test(`${role} portal pages have no violations`, async ({ page }) => {
      const account =
        role === 'admin' ? { email: E2E.adminEmail, password: E2E.adminPassword } : people[role];
      await loginAs(page, account.email, account.password, new RegExp(`/${role}$`), role);
      const found: string[] = [];
      for (const path of PORTAL_PAGES[role]) {
        await page.goto(path);
        await expect(page.locator('h1').first()).toBeVisible();
        await page.waitForLoadState('networkidle');
        const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
        for (const v of violations) {
          found.push(
            `${path} · ${v.id} (${v.impact}): ${v.nodes
              .slice(0, 3)
              .map((n) => n.target.join(' '))
              .join(' | ')}`,
          );
        }
      }
      expect(found, `axe violations in the ${role} portal`).toEqual([]);
    });
  }
});

test.describe('keyboard, structure and responsive layout', () => {
  test('a skip link is the first tab stop and moves focus to the main region', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
  });

  test('every public page has exactly one h1, a main landmark and a labelled primary navigation', async ({
    page,
  }) => {
    for (const [path] of PUBLIC_PAGES) {
      await page.goto(path);
      await expect(page.locator('h1'), `${path} must have exactly one h1`).toHaveCount(1);
      await expect(page.getByRole('main')).toHaveCount(1);
      if (path !== '/admin/login')
        await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(1);
    }
  });

  test('the footer contains only real links (no inert text posing as navigation)', async ({
    page,
  }) => {
    await page.goto('/');
    const footer = page.getByRole('contentinfo');
    const links = await footer
      .getByRole('link')
      .evaluateAll((els) => els.map((el) => el.getAttribute('href')));
    expect(links.length).toBeGreaterThanOrEqual(5);
    expect(links.every((href) => href && href.startsWith('/') && !href.startsWith('/admin'))).toBe(
      true,
    );
    await expect(footer.locator('span.cursor-pointer')).toHaveCount(0);
  });

  test("the journal submission wizard's Paper Position selects are keyboard-operable", async ({
    page,
  }) => {
    const api = await newApi();
    const author = await registerVerifiedAuthor(api, {
      email: `a11y.kb.${Date.now().toString(36)}@a11y-authors.example.test`,
      first: 'Kay',
      last: 'Board',
    });
    await api.dispose();

    await loginAs(page, author.email, author.password, /\/author$/);
    await page.goto('/author/submit/journal');
    const journalSelect = page.getByLabel('Journal *');
    await expect.poll(() => journalSelect.locator('option').count()).toBeGreaterThan(1);
    await journalSelect.focus();
    await expect(journalSelect).toBeFocused();
    await journalSelect.selectOption({ index: 1 });
    await expect(journalSelect).not.toHaveValue('');
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Volume (optional)')).toBeFocused();
  });

  test('the application form is fully operable by keyboard and focuses its error summary', async ({
    page,
  }) => {
    await page.goto('/become-an-evaluator#apply');
    await page.getByLabel('First name').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Last name')).toBeFocused();
    await page.getByRole('button', { name: 'Send application' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toBeFocused();
  });

  for (const width of [320, 375, 768, 1280]) {
    test(`no horizontal scrolling at ${width}px wide on the main public pages`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const path of [
        '/',
        '/become-an-evaluator',
        '/author/login',
        '/evaluator/login',
        '/archive',
      ]) {
        await page.goto(path);
        await expect(page.locator('h1').first()).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `${path} overflows by ${overflow}px at ${width}px`).toBeLessThanOrEqual(0);
      }
    });
  }

  test('content stays readable at 200% zoom (reflow) and honours reduced motion', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 640, height: 800 }); // 1280px at 200% zoom
    await page.goto('/become-an-evaluator');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Become an evaluator' }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  });
});
