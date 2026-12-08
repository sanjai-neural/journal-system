import { expect, test, type APIRequestContext } from '@playwright/test';
import { E2E } from '../../playwright.config';
import {
  API,
  bearer,
  createDraft,
  loginAdmin,
  newApi,
  provisionEvaluator,
  registerVerifiedAuthor,
  type Actor,
} from './helpers/api';
import { PASSWORD, loginAs } from './helpers/ui';

/**
 * Role boundaries, proven from both sides:
 *   - in the browser: protected pages bounce anonymous users and the wrong role (UX ergonomics), and
 *   - at the HTTP layer: the API itself refuses every request that is not allowed (Rule 16 — the
 *     frontend is never trusted to enforce anything).
 * Users are provisioned through the real API, so this spec does not depend on any other spec.
 */
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
let api: APIRequestContext;
let admin: Actor;
let authorA: Actor;
let authorB: Actor;
let evaluator: Actor;
let draft: { id: string; title: string };

test.beforeAll(async () => {
  api = await newApi();
  admin = await loginAdmin(api);
  authorA = await registerVerifiedAuthor(api, {
    email: `acl.a.${stamp}@alpha-uni.example.test`,
    first: 'Alice',
    last: 'Alpha',
  });
  authorB = await registerVerifiedAuthor(api, {
    email: `acl.b.${stamp}@beta-uni.example.test`,
    first: 'Bob',
    last: 'Beta',
  });
  evaluator = await provisionEvaluator(api, admin, {
    email: `acl.r.${stamp}@gamma-lab.example.test`,
    first: 'Rita',
    last: 'Reviewer',
  });
  draft = await createDraft(api, authorA, `Alice's Confidential Draft ${stamp}`);
});

test.afterAll(async () => {
  await api.dispose();
});

test.describe('Route guards in the browser', () => {
  test('anonymous visitors are sent to sign-in from every protected page', async ({ page }) => {
    for (const path of [
      '/admin',
      '/admin/papers',
      '/admin/audit-logs',
      '/author',
      '/author/papers/new',
      '/evaluator',
      '/evaluator/assignments',
      '/notifications',
    ]) {
      await page.goto(path);
      await expect(page, `${path} must require authentication`).toHaveURL(/\/login/);
    }
  });

  test('an author is turned away from the evaluator and admin portals', async ({ page }) => {
    await loginAs(page, authorA.email, PASSWORD, /\/author$/);
    for (const path of [
      '/admin',
      '/admin/papers',
      '/admin/audit-logs',
      '/evaluator',
      '/evaluator/assignments',
    ]) {
      await page.goto(path);
      await expect(page, `${path} must be forbidden to authors`).toHaveURL(/\/unauthorized$/);
      await expect(page.getByRole('heading', { name: /403 Forbidden/ })).toBeVisible();
    }
  });

  test('an evaluator is turned away from the author and admin portals', async ({ page }) => {
    await loginAs(page, evaluator.email, PASSWORD, /\/evaluator$/);
    for (const path of ['/admin', '/admin/papers', '/author', '/author/papers/new']) {
      await page.goto(path);
      await expect(page, `${path} must be forbidden to evaluators`).toHaveURL(/\/unauthorized$/);
    }
  });

  test('an administrator does not get the author or evaluator portals', async ({ page }) => {
    await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
    for (const path of ['/author', '/author/papers/new', '/evaluator', '/evaluator/assignments']) {
      await page.goto(path);
      await expect(page, `${path} must be forbidden to administrators`).toHaveURL(
        /\/unauthorized$/,
      );
    }
  });

  test('each portal offers navigation only for its own role', async ({ page }) => {
    await loginAs(page, authorA.email, PASSWORD, /\/author$/);
    const nav = page.getByRole('navigation', { name: 'Portal sections' });
    await expect(nav.getByRole('link', { name: 'Submit to a Journal' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Submit to a Conference' })).toBeVisible();
    await expect(nav.getByRole('link', { name: /Evaluators|Audit/ })).toHaveCount(0);
  });
});

test.describe('Other people’s data in the browser', () => {
  test('another author opening a private draft by URL learns nothing about it', async ({
    page,
  }) => {
    await loginAs(page, authorB.email, PASSWORD, /\/author$/);
    await page.goto(`/author/papers/${draft.id}`);
    await expect(page.getByText('Failed to load manuscript')).toBeVisible();
    await expect(page.getByText(draft.title)).toHaveCount(0);
    await expect(page.getByText(/deliberately private abstract/)).toHaveCount(0);
    await expect(page.getByText(authorA.email)).toHaveCount(0);
  });

  test('an author’s list contains only their own manuscripts', async ({ page }) => {
    await loginAs(page, authorB.email, PASSWORD, /\/author$/);
    await page.goto('/author/papers');
    await expect(page.getByText('You have not submitted any manuscripts yet.')).toBeVisible();
    await expect(page.getByText(draft.title)).toHaveCount(0);

    await page.context().clearCookies();
    await loginAs(page, authorA.email, PASSWORD, /\/author$/);
    await page.goto('/author/papers');
    await expect(page.getByText(draft.title)).toBeVisible();
  });

  test('protected files cannot be fetched by a plain browser request', async ({ page }) => {
    const id = '00000000-0000-4000-8000-000000000000';
    const response = await page.request.get(`${API}/papers/${id}/versions/${id}/download`);
    expect(response.status()).toBe(401);
    expect(response.headers()['content-type']).toContain('application/json');
  });
});

test.describe('Backend authorization matrix — the API enforces roles, not the UI (Rule 16)', () => {
  const call = (method: string, path: string, actor?: Actor) =>
    api.fetch(`${API}${path}`, {
      method,
      headers: actor ? bearer(actor) : {},
      data: method === 'GET' ? undefined : {},
    });

  const adminOnly: Array<[string, string]> = [
    ['GET', '/admin/papers'],
    ['GET', '/admin/evaluators'],
    ['GET', '/admin/evaluators/invitations'],
    ['GET', '/admin/audit-logs'],
    ['GET', '/admin/analytics/overview'],
    ['POST', '/admin/evaluators/invite'],
    ['POST', '/admin/maintenance/run-reminders'],
  ];
  for (const [method, path] of adminOnly) {
    test(`${method} ${path}: 401 anonymous, 403 author, 403 evaluator`, async () => {
      expect((await call(method, path)).status()).toBe(401);
      expect((await call(method, path, authorA)).status()).toBe(403);
      expect((await call(method, path, evaluator)).status()).toBe(403);
    });
  }

  test('control: the same admin endpoints do work for an administrator', async () => {
    for (const path of ['/admin/papers', '/admin/audit-logs', '/admin/analytics/overview']) {
      expect((await call('GET', path, admin)).status(), path).toBe(200);
    }
  });

  const authorOnly: Array<[string, string]> = [
    ['GET', '/papers'],
    ['POST', '/papers'],
    ['GET', '/author/profile'],
  ];
  for (const [method, path] of authorOnly) {
    test(`${method} ${path}: 401 anonymous, 403 evaluator, 403 administrator`, async () => {
      expect((await call(method, path)).status()).toBe(401);
      expect((await call(method, path, evaluator)).status()).toBe(403);
      expect((await call(method, path, admin)).status()).toBe(403);
    });
  }

  for (const path of ['/evaluator/dashboard', '/evaluator/assignments']) {
    test(`GET ${path}: 401 anonymous, 403 author, 403 administrator`, async () => {
      expect((await call('GET', path)).status()).toBe(401);
      expect((await call('GET', path, authorA)).status()).toBe(403);
      expect((await call('GET', path, admin)).status()).toBe(403);
    });
  }

  test('ownership: another author can neither read, edit nor delete a draft', async () => {
    expect((await call('GET', `/papers/${draft.id}`, authorB)).status()).toBe(403);
    expect(
      (
        await api.patch(`${API}/papers/${draft.id}`, {
          headers: bearer(authorB),
          data: { title: 'Hijacked by someone else entirely' },
        })
      ).status(),
    ).toBe(403);
    expect((await call('DELETE', `/papers/${draft.id}`, authorB)).status()).toBe(403);
    // …while the owner still can
    expect((await call('GET', `/papers/${draft.id}`, authorA)).status()).toBe(200);
  });

  test('an unpublished manuscript is invisible in the public archive', async () => {
    const res = await api.get(`${API}/public/archive/papers/${draft.id}`);
    expect(res.status()).toBe(404);
    const listing = await (await api.get(`${API}/public/archive/papers`)).json();
    expect(JSON.stringify(listing)).not.toContain(draft.title);
  });

  test('a forged or tampered bearer token is rejected', async () => {
    const [header, payload] = authorA.accessToken.split('.');
    const forged = `${header}.${payload}.${'A'.repeat(43)}`;
    const res = await api.get(`${API}/papers`, { headers: { Authorization: `Bearer ${forged}` } });
    expect(res.status()).toBe(401);
  });
});
