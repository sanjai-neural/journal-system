import { expect, test } from '@playwright/test';
import { newApi, registerVerifiedAuthor } from './helpers/api';
import { loginAs, PASSWORD } from './helpers/ui';

/**
 * docs/ui/REDESIGN_PLAN.md stage 4: the signed-in shell is a persistent navy sidebar (its own brand mark)
 * plus a slim top bar (current section, notifications, profile menu). This guards the handover width
 * (1024-1280px), where the sidebar has just appeared, against sideways scrolling or a three-line brand.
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
