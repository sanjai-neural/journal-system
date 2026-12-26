import { expect, test } from '@playwright/test';
import { newApi, registerVerifiedAuthor } from './helpers/api';
import { loginAs } from './helpers/ui';

/** Leaving a page while its session refresh is in flight must not sign the user out. */
test('a refresh whose answer never arrived does not sign the user out', async ({
  page,
  context,
}) => {
  const api = await newApi();
  const author = await registerVerifiedAuthor(api, {
    email: `refresh.${Date.now().toString(36)}@refresh-e2e.example.test`,
    first: 'Rita',
    last: 'Reload',
  });
  await api.dispose();
  await loginAs(page, author.email, author.password, /\/author$/);
  const beforeRefresh = await context.cookies(`${new URL(page.url()).origin}/api/v1/auth`);
  expect(beforeRefresh).toHaveLength(1);

  // The page load rotates the token on the server; putting the old cookie back is the lost answer.
  const rotated = page.waitForResponse((r) => r.url().endsWith('/auth/refresh') && r.ok());
  await page.reload();
  await rotated;
  await context.addCookies(beforeRefresh);

  const retried = page.waitForResponse((r) => r.url().endsWith('/auth/refresh'));
  await page.reload();
  expect((await retried).status()).toBe(200);
  await expect(page).not.toHaveURL(/login/);
});
