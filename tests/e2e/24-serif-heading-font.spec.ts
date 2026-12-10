import { expect, test } from '@playwright/test';

/**
 * Chunk 2 (docs/ui/REDESIGN_PROGRESS.md): regression guard for the serif font bug — an unquoted, multi-word
 * font name in tailwind.config.js's fontFamily.serif is invalid CSS, so browsers silently drop the
 * declaration and every `font-serif` heading renders in the sans-serif fallback instead. The unit test
 * (apps/web/tests/tailwindFontFamily.test.ts) catches the source; this is the rendered-browser check.
 */
test('the home page h1 renders in Source Serif 4, and the font itself has loaded', async ({
  page,
}) => {
  await page.goto('/');
  const h1 = page.locator('h1').first();
  await expect(h1).toBeVisible();

  const { fontFamily, fontWeight } = await h1.evaluate((el) => {
    const style = getComputedStyle(el);
    return { fontFamily: style.fontFamily, fontWeight: style.fontWeight };
  });
  expect(fontFamily.startsWith('Source Serif 4') || fontFamily.startsWith('"Source Serif 4"')).toBe(
    true,
  );

  await page.evaluate(() => document.fonts.ready);
  const loaded = await page.evaluate(
    (weight) => document.fonts.check(`${weight} 16px "Source Serif 4"`),
    fontWeight,
  );
  expect(loaded).toBe(true);
});
