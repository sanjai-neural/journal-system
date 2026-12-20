import { expect, test } from '@playwright/test';
import { newApi, registerVerifiedAuthor } from './helpers/api';
import { loginAs, PASSWORD } from './helpers/ui';

/**
 * Chunk 2 (docs/ui/REDESIGN_PROGRESS.md): the signed-in header packs a brand mark, nav, notification
 * bell, user info and three action buttons into one bar. At 1024-1280px — where the portal sidebar has
 * just appeared but the header hasn't gained its widest (xl) spacing — this used to wrap the brand onto a
 * third line or push the header into horizontal scroll. The sidebar's own Dashboard/Submissions/Archive
 * links also duplicated the header's nav at that width.
 */
test.describe('signed-in portal header at 1024-1280px', () => {
  for (const width of [1024, 1152, 1280]) {
    test(`fits without horizontal overflow or a 3-line brand at ${width}px`, async ({ page }) => {
      const api = await newApi();
      const author = {
        email: `ui-header-${width}@ui-screens-authors.example.test`,
        first: 'Header',
        last: 'Check',
      };
      await registerVerifiedAuthor(api, author);
      await api.dispose();

      await page.setViewportSize({ width, height: 900 });
      await loginAs(page, author.email, PASSWORD, /\/author$/, 'author');

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `header overflows by ${overflow}px at ${width}px`).toBeLessThanOrEqual(0);

      const brandLines = await page
        // the website's own brand (docs/ui/REDESIGN_PLAN.md decision #1), not the journal's own formal title
        .getByRole('link', { name: /Aasans Journal/ })
        .first()
        .evaluate((el) => {
          const spans = Array.from(el.querySelectorAll('span > span'));
          return spans.filter((s) => (s as HTMLElement).offsetParent !== null).length;
        });
      expect(brandLines, 'brand must render at most 2 visible lines').toBeLessThanOrEqual(2);
    });
  }
});
