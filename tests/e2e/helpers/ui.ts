import { expect, type Page } from '@playwright/test';
import path from 'node:path';
import { E2E } from '../../../playwright.config';
import { adminCodes } from './totp-admin';

export const PASSWORD = 'Str0ng!Passw0rd#2026';
export const fixture = (name: string): string => path.join(E2E.fixturesDir, name);

/** The reviewer profile photo every invitation acceptance has to include. */
export const PHOTO = {
  name: 'photo.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  ),
};

export type Portal = 'author' | 'evaluator' | 'admin';

/** Signs in through the portal's own entry page (each role has its own: /author/login, /evaluator/login, /admin/login). */
export async function login(
  page: Page,
  email: string,
  password: string,
  portal: Portal = 'author',
): Promise<void> {
  await page.goto(`/${portal}/login`);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole('main').getByRole('button', { name: 'Sign in', exact: true }).click();
  if (portal === 'admin') {
    // The password only earns the second step; the bootstrap administrator is enrolled, so a code opens the session.
    // If the password step is refused instead (wrong account in a negative test) there is no second step to fill.
    const codeField = page.getByLabel('Authenticator code');
    await Promise.race([
      codeField.waitFor({ state: 'visible' }),
      page.getByRole('alert').first().waitFor({ state: 'visible' }),
    ]).catch(() => undefined);
    if (await codeField.isVisible()) {
      await codeField.fill(await adminCodes());
      await page.getByRole('main').getByRole('button', { name: 'Verify', exact: true }).click();
    }
  }
}

/** The portal whose landing page a test expects to reach (`/\/admin$/` → admin, `/\/evaluator$/` → evaluator). */
const portalOf = (expectedPath: RegExp): Portal =>
  expectedPath.source.includes('admin')
    ? 'admin'
    : expectedPath.source.includes('evaluator')
      ? 'evaluator'
      : 'author';

export async function loginAs(
  page: Page,
  email: string,
  password: string,
  expectedPath: RegExp,
  portal: Portal = portalOf(expectedPath),
): Promise<void> {
  await login(page, email, password, portal);
  await expect(page).toHaveURL(expectedPath);
}

const steppedUp = new WeakSet<Page>();

/**
 * Fills and submits the recent-2FA step-up modal if the preceding action triggered one (a sensitive admin
 * route refused with 403 STEP_UP_REQUIRED); otherwise a fast no-op. Once a page has stepped up, later calls
 * for that same page return immediately without even checking, since the step-up is good for five minutes.
 */
export async function completeStepUpIfPrompted(
  page: Page,
  codeSource: () => Promise<string> = adminCodes,
): Promise<void> {
  if (steppedUp.has(page)) return;
  const modal = page.getByRole('dialog', { name: 'Confirm your identity' });
  await modal.waitFor({ state: 'visible', timeout: 3000 }).catch(() => undefined);
  if (!(await modal.isVisible().catch(() => false))) return;
  await modal.getByLabel('Authenticator code').fill(await codeSource());
  await modal.getByRole('button', { name: 'Verify' }).click();
  await modal.waitFor({ state: 'hidden' });
  steppedUp.add(page);
}

export async function logout(page: Page): Promise<void> {
  // the account controls are behind the top bar's profile menu since stage 4 (the only
  // header button with aria-haspopup and no aria-label of its own, unlike notifications)
  await page.locator('header button[aria-haspopup="true"]:not([aria-label])').click();
  await page.getByRole('button', { name: /^sign out$/i }).click();
  await expect(page).toHaveURL(/\/login/);
}

/** Fills the text inputs of the shared profile form (register / accept invitation). */
export async function fillProfile(
  page: Page,
  data: {
    firstName: string;
    lastName: string;
    affiliation: string;
    country: string;
    email?: string;
    password: string;
  },
): Promise<void> {
  await page.locator('input[name="firstName"]').fill(data.firstName);
  await page.locator('input[name="lastName"]').fill(data.lastName);
  if (data.email) await page.locator('input[name="email"]').fill(data.email);
  await page.locator('input[name="affiliation"]').fill(data.affiliation);
  await page.locator('input[name="country"]').fill(data.country);
  await page.locator('input[name="password"]').fill(data.password);
  await page.locator('input[name="confirmPassword"]').fill(data.password);
}

/** Waits for CSS transitions and animations to finish, so axe measures settled colours rather than a mid-fade frame. */
export async function settleAnimations(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
  );
}

/**
 * Multi-journal support (AGENTS.md §3.6, chunk 4): a journal submission's "Paper position" step requires
 * choosing a subject area, but a fresh default journal starts with none — an admin must create at least
 * one before any author can submit. Through the real admin UI; idempotent (skips if already present), so
 * every spec that needs this can call it in its own setup without caring whether another spec already did.
 */
export async function ensureJournalSubjectCategory(
  admin: Page,
  categoryName = 'Computer Science',
): Promise<void> {
  await admin.goto('/admin/journals');
  // The default journal: the only row on a fresh database, and always first (alphabetical by name).
  await admin.getByRole('table').getByRole('link').first().click();
  await admin.getByRole('heading', { name: 'Subject categories' }).waitFor();
  if (await admin.getByText(categoryName, { exact: true }).count()) return;
  await admin.getByRole('button', { name: 'Add category' }).click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByLabel(/^Name/).fill(categoryName);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await admin.getByText(categoryName, { exact: true }).waitFor();
}
