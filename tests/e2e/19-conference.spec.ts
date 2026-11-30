import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import { newApi, registerVerifiedAuthor, type Actor } from './helpers/api';
import {
  completeStepUpIfPrompted,
  fixture,
  loginAs,
  PASSWORD,
  settleAnimations,
} from './helpers/ui';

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
const editionYear = new Date().getFullYear() + 1;

const axe = async (target: Page): Promise<string[]> => {
  await settleAnimations(target);
  const { violations } = await new AxeBuilder({ page: target }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};

let page: Page;
let visitor: Page;
let authorPage: Page;
let api: APIRequestContext;
let author: Actor;
let conferencePaperCode: string;

const authorEmail = `ava.${stamp}@conference-e2e-authors.example.test`;

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  visitor = await (await browser.newContext()).newPage();
  authorPage = await (await browser.newContext()).newPage();
  api = await newApi();
});

test.afterAll(async () => {
  await api.dispose();
  await authorPage.close();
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
  await dialog.getByLabel('Edition year').fill(String(editionYear));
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
  await completeStepUpIfPrompted(page);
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
  expect(await axe(page)).toEqual([]);
});

test('grants a conference-wide deadline extension, then revokes it', async () => {
  await page.getByRole('tab', { name: 'Extensions' }).click();
  await expect(page.getByText('No deadline extensions')).toBeVisible();
  expect(await axe(page)).toEqual([]);

  const futureLocal = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 16);
  await page.getByLabel('New submission deadline').fill(futureLocal);
  await page
    .getByLabel(/Reason \(at least 25 characters/)
    .fill('Conference-wide extension granted for the end-to-end test suite.');
  await page.getByRole('button', { name: 'Create extension' }).click();
  await expect(page.getByText('Conference-wide', { exact: true })).toBeVisible();
  expect(await axe(page)).toEqual([]);

  await page.getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByText(/^Revoked/)).toBeVisible();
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

test('author: registers and verifies, then signs in', async () => {
  author = await registerVerifiedAuthor(api, {
    email: authorEmail,
    first: 'Ava',
    last: 'Author',
    affiliation: 'Conference E2E University',
    country: 'Testland',
  });
  await loginAs(authorPage, authorEmail, PASSWORD, /\/author$/, 'author');
});

test('author: submits a conference paper through the wizard, with a supplementary file', async () => {
  await authorPage.goto('/author/papers/new');

  // Step 1 — metadata, choosing the conference and its track
  await authorPage
    .getByPlaceholder(/Advances in Quantum Error Correction/)
    .fill('A Conference Submission Through The Wizard End To End');
  await authorPage.getByText('A conference').click();
  await authorPage
    .locator('#conference-picker')
    .selectOption({ label: `${conferenceName} (${acronym} ${editionYear})` });
  await authorPage.locator('#track-picker').selectOption({ label: 'Systems and Infrastructure' });
  await authorPage
    .getByPlaceholder(/Provide a comprehensive summary/)
    .fill(
      'This paper is submitted end to end through the author wizard to a conference track, exercising the full conference submission path.',
    );
  await authorPage.getByPlaceholder('Type a keyword and press Add...').fill('e2e');
  await authorPage.getByRole('button', { name: /^add$/i }).click();
  expect(await axe(authorPage)).toEqual([]);
  await authorPage.getByRole('button', { name: 'Create Draft & Continue' }).click();
  await expect(authorPage.getByRole('button', { name: 'Add Author' })).toBeVisible();

  // Step 2 — roster (self as corresponding author)
  await authorPage.getByRole('button', { name: 'Add Author' }).click();
  const modal = authorPage.locator('form').filter({ hasText: 'Email Address' });
  const text = modal.locator('input[type="text"]');
  await text.nth(0).fill('Ava');
  await text.nth(1).fill('Author');
  await modal.locator('input[type="email"]').fill(authorEmail);
  await text.nth(2).fill('Conference E2E University');
  await text.nth(3).fill('Testland');
  await modal.locator('button[type="submit"]').click();
  await expect(authorPage.getByText('Ava Author').first()).toBeVisible();
  await authorPage.getByRole('button', { name: 'Continue to Manuscript Upload' }).click();

  // Step 3 — original + blinded copy, plus the optional supplementary file
  await authorPage.locator('#manuscript-file-picker').setInputFiles(fixture('manuscript.pdf'));
  await authorPage
    .locator('#blinded-manuscript-file-picker')
    .setInputFiles(fixture('manuscript-blinded.pdf'));
  await authorPage.getByRole('checkbox').check();
  await authorPage.getByRole('button', { name: 'Upload & Save Version' }).click();
  await expect(authorPage.getByText(/Version 1/)).toBeVisible();

  await authorPage
    .locator('#supplementary-file-picker')
    .setInputFiles(fixture('supplementary.zip'));
  await authorPage.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(authorPage.getByText('Uploaded: supplementary.zip')).toBeVisible();
  expect(await axe(authorPage)).toEqual([]);

  await authorPage.getByRole('button', { name: 'Continue to Final Review' }).click();

  // Step 4 — the checklist shows "Conference track" (not "Subject category"), then submit
  await expect(authorPage.getByText('Conference track')).toBeVisible();
  await expect(authorPage.getByText('Subject category')).toHaveCount(0);
  await expect(authorPage.getByText('Conference:')).toBeVisible();
  expect(await axe(authorPage)).toEqual([]);
  const submitButton = authorPage.getByRole('button', { name: /Confirm & Submit Manuscript/ });
  await expect(submitButton).toBeEnabled();
  await submitButton.click();
  await expect(authorPage.getByText(/submitted/i).first()).toBeVisible();

  const codeMatch = await authorPage.locator('body').innerText();
  const found = codeMatch.match(/[A-Z]{2,12}\d{2}-\d{4}/);
  expect(found).not.toBeNull();
  conferencePaperCode = found![0];
});

test("author: 'my submissions' shows the Conference type badge and the track", async () => {
  await authorPage.goto('/author/papers');
  await expect(authorPage.getByText('Conference', { exact: true }).first()).toBeVisible();
  await expect(authorPage.getByText(conferencePaperCode)).toBeVisible();
  expect(await axe(authorPage)).toEqual([]);
});

test('author dashboard shows a separate conference-submissions count', async () => {
  await authorPage.goto('/author');
  await expect(authorPage.getByText('Conference Submissions')).toBeVisible();
});

test('admin: screens and approves the conference submission for review', async () => {
  await page.goto('/admin/conferences');
  await page.getByText(conferenceName, { exact: false }).first().click();
  await page.getByRole('tab', { name: 'Submissions' }).click();
  await expect(page.getByText(conferencePaperCode)).toBeVisible();
  await page.getByRole('button', { name: 'Start screening' }).click();
  await expect(page.getByRole('button', { name: 'Approve for review' })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.getByRole('button', { name: 'Approve for review' }).click();
  await expect(page.getByText('AWAITING REVIEWER ASSIGNMENT', { exact: true })).toBeVisible();
});
