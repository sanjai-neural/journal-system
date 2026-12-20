import { expect, test, type APIRequestContext } from '@playwright/test';
import { E2E } from '../../playwright.config';
import {
  newApi,
  provisionEvaluator,
  registerVerifiedAuthor,
  loginAdmin,
  type Actor,
} from './helpers/api';
import { PASSWORD, loginAs, login } from './helpers/ui';

/**
 * Separate entry pages on one backend: /author/login, /author/register, /evaluator/login,
 * /evaluator/accept-invitation and /admin/login. The server (not the page) decides who may sign in where:
 * a valid account of the wrong role is told exactly what a wrong password is told.
 */
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const GENERIC = 'Invalid email or password.';
let api: APIRequestContext;
let admin: Actor;
let author: Actor;
let evaluator: Actor;

test.beforeAll(async () => {
  api = await newApi();
  admin = await loginAdmin(api);
  author = await registerVerifiedAuthor(api, {
    email: `portal.author.${stamp}@authors-hall.example.test`,
    first: 'Priya',
    last: 'Portal',
  });
  evaluator = await provisionEvaluator(api, admin, {
    email: `portal.eval.${stamp}@review-lab.example.test`,
    first: 'Evan',
    last: 'Evaluator',
  });
});

test.afterAll(async () => {
  await api.dispose();
});

test.describe('each audience has its own entry page', () => {
  test('author pages offer registration; evaluator pages offer invitation and application; neither is noindex', async ({
    page,
  }) => {
    await page.goto('/author/login');
    await expect(page.getByRole('heading', { level: 1, name: 'Author sign in' })).toBeVisible();
    await expect(
      page.getByRole('main').getByRole('link', { name: 'Create an author account' }),
    ).toHaveAttribute('href', '/author/register');
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);

    await page.goto('/author/register');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Author Account Registration' }),
    ).toBeVisible();

    await page.goto('/evaluator/login');
    await expect(page.getByRole('heading', { level: 1, name: 'Evaluator sign in' })).toBeVisible();
    await expect(
      page.getByRole('main').getByRole('link', { name: 'Activate your account' }),
    ).toHaveAttribute('href', '/evaluator/accept-invitation');
    await expect(
      page.getByRole('main').getByRole('link', { name: 'Apply to become an evaluator' }),
    ).toHaveAttribute('href', '/become-an-evaluator');
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });

  test('the administrator page has no registration or application link and asks search engines to ignore it', async ({
    page,
  }) => {
    await page.goto('/admin/login');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Editorial office sign in' }),
    ).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, nofollow',
    );
    await expect(
      page.getByRole('link', { name: /register|create an? .* account|apply/i }),
    ).toHaveCount(0);
    await expect(page.locator('main a')).toHaveText(['Forgot password?']);
    await expect(page).toHaveTitle(/Editorial office sign in/);
  });

  test('the noindex directive does not leak to the next page', async ({ page }) => {
    await page.goto('/admin/login');
    await expect(page.locator('meta[name="robots"]')).toHaveCount(1);
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });

  test('no public page links to the administrator area, and robots.txt keeps crawlers out', async ({
    page,
    request,
  }) => {
    for (const path of [
      '/',
      '/archive',
      '/login',
      '/author/login',
      '/author/register',
      '/evaluator/login',
      '/become-an-evaluator',
      '/forgot-password',
    ]) {
      await page.goto(path);
      await expect(page.getByRole('main')).toBeVisible();
      expect(
        await page.locator('a[href^="/admin"]').count(),
        `${path} must not link to /admin`,
      ).toBe(0);
    }
    const robots = await (await request.get('/robots.txt')).text();
    expect(robots).toMatch(/Disallow: \/admin/);
  });

  test('the neutral sign-in page offers the two public portals and no administrator entry', async ({
    page,
  }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await expect(
      page.getByRole('main').getByRole('link', { name: /Author sign in/ }),
    ).toHaveAttribute('href', '/author/login');
    await expect(
      page.getByRole('main').getByRole('link', { name: /Evaluator sign in/ }),
    ).toHaveAttribute('href', '/evaluator/login');
    await expect(page.locator('main a[href*="admin"]')).toHaveCount(0);
  });

  test('legacy URLs keep working (links already e-mailed to people)', async ({ page }) => {
    await page.goto('/register');
    await expect(page).toHaveURL(/\/author\/register$/);
    await page.goto('/accept-invitation');
    await expect(page).toHaveURL(/\/evaluator\/accept-invitation$/);
  });

  test('unauthenticated visitors to a protected area are sent to that audience’s own sign-in page', async ({
    page,
  }) => {
    await page.goto('/admin/papers');
    await expect(page).toHaveURL(/\/admin\/login$/);
    await page.goto('/evaluator/assignments');
    await expect(page).toHaveURL(/\/evaluator\/login$/);
    await page.goto('/author/papers/new');
    await expect(page).toHaveURL(/\/author\/login$/);
    await page.goto('/notifications');
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('the server rejects a valid account on the wrong portal with the generic answer', () => {
  const attempts: Array<{
    who: () => Actor;
    portal: 'author' | 'evaluator' | 'admin';
    label: string;
  }> = [
    { who: () => evaluator, portal: 'author', label: 'evaluator account on the author page' },
    { who: () => author, portal: 'evaluator', label: 'author account on the evaluator page' },
    { who: () => author, portal: 'admin', label: 'author account on the administrator page' },
    { who: () => admin, portal: 'author', label: 'administrator account on the author page' },
  ];

  for (const attempt of attempts) {
    test(`${attempt.label} is refused exactly like a wrong password`, async ({ page }) => {
      const account = attempt.who();
      await login(page, account.email, account.password, attempt.portal);
      const refusal = page.getByRole('alert');
      await expect(refusal).toHaveText(GENERIC);
      await expect(page).toHaveURL(new RegExp(`/${attempt.portal}/login$`));

      // nothing was established: the portal still bounces the browser
      await page.goto(`/${attempt.portal === 'admin' ? 'admin' : attempt.portal}`);
      await expect(page).toHaveURL(new RegExp(`/${attempt.portal}/login$`));
    });
  }

  test('a wrong password on the right page gives the identical message', async ({ page }) => {
    await login(page, author.email, 'Totally-Wrong-Passw0rd!', 'author');
    await expect(page.getByRole('alert')).toHaveText(GENERIC);
  });

  test('each account still signs in on its own portal', async ({ browser }) => {
    for (const [who, portal, home] of [
      [author, 'author', /\/author$/],
      [evaluator, 'evaluator', /\/evaluator$/],
    ] as const) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await loginAs(page, who.email, PASSWORD, home, portal);
      await context.close();
    }
    const context = await browser.newContext();
    const page = await context.newPage();
    await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
    await context.close();
  });
});

test.describe('session behaviour is unchanged by the new entry pages', () => {
  test('reloading keeps the evaluator signed in (refresh-token rotation) and shows their name', async ({
    page,
  }) => {
    await loginAs(page, evaluator.email, PASSWORD, /\/evaluator$/);
    for (let i = 0; i < 3; i += 1) {
      await page.reload();
      await expect(page).toHaveURL(/\/evaluator$/);
      await expect(
        page.getByRole('heading', { level: 1, name: /Welcome,.*Evaluator/ }),
      ).toBeVisible();
    }
  });

  test('signing out in one tab signs out the other and returns both to the author sign-in page (tab sync)', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const first = await context.newPage();
    const second = await context.newPage();
    await loginAs(first, author.email, PASSWORD, /\/author$/);
    await second.goto('/author');
    await expect(second).toHaveURL(/\/author$/);

    // the account controls are behind the top bar's profile menu since stage 4
    await first.getByRole('button', { name: /Priya Portal/ }).click();
    await first.getByRole('button', { name: 'Sign Out', exact: true }).click();
    await expect(first).toHaveURL(/\/author\/login$/);
    await expect(second).toHaveURL(/\/author\/login$/);
    await context.close();
  });

  test('sign-out is CSRF-protected: a forged cross-site request cannot end someone else’s session', async ({
    request,
  }) => {
    const res = await request.post(`http://localhost:${E2E.apiPort}/api/v1/auth/logout`, {
      headers: { Origin: 'https://evil.example', 'Content-Type': 'text/plain' },
      data: 'x',
    });
    expect(res.status()).toBe(403);
    expect((await res.json()).error.code).toBe('CSRF_VIOLATION');
  });
});
