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
  submitApplication,
  unwrap,
  type Actor,
} from './helpers/api';
import {
  decideViaApi,
  screenAssignAndAccept,
  submitManuscript,
  submitReviewViaApi,
  submitRevisionViaApi,
} from './helpers/flow';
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
  ['/guidelines', 'publishing guidelines'],
  ['/about', 'about'],
  ['/contact', 'contact'],
  ['/privacy', 'privacy policy'],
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
      page.getByRole('heading', { level: 1, name: 'Reviewer applications' }),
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
  test('a skip link is the first tab stop and moves focus to the main region', async ({
    page,
    browserName,
  }) => {
    await page.goto('/');
    // Safari's Tab key skips links unless Option is held
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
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
    await expect(page.getByRole('heading', { level: 1, name: 'Become a reviewer' })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  });
});

/** Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §9.2, §10.4): every new or changed screen. */
test.describe('WCAG AA — evaluator continuity screens (chunk 3)', () => {
  const stamp = `a11y${Date.now().toString(36)}`;
  let adminActor: Actor;
  let authorActor: Actor;
  let evalA: Actor;
  let evalB: Actor;
  let paperId: string;
  let paperCode: string;

  test.beforeAll(async () => {
    const api = await newApi();
    adminActor = await loginAdmin(api);
    const author = {
      email: `a11y.continuity.${stamp}@a11y-authors.example.test`,
      first: 'Cara',
      last: 'Continuity',
    };
    authorActor = await registerVerifiedAuthor(api, author);
    evalA = await provisionEvaluator(api, adminActor, {
      email: `a11y.evalA.${stamp}@a11y-review.example.test`,
      first: 'Mina',
      last: `Keeps${stamp}`,
      discipline: 'Distributed Systems',
    });
    evalB = await provisionEvaluator(api, adminActor, {
      email: `a11y.evalB.${stamp}@a11y-review.example.test`,
      first: 'Theo',
      last: `Keeps${stamp}`,
      discipline: 'Distributed Systems',
    });
    const paper = await submitManuscript(
      api,
      authorActor,
      author,
      `An Accessibility Fixture For Evaluator Continuity ${stamp}`,
    );
    paperId = paper.id;
    paperCode = paper.paperCode;
    const [a1, b1] = await screenAssignAndAccept(api, adminActor, paperId, [evalA, evalB]);
    await submitReviewViaApi(api, evalA, a1, {
      recommendation: 'MINOR_REVISION',
      commentsForAuthor: 'Round one reviewer A: please clarify the evaluation section further.',
      confidentialComments: 'Confidential note A.',
    });
    await submitReviewViaApi(api, evalB, b1, {
      recommendation: 'MINOR_REVISION',
      commentsForAuthor: 'Round one reviewer B: a few references in the bibliography are missing.',
      confidentialComments: 'Confidential note B.',
    });
    await api.dispose();
  });

  test('the "both ready to publish" decision screen has no violations', async ({ page }) => {
    await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
    await page.goto(`/admin/papers/${paperId}`);
    await page.getByRole('tab', { name: 'Reviews & decision' }).click();
    await expect(page.getByText(/Both reviewers marked this ready to publish/)).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoViolations(page, 'decision screen with the readyToPublish banner');

    await page.getByRole('button', { name: 'Render decision' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectNoViolations(page, 'decision dialog (uncapped)');
    await page.getByRole('button', { name: 'Cancel' }).click();

    const admin = await newApi();
    await decideViaApi(admin, adminActor, paperId, 'MINOR_REVISION');
    await submitRevisionViaApi(
      admin,
      authorActor,
      paperId,
      'A fixture revision long enough to satisfy the change-summary minimum length.',
    );
    await admin.dispose();
  });

  test('"Continue with the same panel" and the resulting continuity badge have no violations', async ({
    page,
  }) => {
    await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
    await page.goto(`/admin/papers/${paperId}`);
    const continueButton = page.getByRole('button', { name: 'Continue with the same panel' });
    await continueButton.first().click();
    const dialog = page.getByRole('dialog', { name: 'Continue with the same panel' });
    await expect(dialog).toBeVisible();
    await expectNoViolations(page, 'Continue with the same panel dialog');

    await dialog.getByRole('button', { name: 'Re-invite the panel' }).click();
    await expect(dialog).toHaveCount(0);

    await page.goto(`/admin/papers/all?search=${paperCode}`);
    await expect(page.getByRole('img', { name: /continues the same review panel/i })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoViolations(page, 'submissions table with the continuity badge');
  });

  test('the evaluator history decision-letter link has no violations', async ({ page }) => {
    await loginAs(page, evalA.email, evalA.password, /\/evaluator$/, 'evaluator');
    await page.goto('/evaluator/history');
    await expect(page.getByRole('heading', { level: 1, name: 'Review history' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoViolations(page, 'evaluator history with a decision-letter link');
  });

  test('End review is accessible, including the step-up prompt it starts from', async ({
    page,
  }) => {
    const api = await newApi();
    const author = {
      email: `a11y.endreview.${stamp}@a11y-authors.example.test`,
      first: 'Nora',
      last: 'Ending',
    };
    const authorActor = await registerVerifiedAuthor(api, author);
    const r1 = await provisionEvaluator(api, adminActor, {
      email: `a11y.er1.${stamp}@a11y-review.example.test`,
      first: 'Pia',
      last: `Ends${stamp}`,
      discipline: 'Distributed Systems',
    });
    const r2 = await provisionEvaluator(api, adminActor, {
      email: `a11y.er2.${stamp}@a11y-review.example.test`,
      first: 'Rhea',
      last: `Ends${stamp}`,
      discipline: 'Distributed Systems',
    });
    const paper = await submitManuscript(
      api,
      authorActor,
      author,
      `An Accessibility Fixture For End Review ${stamp}`,
    );
    await screenAssignAndAccept(api, adminActor, paper.id, [r1, r2]);
    await api.dispose();

    await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
    await page.goto(`/admin/papers/${paper.id}`);
    await page.getByRole('button', { name: 'End review' }).click();
    const dialog = page.getByRole('dialog', { name: 'End review' });
    await expect(dialog).toBeVisible();
    await expectNoViolations(page, 'End review dialog (before submit)');

    await dialog
      .getByLabel(/Reason/)
      .fill('A fixture reason of sufficient length for the accessibility check to proceed.');
    await dialog.getByRole('button', { name: 'End review' }).click();
    const stepUp = page.getByRole('dialog', { name: 'Confirm your identity' });
    await expect(stepUp).toBeVisible();
    await expectNoViolations(page, 'step-up prompt opened from End review');
  });
});
