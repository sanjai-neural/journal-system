import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import {
  API,
  bearer,
  loginAdmin,
  newApi,
  registerVerifiedAuthor,
  stepUpAdmin,
  unwrap,
  type Actor,
} from './helpers/api';
import { submitManuscript, type SubmittedPaper } from './helpers/flow';
import { completeStepUpIfPrompted, loginAs, PASSWORD, settleAnimations } from './helpers/ui';

/**
 * Publication fees in the browser, against helpers/fake-razorpay.mjs: an administrator sets a fee, the author pays on
 * the payment page and comes back, and only then can the paper move to production. A second paper is waived.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const author = {
  email: `fay.${stamp}@fee-e2e-authors.example.test`,
  first: 'Fay',
  last: 'Feepayer',
};

let api: APIRequestContext;
let admin: Actor;
let paid: SubmittedPaper;
let waived: SubmittedPaper;
let editorPage: Page;
let authorPage: Page;

const axe = async (target: Page): Promise<string[]> => {
  await settleAnimations(target);
  const { violations } = await new AxeBuilder({ page: target }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};
const openDefaultJournal = async () => {
  await editorPage.goto('/admin/journals');
  // by its short name: an earlier spec renames the journal, and only the short name cannot change
  await editorPage.getByRole('row').filter({ hasText: 'JRN' }).getByRole('link').first().click();
};
const saveFee = async (value: string) => {
  await editorPage.getByLabel('Publication fee (₹)').fill(value);
  await editorPage.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editorPage.getByText('Journal details saved.').first()).toBeVisible();
};
const accept = async (paper: SubmittedPaper) => {
  const detail = await unwrap<{ updatedAt: string }>(
    await api.get(`${API}/admin/papers/${paper.id}`, { headers: bearer(admin) }),
    'paper detail',
  );
  await unwrap(
    await api.post(`${API}/admin/papers/${paper.id}/direct-publish`, {
      headers: bearer(admin),
      data: {
        reason: 'Invited editorial; the board decided no review is needed.',
        expectedUpdatedAt: detail.updatedAt,
      },
    }),
    'direct publish',
  );
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  api = await newApi();
  admin = await loginAdmin(api);
  await stepUpAdmin(api, admin);
  const writer = await registerVerifiedAuthor(api, author);
  paid = await submitManuscript(api, writer, author, `A Paper Whose Fee Is Paid ${stamp}`);
  waived = await submitManuscript(api, writer, author, `A Paper Whose Fee Is Waived ${stamp}`);
  editorPage = await (await browser.newContext()).newPage();
  authorPage = await (await browser.newContext()).newPage();
  await loginAs(editorPage, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
  await loginAs(authorPage, author.email, PASSWORD, /\/author$/);
});

test.afterAll(async () => {
  await editorPage?.context().close();
  await authorPage?.context().close();
  await api?.dispose();
});

test('an administrator sets the fee and authors see it before submitting', async () => {
  await openDefaultJournal();
  await saveFee('1500');
  expect(await axe(editorPage)).toEqual([]);
  await authorPage.goto('/author/submit/journal');
  const journal = authorPage.getByLabel('Journal *');
  const option = await journal.locator('option', { hasText: '(JRN)' }).getAttribute('value');
  await journal.selectOption(option);
  await expect(authorPage.getByText('₹1,500')).toBeVisible();
});

test('the author pays after acceptance, and only then can the paper move to production', async ({}, info) => {
  await accept(paid);
  await editorPage.goto(`/admin/papers/${paid.id}`);
  await expect(editorPage.getByText('Publication fee not paid yet: ₹1,500')).toBeVisible();
  await expect(editorPage.getByRole('link', { name: 'Move to production' })).toHaveCount(0);
  expect(await axe(editorPage)).toEqual([]);
  await editorPage.screenshot({ path: info.outputPath('admin-unpaid.png') });

  await authorPage.goto(`/author/papers/${paid.id}`);
  const pay = authorPage.getByRole('button', { name: 'Pay ₹1,500' });
  await expect(pay).toBeVisible();
  expect(await axe(authorPage)).toEqual([]);
  await authorPage.screenshot({ path: info.outputPath('author-due.png') });
  await pay.click();
  await authorPage.getByRole('link', { name: 'Pay' }).click();
  await expect(authorPage).toHaveURL(new RegExp(`/author/papers/${paid.id}`));
  await expect(authorPage.getByText('Publication fee paid')).toBeVisible();
  expect(await axe(authorPage)).toEqual([]);

  await editorPage.reload();
  await expect(editorPage.getByText('Publication fee paid: ₹1,500')).toBeVisible();
  await expect(editorPage.getByText('This was a test payment')).toBeVisible();
  await expect(editorPage.getByRole('link', { name: 'Move to production' })).toBeVisible();
});

test('an administrator waives a fee with a reason', async ({}, info) => {
  await accept(waived);
  await editorPage.goto(`/admin/papers/${waived.id}`);
  await editorPage.getByRole('button', { name: 'Waive fee' }).click();
  const dialog = editorPage.getByRole('dialog');
  await dialog.getByLabel(/^Reason/).fill('Invited by the editors');
  expect(await axe(editorPage)).toEqual([]);
  await dialog.getByRole('button', { name: 'Waive fee' }).click();
  await completeStepUpIfPrompted(editorPage);
  await expect(editorPage.getByText('Publication fee waived: ₹1,500')).toBeVisible();

  await editorPage.goto('/admin/production');
  await editorPage.getByRole('tab', { name: 'Payments' }).click();
  await expect(editorPage.getByRole('row').filter({ hasText: paid.paperCode })).toContainText(
    'Paid',
  );
  await expect(editorPage.getByRole('row').filter({ hasText: waived.paperCode })).toContainText(
    'Waived',
  );
  expect(await axe(editorPage)).toEqual([]);
  await editorPage.screenshot({ path: info.outputPath('admin-payments.png') });
});

test('publishing is free again once the fee is emptied', async () => {
  await openDefaultJournal();
  await saveFee('');
  await editorPage.reload();
  await expect(editorPage.getByLabel('Publication fee (₹)')).toHaveValue('');
});
