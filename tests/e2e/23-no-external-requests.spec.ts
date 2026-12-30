import { expect, test } from '@playwright/test';

/**
 * Design foundation (docs/ui/REDESIGN_PROGRESS.md, chunk 1A): fonts are now self-hosted via @fontsource
 * instead of the Google Fonts CDN, so a visitor's browser should need nothing from an external host. Guards
 * against that regressing (fonts, analytics, any other third-party asset) on the pages a visitor sees before
 * signing in.
 */
const PUBLIC_PAGES = [
  '/',
  '/login',
  '/author/login',
  '/evaluator/login',
  '/admin/login',
  '/archive',
  '/become-an-evaluator',
  '/about',
  '/guidelines',
  '/contact',
  '/privacy',
];

for (const path of PUBLIC_PAGES) {
  test(`${path} makes no requests to an external host`, async ({ page }) => {
    const external: string[] = [];
    page.on('request', (request) => {
      const host = new URL(request.url()).hostname;
      if (host !== 'localhost' && host !== '127.0.0.1') external.push(request.url());
    });
    await page.goto(path);
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(external, `external requests on ${path}`).toEqual([]);
  });
}
