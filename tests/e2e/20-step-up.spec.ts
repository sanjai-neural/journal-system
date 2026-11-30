import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import { newApi, registerVerifiedAuthor, type Actor } from './helpers/api';
import { adminCodes } from './helpers/totp-admin';
import { loginAs, settleAnimations } from './helpers/ui';

/**
 * The recent-2FA step-up prompt itself, driven through a real sensitive action (deactivating a user) in the
 * browser: the modal's appearance and accessibility, a wrong code, cancelling, and the full prompt-then-retry
 * round trip that lets the original action complete transparently once verified.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
let author: Actor;
let page: Page;

const axe = async (target: Page) => {
  // the action that opened the step-up modal is itself still suspended underneath (its own button shows an
  // infinite CSS spinner while awaiting the prompt), so settleAnimations's wait for every animation to
  // finish would hang forever; cap it instead of skipping it, so an ordinary settled transition still waits.
  await Promise.race([
    settleAnimations(target),
    new Promise((resolve) => setTimeout(resolve, 500)),
  ]);
  const { violations } = await new AxeBuilder({ page: target }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};

const openUsers = async (search: string): Promise<void> => {
  await page.goto('/admin/users');
  await page.getByLabel('Search').fill(search);
  const rows = page.getByRole('table', { name: 'Accounts' }).getByRole('row');
  await expect
    .poll(async () => (await rows.allInnerTexts()).slice(1).every((r) => r.includes(search)))
    .toBe(true);
};

const triggerDeactivate = async (): Promise<void> => {
  await page
    .getByRole('row')
    .filter({ hasText: author.email })
    .getByRole('button', { name: /^Deactivate/ })
    .click();
  const confirmDialog = page.getByRole('dialog', { name: /Deactivate/ });
  await confirmDialog.getByLabel(/Reason/).fill('Left the editorial board and no longer reviews');
  await confirmDialog.getByRole('button', { name: 'Deactivate', exact: true }).click();
};

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  const api = await newApi();
  author = await registerVerifiedAuthor(api, {
    email: `step-up.${stamp}@step-up-e2e.example.test`,
    first: 'Stella',
    last: `Stepup${stamp}`,
  });
  await api.dispose();
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
});

test.afterAll(async () => {
  await page.close();
});

test('a sensitive action refused without a recent step-up opens an accessible prompt', async () => {
  await openUsers(author.email);
  await triggerDeactivate();

  const modal = page.getByRole('dialog', { name: 'Confirm your identity' });
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('needs a fresh authenticator code');
  const codeField = modal.getByLabel('Authenticator code');
  await expect(codeField).toBeFocused();
  await expect(codeField).toHaveAttribute('inputmode', 'numeric');
  expect(await axe(page), 'step-up modal').toEqual([]);

  // the deactivation has not happened: the gate ran before the controller, with no side effect
  const row = page.getByRole('row').filter({ hasText: author.email });
  await expect(row).not.toContainText('Deactivated');
});

test('a wrong code is announced and leaves the prompt open, with no retry', async () => {
  const modal = page.getByRole('dialog', { name: 'Confirm your identity' });
  await modal.getByLabel('Authenticator code').fill('000000');
  await modal.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /not valid/i })).toBeVisible();
  await expect(modal).toBeVisible(); // still open: the admin can try again

  const row = page.getByRole('row').filter({ hasText: author.email });
  await expect(row).not.toContainText('Deactivated');
});

test('cancelling leaves the original action refused, nothing retried', async () => {
  const modal = page.getByRole('dialog', { name: 'Confirm your identity' });
  await modal.getByRole('button', { name: 'Cancel' }).click();
  await expect(modal).not.toBeVisible();

  const row = page.getByRole('row').filter({ hasText: author.email });
  await expect(row).not.toContainText('Deactivated');
});

test('a correct code verifies once and the original action is retried and completes', async () => {
  await triggerDeactivate(); // the gate fires again: cancelling earlier did not leave a stale step-up

  const modal = page.getByRole('dialog', { name: 'Confirm your identity' });
  await expect(modal).toBeVisible();
  await modal.getByLabel('Authenticator code').fill(await adminCodes());
  await modal.getByRole('button', { name: 'Verify' }).click();
  await expect(modal).not.toBeVisible();

  const row = page.getByRole('row').filter({ hasText: author.email });
  await expect(row).toContainText('Deactivated');
});

test('a later sensitive action in the same session is admitted without prompting again', async () => {
  // reactivate first (not itself gated) so the still-gated "deactivate" can be exercised a second time
  await page.goto('/admin/users');
  await page.getByLabel('Search').fill(author.email);
  await page
    .getByRole('row')
    .filter({ hasText: author.email })
    .getByRole('button', { name: /^Reactivate/ })
    .click();
  const reactivateDialog = page.getByRole('dialog', { name: /Reactivate/ });
  await reactivateDialog.getByLabel(/Reason/).fill('Returned to the board after leave');
  await reactivateDialog.getByRole('button', { name: 'Reactivate', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: author.email })).not.toContainText(
    'Deactivated',
  );

  await triggerDeactivate(); // gated, but the session stepped up less than five minutes ago
  await expect(page.getByRole('dialog', { name: 'Confirm your identity' })).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: author.email })).toContainText(
    'Deactivated',
  );
});
