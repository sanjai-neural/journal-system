import { expect, test } from '@playwright/test';
import { E2E } from '../../playwright.config';
import { loginAs } from './helpers/ui';

test.describe('Smoke: the stack boots and authentication works end to end', () => {
  test('home page renders and the public archive is reachable without signing in', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: /browse the archive/i }).first()).toBeVisible();
    await page.goto('/archive');
    await expect(page.getByRole('heading', { name: /journal archive/i })).toBeVisible();
  });

  test('the bootstrapped administrator can sign in through the UI (regression: API URL prefix)', async ({
    page,
  }) => {
    await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
    await expect(page.getByRole('heading', { name: /editorial management studio/i })).toBeVisible();
    await expect(page.getByText('No submissions yet')).toBeVisible();
  });

  test('rejects wrong credentials with a clear message', async ({ page }) => {
    await page.goto('/admin/login');
    await page.getByLabel('Email address').fill(E2E.adminEmail);
    await page.getByLabel(/^Password/).fill('Wrong-Password-123!');
    await page.getByRole('main').getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });
});
