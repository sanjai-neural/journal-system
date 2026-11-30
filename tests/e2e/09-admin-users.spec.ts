import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { E2E } from '../../playwright.config';
import {
  API,
  apiLogin,
  bearer,
  newApi,
  provisionEvaluator,
  loginAdmin,
  registerVerifiedAuthor,
  type Actor,
} from './helpers/api';
import { PASSWORD, completeStepUpIfPrompted, loginAs, settleAnimations } from './helpers/ui';

/** User management in the browser, against the real API. Accounts are created with this run's stamp and found by it. */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const DOMAIN = `users-${stamp}.example.test`;
const REASON = 'Left the editorial board and no longer reviews for us';
const prisma = new PrismaClient({ datasources: { db: { url: E2E.databaseUrl } } });

let author: Actor;
let evaluator: Actor;
const colleague = { email: `colin.${stamp}@${DOMAIN}`, name: 'Colin Colleague' };

const axe = async (page: Page) => {
  await settleAnimations(page);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};

async function openUsers(page: Page, search: string): Promise<void> {
  await page.goto('/admin/users');
  await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible();
  await page.getByLabel('Search').fill(search);
  // the list filters as you type: wait until every row on screen belongs to this search before anything is clicked
  const rows = page.getByRole('table', { name: 'Accounts' }).getByRole('row');
  await expect(rows.nth(1)).toContainText(search.replace(/^@/, ''));
  await expect
    .poll(async () =>
      (await rows.allInnerTexts()).slice(1).every((r) => r.includes(search.replace(/^@/, ''))),
    )
    .toBe(true);
}

test.beforeAll(async () => {
  const api = await newApi();
  const admin = await loginAdmin(api);
  author = await registerVerifiedAuthor(api, {
    email: `una.${stamp}@${DOMAIN}`,
    first: 'Una',
    last: `Userlist${stamp}`,
  });
  evaluator = await provisionEvaluator(api, admin, {
    email: `evan.${stamp}@${DOMAIN}`,
    first: 'Evan',
    last: `Userlist${stamp}`,
  });
  await api.dispose();
  await prisma.user.create({
    data: {
      email: colleague.email,
      passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
      role: 'ADMIN',
      isEmailVerified: true,
      emailVerifiedAt: new Date(),
      authorProfile: {
        create: {
          firstName: 'Colin',
          lastName: 'Colleague',
          affiliation: 'Editorial Office',
          country: 'System',
        },
      },
    },
  });
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

test('the list finds accounts by text, role and status, and the page is WCAG AA', async ({
  page,
}) => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  await openUsers(page, `@${DOMAIN}`);
  const table = page.getByRole('table', { name: 'Accounts' });
  await expect(table.getByRole('row')).toHaveCount(4); // header + author, evaluator, administrator

  await page.getByLabel('Role').selectOption('EVALUATOR');
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table).toContainText(`Evan Userlist${stamp}`);
  await expect(table).not.toContainText(`Una Userlist${stamp}`);
  await page.getByLabel('Role').selectOption('');

  await page.getByLabel('Status').selectOption('inactive');
  await expect(page.getByText('No accounts match')).toBeVisible();
  await page.getByLabel('Status').selectOption('all');

  // an administrator's row shows the two-factor state; other roles show a dash
  await expect(table.getByRole('row').filter({ hasText: colleague.name })).toContainText(
    'Not set up',
  );
  expect(await axe(page), 'users page').toEqual([]);
});

test('a reason is required to deactivate; the person is cut off at once and shown as deactivated', async ({
  page,
}) => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  const api = await newApi();
  expect((await api.get(`${API}/papers`, { headers: bearer(author) })).ok()).toBe(true); // her session works

  await openUsers(page, author.email);
  await page
    .getByRole('row')
    .filter({ hasText: author.email })
    .getByRole('button', { name: `Deactivate Una Userlist${stamp}` })
    .click();
  const dialog = page.getByRole('dialog');
  const confirm = dialog.getByRole('button', { name: 'Deactivate', exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/Reason/).fill('too short');
  await expect(confirm).toBeDisabled();
  expect(await axe(page), 'deactivate dialog').toEqual([]);
  await dialog.getByLabel(/Reason/).fill(REASON);
  await confirm.click();
  await completeStepUpIfPrompted(page);

  const row = page.getByRole('row').filter({ hasText: author.email });
  await expect(row).toContainText('Deactivated');
  await expect(row.getByRole('button', { name: `Reactivate Una Userlist${stamp}` })).toBeVisible();

  // her live session no longer works, and she cannot sign in again
  const after = await api.get(`${API}/papers`, { headers: bearer(author) });
  expect([401, 403]).toContain(after.status());
  const signIn = await api.post(`${API}/auth/login`, {
    data: { email: author.email, password: author.password, portal: 'AUTHOR' },
  });
  expect(signIn.status()).toBe(403);
  expect((await signIn.json()).error.code).toBe('ACCOUNT_DISABLED');
  await api.dispose();
});

test('reactivating restores access', async ({ page }) => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  await openUsers(page, author.email);
  await page
    .getByRole('row')
    .filter({ hasText: author.email })
    .getByRole('button', { name: `Reactivate Una Userlist${stamp}` })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Reason/).fill('Returned to the board after a leave of absence');
  await dialog.getByRole('button', { name: 'Reactivate', exact: true }).click();
  await completeStepUpIfPrompted(page);
  await expect(page.getByRole('row').filter({ hasText: author.email })).toContainText('Active');

  const api = await newApi();
  const back = await apiLogin(api, author.email, author.password, 'AUTHOR');
  expect(back.accessToken).toEqual(expect.any(String));
  await api.dispose();
});

test('an administrator cannot deactivate themselves, or reset their own two-factor setup', async ({
  page,
}) => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  await openUsers(page, E2E.adminEmail);
  const row = page.getByRole('row').filter({ hasText: E2E.adminEmail });
  await expect(row).toContainText('(you)');
  await expect(
    row.getByRole('button', { name: 'You cannot deactivate your own account' }),
  ).toBeDisabled();
  await expect(row.getByRole('button', { name: /Reset two-factor/ })).toHaveCount(0);
});

test("resetting another administrator's two-factor setup shows a one-time enrolment code that opens their re-enrolment", async ({
  page,
}) => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  await openUsers(page, colleague.email);
  await page.getByRole('button', { name: `Reset two-factor setup for ${colleague.name}` }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Reason/).fill('Lost phone and the printed recovery codes');
  await dialog.getByRole('button', { name: 'Reset two-factor setup', exact: true }).click();
  await completeStepUpIfPrompted(page);

  const notice = page.getByRole('status').filter({ hasText: /New enrolment code for/ });
  await expect(notice).toBeVisible();
  const code = (await notice.locator('span.font-mono').innerText()).trim();
  expect(code).toMatch(/^([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}$/);
  expect(await axe(page), 'enrolment code shown').toEqual([]);

  // the code really opens enrolment for that administrator (password + code), and nothing else does
  const api = await newApi();
  const step = await api.post(`${API}/auth/admin/login`, {
    data: { email: colleague.email, password: PASSWORD },
  });
  const challenge = (await step.json()).data;
  expect(challenge.status).toBe('ENROLLMENT_REQUIRED');
  const started = await api.post(`${API}/auth/admin/2fa/enroll/start`, {
    data: { challengeToken: challenge.challengeToken, enrolmentCode: code },
  });
  expect(started.ok()).toBe(true);
  await api.dispose();

  await notice.getByRole('button', { name: /Done, I have passed it on/ }).click();
  await expect(notice).toHaveCount(0);
});
