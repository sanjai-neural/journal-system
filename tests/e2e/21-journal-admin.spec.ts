import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import { completeStepUpIfPrompted, loginAs, settleAnimations } from './helpers/ui';

/**
 * Admin journal builder (chunk 3) end to end: an admin creates a second journal, adds a subject category,
 * edits its details, archives it (step-up required), and the public pages + admin queue filter reflect
 * each step.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const slug = `e2e-journal-${stamp}`;
const shortName = `EJ${stamp
  .slice(-3)
  .toUpperCase()
  .replace(/[^A-Z0-9]/g, 'X')}`;
const journalName = `End-to-End Test Journal ${stamp}`;
const categoryName = `Test Category ${stamp}`;

const axe = async (target: Page): Promise<string[]> => {
  await settleAnimations(target);
  const { violations } = await new AxeBuilder({ page: target }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};

let page: Page;
let visitor: Page;
let journalId: string;

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  visitor = await (await browser.newContext()).newPage();
});

test.afterAll(async () => {
  await page.close();
  await visitor.close();
});

test('admin signs in and opens the Journals page', async () => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  await page.goto('/admin/journals');
  await expect(page.getByRole('heading', { name: 'Journals', exact: true })).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

test('creates a second journal', async () => {
  await page.getByRole('button', { name: 'New journal' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/^Name/).fill(journalName);
  await dialog.getByLabel(/^Short name/).fill(shortName);
  await dialog.getByLabel(/^URL slug/).fill(slug);
  expect(await axe(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/admin\/journals\/[0-9a-f-]+$/);
  await expect(page.getByText('ACTIVE', { exact: true })).toBeVisible();
  journalId = page.url().split('/').pop()!;
});

test('adds a subject category', async () => {
  await page.getByRole('button', { name: 'Add category' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Name/).fill(categoryName);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByText(categoryName)).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

test('edits the journal details', async () => {
  const form = page.getByRole('form', { name: 'Journal details' });
  await form.getByLabel(/^Publisher/).fill('End-to-End University Press');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Journal details saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(/^Publisher/)).toHaveValue('End-to-End University Press');
});

test('archives the journal, prompting a step-up', async () => {
  await page.getByRole('button', { name: 'Archive' }).click();
  await completeStepUpIfPrompted(page);
  await expect(page.getByText('ARCHIVED', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reactivate' })).toBeVisible();
});

test('public: /journals lists it under "Archived journals", still browsable', async () => {
  await visitor.goto('/journals');
  await expect(visitor.getByRole('heading', { name: 'Journals', exact: true })).toBeVisible();
  await expect(visitor.getByText('Archived journals')).toBeVisible();
  const card = visitor.getByText(journalName);
  await expect(card).toBeVisible();
  expect(await axe(visitor)).toEqual([]);
  await card.click();
  await expect(visitor).toHaveURL(new RegExp(`/journals/${slug}/archive$`));
  expect(await axe(visitor)).toEqual([]);
});

test('admin queue: the journal filter shows up once a second journal exists, and filters the list', async () => {
  await page.goto('/admin/papers/all');
  await expect(page.getByRole('heading', { name: 'All papers', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'More filters' }).click(); // advanced fields start hidden
  const filter = page.getByLabel('Journal');
  await expect(filter).toBeVisible();
  await filter.selectOption({ label: journalName });
  await expect(page.getByText('No submissions match these filters')).toBeVisible();
  await filter.selectOption({ label: 'Every journal' });
  expect(await axe(page)).toEqual([]);
});
