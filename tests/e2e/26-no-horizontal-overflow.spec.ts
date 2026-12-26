import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import { newApi, registerVerifiedAuthor } from './helpers/api';
import { loginAs, PASSWORD } from './helpers/ui';

/**
 * Permanent regression gate (docs/ui/REDESIGN_PLAN.md stage 2): no finished page may scroll sideways at
 * 360/768/1280px (docs/ui/UI_UX_AUDIT.md §6 found 10 of 47 that did; this covers a representative subset,
 * not all 47). `KNOWN_FLAKY` held one combination (the old signed-in header at 768px) until stage 4
 * replaced that header with the sidebar + top bar shell, which fixed it; the set stays here, empty, as
 * the place a future flaky combination would be logged instead of asserted. By stage 8 it must stay empty.
 */
const PAGES = [
  { name: 'home', path: '/' },
  { name: 'archive', path: '/archive' },
  { name: 'guidelines', path: '/guidelines' },
  { name: 'author', path: '/author' },
  { name: 'author-submit-journal', path: '/author/submit/journal' },
  { name: 'author-submit-conference', path: '/author/submit/conference' },
  { name: 'admin', path: '/admin' },
  { name: 'admin-users', path: '/admin/users' },
] as const;

const WIDTHS = [360, 768, 1280] as const;

const KNOWN_FLAKY = new Set<string>();

async function overflowAt(page: Page, width: number): Promise<number> {
  await page.setViewportSize({ width, height: 900 });
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test.describe('no page scrolls sideways at 360/768/1280px', () => {
  test('public and signed-in pages', async ({ page }) => {
    const api = await newApi();
    const author = {
      email: 'ui-overflow@ui-screens-authors.example.test',
      first: 'Over',
      last: 'Flow',
    };
    await registerVerifiedAuthor(api, author);
    await api.dispose();

    let signedInAs: 'author' | 'admin' | null = null;
    for (const { name, path } of PAGES) {
      if (path.startsWith('/author') && signedInAs !== 'author') {
        if (signedInAs) await page.context().clearCookies();
        await loginAs(page, author.email, PASSWORD, /\/author$/, 'author');
        signedInAs = 'author';
      } else if (path.startsWith('/admin') && signedInAs !== 'admin') {
        if (signedInAs) await page.context().clearCookies();
        await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
        signedInAs = 'admin';
      }
      await page.goto(path);
      await page.waitForLoadState('networkidle'); // the content, not its loading placeholder
      for (const width of WIDTHS) {
        const overflow = await overflowAt(page, width);
        const key = `${name}@${width}`;
        if (KNOWN_FLAKY.has(key)) {
          // eslint-disable-next-line no-console
          if (overflow > 0)
            console.warn(`known flaky overflow reproduced: ${key} by ${overflow}px`);
        } else {
          expect(overflow, `${key} overflows by ${overflow}px`).toBeLessThanOrEqual(0);
        }
      }
    }
  });
});
