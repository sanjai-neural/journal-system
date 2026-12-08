import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { API, bearer, newApi, registerVerifiedAuthor, unwrap, type Actor } from './helpers/api';
import { E2E } from '../../playwright.config';
import { ensureJournalSubjectCategory, fixture, loginAs, settleAnimations } from './helpers/ui';

/**
 * Rule 8 in the browser: when the blinded manuscript cannot be anonymised, the author is told so in plain words, nothing
 * is saved, they cannot continue, and a good file works straight afterwards.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const author = {
  email: `bea.${stamp}@blinded-authors.example.test`,
  first: 'Bea',
  last: 'Blindwriter',
};

test('a blinded file that cannot be anonymised is refused with clear advice, saves nothing, and a good file then works', async ({
  page,
  browser,
}) => {
  const api: APIRequestContext = await newApi();
  const actor: Actor = await registerVerifiedAuthor(api, author);

  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await loginAs(admin, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
  await ensureJournalSubjectCategory(admin);
  await adminContext.close();

  await loginAs(page, actor.email, actor.password, /\/author$/);

  await page.goto('/author/submit/journal');
  const journalSelect = page.getByLabel('Journal *');
  await expect.poll(() => journalSelect.locator('option').count()).toBeGreaterThan(1); // the default journal has loaded (any name)
  await journalSelect.selectOption({ index: 1 });
  const categorySelect = page.getByLabel('Subject Area *');
  await expect(categorySelect).toContainText('Computer Science');
  await categorySelect.selectOption({ label: 'Computer Science' });
  await page.getByRole('button', { name: 'Continue' }).click();

  await page
    .getByPlaceholder(/Advances in Quantum Error Correction/)
    .fill(`A Manuscript Whose Blinded Copy Fails Anonymisation ${stamp}`);
  await page
    .getByPlaceholder(/Provide a comprehensive summary/)
    .fill(
      'We test what happens when a blinded manuscript cannot be anonymised, and show that nothing is stored and the author is told how to fix it.',
    );
  await page.getByPlaceholder('Type a keyword and press Add...').fill('anonymisation');
  await page.getByRole('button', { name: /^add$/i }).click();
  await page.getByRole('button', { name: 'Create Draft & Continue' }).click();

  await page.getByRole('button', { name: 'Add Author' }).click();
  const modal = page.locator('form').filter({ hasText: 'Email Address' });
  const text = modal.locator('input[type="text"]');
  await text.nth(0).fill(author.first);
  await text.nth(1).fill(author.last);
  await modal.locator('input[type="email"]').fill(author.email);
  await text.nth(2).fill('Blind University');
  await text.nth(3).fill('Germany');
  await modal.locator('button[type="submit"]').click();
  await expect(page.getByText(`${author.first} ${author.last}`).first()).toBeVisible();
  const papers = await unwrap<Array<{ id: string }>>(
    await api.get(`${API}/papers`, { headers: bearer(actor) }),
    'the author’s papers',
  );
  expect(papers).toHaveLength(1);
  const paperId = papers[0].id;

  // a file that starts like a PDF but cannot be read, so the anonymisation cannot be done or proven
  await page.locator('#manuscript-file-picker').setInputFiles(fixture('manuscript.pdf'));
  await page.locator('#blinded-manuscript-file-picker').setInputFiles({
    name: 'blinded.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(4096, 0x41)]),
  });
  await page.getByRole('checkbox', { name: /confirm.*blinded/i }).check();
  await page.getByRole('button', { name: 'Upload & Save Version' }).click();

  const alert = page.getByRole('alert').filter({ hasText: 'could not be anonymised' });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('was not saved');
  await expect(alert).toContainText(/export it again|print it/i);
  // the author cannot move on with this file
  await expect(page.getByRole('button', { name: 'Continue to Final Review' })).toBeDisabled();

  await settleAnimations(page);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);

  // nothing was saved on the server
  const versions = await unwrap<unknown[]>(
    await api.get(`${API}/papers/${paperId}/versions`, { headers: bearer(actor) }),
    'versions after a refused upload',
  );
  expect(versions).toEqual([]);

  // a proper blinded file is accepted straight afterwards
  await page
    .locator('#blinded-manuscript-file-picker')
    .setInputFiles(fixture('manuscript-blinded.pdf'));
  await page.getByRole('checkbox', { name: /confirm.*blinded/i }).check();
  await page.getByRole('button', { name: 'Upload & Save Version' }).click();
  await expect(page.getByRole('button', { name: 'Continue to Final Review' })).toBeEnabled();
  const after = await unwrap<Array<{ hasBlindedManuscript: boolean }>>(
    await api.get(`${API}/papers/${paperId}/versions`, { headers: bearer(actor) }),
    'versions after a good upload',
  );
  expect(after).toHaveLength(1);
  expect(after[0].hasBlindedManuscript).toBe(true);
  await api.dispose();
});
