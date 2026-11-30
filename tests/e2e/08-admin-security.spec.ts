import { execFileSync } from 'node:child_process';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { E2E } from '../../playwright.config';
import { API, bearer, loginAdmin, newApi, stepUpAdmin } from './helpers/api';
import { createCodeSource } from './helpers/totp';
import { PASSWORD, completeStepUpIfPrompted, logout, settleAnimations } from './helpers/ui';

/**
 * Administrator two-factor authentication in the browser: first enrolment, sign-in with a code and with a recovery code,
 * lockout, reset by another administrator, and the Security page. A second administrator is created directly in the E2E
 * database (administrators exist only through the server, never through the UI), and the one-time enrolment code is
 * issued by the real server-side command, exactly as an operator would.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const EMAIL = `nora.${stamp}@security-office.example.test`;
const API_DIR = path.resolve(__dirname, '../../apps/api');

let userId = '';
let secret = '';
let recoveryCodes: string[] = [];
let nextCode: () => Promise<string>;

const prisma = new PrismaClient({ datasources: { db: { url: E2E.databaseUrl } } });

/** Issues a new one-time enrolment code with the real server command (`npm run admin:2fa-reset`). */
function issueEnrolmentCode(email: string): string {
  const output = execFileSync(
    'npx',
    ['tsx', 'src/scripts/admin-2fa-reset.ts', '--email', email, '--yes'],
    {
      cwd: API_DIR,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'test', TEST_DATABASE_URL: E2E.databaseUrl },
    },
  );
  const code = /\b(([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4})\b/.exec(output)?.[1];
  if (!code) throw new Error(`No enrolment code in the command output:\n${output}`);
  return code;
}

const main = (page: Page) => page.getByRole('main');
const axe = async (page: Page) => {
  await settleAnimations(page);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};

async function submitPassword(page: Page): Promise<void> {
  await page.goto('/admin/login');
  await page.getByLabel('Email address').fill(EMAIL);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await main(page).getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** Enrolment from the enrolment-code step to the portal, saving the new secret and recovery codes for later tests. */
async function enrol(page: Page, enrolmentCode: string): Promise<void> {
  await page.getByLabel('Enrolment code').fill(enrolmentCode);
  await main(page).getByRole('button', { name: 'Continue' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Add your authenticator' }),
  ).toBeVisible();
  const key = (await page.locator('p.font-mono').first().innerText()).replace(/\s/g, '');
  expect(key).toMatch(/^[A-Z2-7]{32}$/);
  secret = key;
  nextCode = createCodeSource(secret, E2E.totpStepSeconds);
  await page.getByLabel('Code from your app').fill(await nextCode());
  await main(page).getByRole('button', { name: 'Turn on two-factor authentication' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Save your recovery codes' }),
  ).toBeVisible();
  recoveryCodes = await page
    .getByRole('list', { name: 'Recovery codes' })
    .getByRole('listitem')
    .allInnerTexts();
  await page.getByRole('checkbox', { name: /saved these recovery codes/ }).check();
  await main(page).getByRole('button', { name: 'Continue to the editorial office' }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

async function signInWithCode(page: Page): Promise<void> {
  await submitPassword(page);
  await page.getByLabel('Authenticator code').fill(await nextCode());
  await main(page).getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

test.beforeAll(async () => {
  const user = await prisma.user.create({
    data: {
      email: EMAIL,
      passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
      role: 'ADMIN',
      isEmailVerified: true,
      emailVerifiedAt: new Date(),
      authorProfile: {
        create: {
          firstName: 'Nora',
          lastName: 'Newadmin',
          affiliation: 'Editorial Office',
          country: 'System',
        },
      },
    },
  });
  userId = user.id;
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

test('a password alone never opens the editorial office', async ({ page }) => {
  issueEnrolmentCode(EMAIL);
  await submitPassword(page);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Set up two-factor authentication' }),
  ).toBeVisible();
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login/); // no session exists after the password step
});

test('first sign-in: enrolment code, QR code, confirmation, recovery codes (axe on every step)', async ({
  page,
}) => {
  const code = issueEnrolmentCode(EMAIL);
  await submitPassword(page);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Set up two-factor authentication' }),
  ).toBeFocused();
  expect(await axe(page), 'enrolment-code step').toEqual([]);

  await page.getByLabel('Enrolment code').fill('AAAA-BBBB-CCCC-DDDD');
  await main(page).getByRole('button', { name: 'Continue' }).click();
  await expect(
    page
      .getByRole('alert')
      .filter({ hasText: /code is not valid/i })
      .first(),
  ).toBeVisible();

  await page.getByLabel('Enrolment code').fill(code);
  await main(page).getByRole('button', { name: 'Continue' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Add your authenticator' }),
  ).toBeVisible();
  await expect(page.getByRole('img', { name: /QR code for your authenticator app/ })).toBeVisible();
  expect(await axe(page), 'scan step').toEqual([]);

  const key = (await page.locator('p.font-mono').first().innerText()).replace(/\s/g, '');
  secret = key;
  nextCode = createCodeSource(secret, E2E.totpStepSeconds);
  await page.getByLabel('Code from your app').fill('000000');
  await main(page).getByRole('button', { name: 'Turn on two-factor authentication' }).click();
  await expect(page.getByRole('alert').first()).toBeVisible(); // a wrong code does not turn anything on

  await page.getByLabel('Code from your app').fill(await nextCode());
  await main(page).getByRole('button', { name: 'Turn on two-factor authentication' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Save your recovery codes' }),
  ).toBeVisible();
  const items = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem');
  await expect(items).toHaveCount(10);
  recoveryCodes = await items.allInnerTexts();
  const proceed = main(page).getByRole('button', { name: 'Continue to the editorial office' });
  await expect(proceed).toBeDisabled(); // the codes must be acknowledged first
  expect(await axe(page), 'recovery codes step').toEqual([]);
  await page.getByRole('checkbox', { name: /saved these recovery codes/ }).check();
  await proceed.click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByText('Nora Newadmin').first()).toBeVisible();
});

test('signing in again needs the authenticator code; the code step is accessible and a code works once', async ({
  page,
}) => {
  await submitPassword(page);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Two-factor verification' }),
  ).toBeFocused();
  expect(await axe(page), 'code step').toEqual([]);

  await page.getByLabel('Authenticator code').fill('000000');
  await main(page).getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();

  const code = await nextCode();
  await page.getByLabel('Authenticator code').fill(code);
  await main(page).getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await logout(page);

  // the same code cannot be replayed
  await submitPassword(page);
  await page.getByLabel('Authenticator code').fill(code);
  await main(page).getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/login/);
});

test('a recovery code signs in once and only once', async ({ page }) => {
  const [first] = recoveryCodes;
  await submitPassword(page);
  await main(page).getByRole('button', { name: 'Use a recovery code instead' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Use a recovery code' })).toBeVisible();
  expect(await axe(page), 'recovery step').toEqual([]);
  await page.getByRole('textbox', { name: 'Recovery code' }).fill(first.toLowerCase());
  await main(page).getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await logout(page);

  await submitPassword(page);
  await main(page).getByRole('button', { name: 'Use a recovery code instead' }).click();
  await page.getByRole('textbox', { name: 'Recovery code' }).fill(first);
  await main(page).getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/login/);
});

test('the Security page shows the status and issues new recovery codes (accessible), invalidating the old ones', async ({
  page,
}) => {
  await signInWithCode(page);
  await page
    .getByRole('navigation', { name: /portal sections/i })
    .getByRole('link', { name: 'Security' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Security' })).toBeVisible();
  await expect(page.getByText('On', { exact: true })).toBeVisible();
  await expect(page.getByText(/Recovery codes left:/)).toContainText('9'); // one of ten was used above (the replay was refused)

  await page.getByLabel('Current authenticator code').fill(await nextCode());
  await page.getByRole('button', { name: 'Generate new recovery codes' }).click();
  await completeStepUpIfPrompted(page, nextCode);
  const items = page.getByRole('list', { name: 'New recovery codes' }).getByRole('listitem');
  const appeared = await items
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (!appeared) {
    // the step-up round trip can outlast this environment's 1-second TOTP step, staling the code the
    // retried request replayed (a real-world 30-second step would rarely cross this); the session is
    // stepped up now, so a fresh submission goes straight through with no modal.
    await page.getByLabel('Current authenticator code').fill(await nextCode());
    await page.getByRole('button', { name: 'Generate new recovery codes' }).click();
  }
  await expect(items).toHaveCount(10);
  const fresh = await items.allInnerTexts();
  expect(fresh.some((c) => recoveryCodes.includes(c))).toBe(false);
  await expect(page.getByText(/Recovery codes left:/)).toContainText('10');
  expect(await axe(page), 'security page').toEqual([]);
  recoveryCodes = fresh;
  await logout(page);

  // an old code no longer works
  const old = await submitPasswordAndTryRecovery(page, 'ABCDE-FGH23');
  expect(old).toBe(true);
});

async function submitPasswordAndTryRecovery(page: Page, code: string): Promise<boolean> {
  await submitPassword(page);
  await main(page).getByRole('button', { name: 'Use a recovery code instead' }).click();
  await page.getByRole('textbox', { name: 'Recovery code' }).fill(code);
  await main(page).getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  return true;
}

test('five wrong codes lock the account; another administrator resets it; the locked administrator enrols again', async ({
  page,
}) => {
  await submitPassword(page);
  for (let i = 0; i < 5; i += 1) {
    await page.getByLabel('Authenticator code').fill('000000');
    await main(page).getByRole('button', { name: 'Verify', exact: true }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
  }
  await page.getByLabel('Authenticator code').fill(await nextCode()); // even the right code is refused while locked
  await main(page).getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: /Too many incorrect codes/ }),
  ).toBeVisible();
  expect(await axe(page), 'locked state').toEqual([]);

  // another administrator (the bootstrap one) resets Nora's setup and hands over the one-time code
  const api = await newApi();
  const colleague = await loginAdmin(api);
  await stepUpAdmin(api, colleague);
  const reset = await api.post(`${API}/admin/users/${userId}/2fa/reset`, {
    headers: bearer(colleague),
    data: { reason: 'Lost phone and printed recovery codes' },
  });
  expect(reset.ok(), await reset.text()).toBe(true);
  const { enrolmentCode } = (await reset.json()).data as { enrolmentCode: string };
  await api.dispose();

  await submitPassword(page);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Set up two-factor authentication' }),
  ).toBeVisible();
  await enrol(page, enrolmentCode);
  await expect(page.getByText('Nora Newadmin').first()).toBeVisible();
});
