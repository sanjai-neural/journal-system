import { expect, type Page } from '@playwright/test';
import path from 'node:path';
import { E2E } from '../../../playwright.config';

export const PASSWORD = 'Str0ng!Passw0rd#2026';
export const fixture = (name: string): string => path.join(E2E.fixturesDir, name);

export async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: /sign in to portal/i }).click();
}

export async function loginAs(
  page: Page,
  email: string,
  password: string,
  expectedPath: RegExp,
): Promise<void> {
  await login(page, email, password);
  await expect(page).toHaveURL(expectedPath);
}

export async function logout(page: Page): Promise<void> {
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
