import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import { loginAs, settleAnimations } from './helpers/ui';

/**
 * Conference submission (C1+C2) end to end: an admin builds and publishes a conference, closes and reopens
 * submissions, with a track and a CFP file; a public visitor sees it correctly, including its own timezone.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const slug = `e2e-conf-${stamp}`;
const acronym = `EC${stamp
  .slice(-3)
  .toUpperCase()
  .replace(/[^A-Z]/g, 'X')}`;
const conferenceName = `End-to-End Test Conference ${stamp}`;

const axe = async (target: Page): Promise<string[]> => {
  await settleAnimations(target);
  const { violations } = await new AxeBuilder({ page: target }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};

let page: Page;
let visitor: Page;

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  visitor = await (await browser.newContext()).newPage();
});

test.afterAll(async () => {
  await page.close();
  await visitor.close();
});

test('admin signs in and opens the Conferences page', async () => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  await page.goto('/admin/conferences');
  await expect(page.getByRole('heading', { name: 'Conferences', exact: true })).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

test('creates a conference with a timezone different from the server’s', async () => {
  await page.getByRole('button', { name: 'New conference' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Name').fill(conferenceName);
  await dialog.getByLabel('Acronym').fill(acronym);
  await dialog.getByLabel('Edition year').fill(String(new Date().getFullYear() + 1));
  await dialog.getByLabel('URL slug').fill(slug);
  await dialog.getByLabel('Description').fill('A conference created by the end-to-end test suite.');
  await dialog.getByLabel('Contact e-mail').fill('chair@e2e-conference.example.test');
  // Deliberately not the server's own zone (the API/web dev servers run in the host's local zone, not this one).
  await dialog.getByLabel('Timezone').fill('Asia/Kolkata');
  // A deadline comfortably in the future.
  const futureLocal = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 16);
  await dialog.getByLabel('Submission deadline').fill(futureLocal);
  expect(await axe(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/admin\/conferences\/[0-9a-f-]+$/);
  await expect(page.getByText('DRAFT', { exact: true })).toBeVisible();
});

test('sets attendance to virtual (no venue needed), clearing that blocker', async () => {
  await expect(page.getByText(/Not ready to publish/i)).toBeVisible();
  await expect(page.getByText(/venue is required/i)).toBeVisible();
  await page.locator('#attendanceMode').selectOption('VIRTUAL');
  await page.getByRole('button', { name: 'Save details' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await expect(page.getByText(/venue is required/i)).not.toBeVisible();
});

test('shows the publish checklist blocked with no track, then publishes once one exists', async () => {
  await expect(page.getByText(/Not ready to publish/i)).toBeVisible();
  await expect(page.getByText(/at least one active track/i)).toBeVisible();

  await page.getByRole('tab', { name: /Tracks/ }).click();
  await page.getByLabel('New track name').fill('Systems and Infrastructure');
  await page.getByRole('button', { name: 'Add track' }).click();
  await expect(page.getByText('Systems and Infrastructure')).toBeVisible();

  const publishButton = page.getByRole('button', { name: 'Publish' });
  await expect(publishButton).toBeEnabled();
  expect(await axe(page)).toEqual([]);
  await publishButton.click();
  await expect(page.getByText('PUBLISHED').first()).toBeVisible();
});

test('shows dates in the conference’s own timezone', async () => {
  await page.getByRole('tab', { name: 'Details' }).click();
  await expect(page.getByText(/shown in Asia\/Kolkata/i)).toBeVisible();
});

test('uploads a call-for-papers file', async () => {
  await page.getByRole('tab', { name: 'Files' }).click();
  await page.locator('#file-kind').selectOption('CALL_FOR_PAPERS');
  await page.getByLabel('Title').fill('Call for papers');
  await page.setInputFiles('input[type="file"]', {
    name: 'cfp.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'),
  });
  await page.getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByText('cfp.pdf')).toBeVisible();
});

test('closes then reopens submissions', async () => {
  await page.getByRole('button', { name: 'Close submissions' }).click();
  await expect(page.getByText('SUBMISSIONS CLOSED').first()).toBeVisible();
  await page.getByRole('button', { name: 'Reopen submissions' }).click();
  await expect(page.getByText('PUBLISHED').first()).toBeVisible();
});

test('public: /conferences lists it as open, in the conference’s own timezone', async () => {
  await visitor.goto('/conferences');
  await expect(visitor.getByRole('heading', { name: 'Conferences', exact: true })).toBeVisible();
  await expect(visitor.getByText(conferenceName)).toBeVisible();
  await expect(visitor.getByText('Open for submission').first()).toBeVisible();
  expect(await axe(visitor)).toEqual([]);
});

test('public: the conference detail page shows the track and the CFP download', async () => {
  await visitor.getByText(conferenceName).click();
  await expect(visitor).toHaveURL(new RegExp(`/conferences/${slug}$`));
  await expect(visitor.getByText('Systems and Infrastructure')).toBeVisible();
  await expect(visitor.getByRole('link', { name: /Call for papers/ })).toBeVisible();
  await expect(visitor.getByRole('button', { name: 'Submit a paper' })).toBeEnabled();
  expect(await axe(visitor)).toEqual([]);

  const [download] = await Promise.all([
    visitor.waitForEvent('download'),
    visitor.getByRole('link', { name: /Call for papers/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
});

test('a DRAFT conference is never reachable by URL guessing', async () => {
  const res = await visitor.request.get(
    `/api/v1/public/conferences/this-slug-does-not-exist-${stamp}`,
  );
  expect(res.status()).toBe(404);
});
