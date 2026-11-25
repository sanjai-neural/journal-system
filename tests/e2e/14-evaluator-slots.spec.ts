import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import {
  API,
  bearer,
  loginAdmin,
  newApi,
  provisionEvaluator,
  registerVerifiedAuthor,
  unwrap,
  type Actor,
} from './helpers/api';
import { deskScreen, submitManuscript } from './helpers/flow';
import { loginAs, settleAnimations } from './helpers/ui';

/**
 * The Evaluators column of the admin submissions table, as an editor uses it: two dropdowns per row, a profile card
 * under each chosen evaluator, changes that persist, the same evaluator refused twice, a pending invitation changed,
 * one removed, a stale view refused, the same-affiliation override, and the locked state before screening.
 * Every step is checked in the page AND in the database through the API.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const names = {
  e1: { first: 'Iris', last: `Evalone${stamp}` },
  e2: { first: 'Jonas', last: `Evaltwo${stamp}` },
  e3: { first: 'Katya', last: `Evalthree${stamp}` },
  e4: { first: 'Liam', last: `Evalfour${stamp}` },
  e5: { first: 'Mira', last: `Evalfive${stamp}` },
  e6: { first: 'Nils', last: `Evalsix${stamp}` },
};
const author = {
  email: `sloane.${stamp}@slots-authors.example.test`,
  first: 'Sloane',
  last: 'Slotwriter',
};
const full = (n: { first: string; last: string }) => `${n.first} ${n.last}`;
const emailOf = (key: keyof typeof names) => `${key}.${stamp}@slots-reviewers.example.test`;

let api: APIRequestContext;
let admin: Actor;
let evaluators: Record<keyof typeof names, Actor>;
let paper: { id: string; paperCode: string; title: string };
let unscreened: { id: string; paperCode: string; title: string };
let page: Page;

interface DetailAssignment {
  id: string;
  slotNumber: number;
  status: string;
  evaluator: { id: string };
}
const roundAssignments = async (): Promise<DetailAssignment[]> => {
  const detail = await unwrap<{ rounds: Array<{ assignments: DetailAssignment[] }> }>(
    await api.get(`${API}/admin/papers/${paper.id}`, { headers: bearer(admin) }),
    'paper detail',
  );
  return detail.rounds.flatMap((r) => r.assignments);
};
const activeIn = async (slot: number) =>
  (await roundAssignments()).filter(
    (a) => a.slotNumber === slot && !['CANCELLED', 'DECLINED'].includes(a.status),
  );

const row = (p: { paperCode: string }): Locator =>
  page.getByRole('row').filter({ hasText: p.paperCode });
const box = (slot: 1 | 2): Locator =>
  row(paper).getByRole('combobox', { name: `Evaluator ${slot} for ${paper.paperCode}` });
const open = async (slot: 1 | 2, search?: string): Promise<void> => {
  await box(slot).click();
  if (search) await box(slot).fill(search);
};
const option = (who: keyof typeof names): Locator =>
  page.getByRole('option', { name: new RegExp(names[who].last) });
const choose = async (slot: 1 | 2, who: keyof typeof names): Promise<void> => {
  await open(slot, names[who].last);
  await option(who).click();
};
const showPaper = async (p: { paperCode: string }): Promise<void> => {
  await page.goto(`/admin/papers?search=${encodeURIComponent(p.paperCode)}`);
  await expect(row(p)).toBeVisible();
};
const axe = async (): Promise<string[]> => {
  await settleAnimations(page);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};
const respond = async (who: keyof typeof names, assignmentId: string): Promise<void> => {
  await unwrap(
    await api.post(`${API}/evaluator/assignments/${assignmentId}/respond`, {
      headers: bearer(evaluators[who]),
      data: { action: 'ACCEPT' },
    }),
    `${who} accepts`,
  );
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  api = await newApi();
  admin = await loginAdmin(api);
  const authorActor = await registerVerifiedAuthor(api, author);
  evaluators = {} as Record<keyof typeof names, Actor>;
  for (const key of Object.keys(names) as Array<keyof typeof names>) {
    evaluators[key] = await provisionEvaluator(api, admin, {
      email: emailOf(key),
      first: names[key].first,
      last: names[key].last,
      // e4 shares the author's affiliation ("Test University"), so assigning needs the audited override
      affiliation: key === 'e4' ? 'Test University' : 'Reviewer Institute',
    });
  }
  paper = await submitManuscript(
    api,
    authorActor,
    author,
    `Slots In The Submissions Table Are Assigned One By One ${stamp}`,
  );
  await deskScreen(api, admin, paper.id);
  unscreened = await submitManuscript(
    api,
    authorActor,
    author,
    `A Manuscript Still Waiting To Be Screened By The Editors ${stamp}`,
  );
  const context = await browser.newContext();
  page = await context.newPage();
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
});

test.afterAll(async () => {
  await page?.context().close();
  await api?.dispose();
});

test('each row has an Evaluators column with two empty dropdowns that say "Select evaluator"', async () => {
  await showPaper(paper);
  await expect(page.getByRole('columnheader', { name: 'Evaluators' })).toBeVisible();
  const headers = await page.getByRole('columnheader').allInnerTexts();
  // headers are upper-cased by CSS, so compare the words
  expect(headers.map((h) => h.trim().toLowerCase())).toEqual([
    'id',
    'title',
    'evaluators',
    'submitted by',
    'status',
    'reviewers',
    'submitted',
  ]);
  for (const slot of [1, 2] as const) {
    await expect(box(slot)).toBeEnabled();
    await expect(box(slot)).toHaveAttribute('placeholder', 'Select evaluator');
  }
  expect(await axe()).toEqual([]);
});

test('choosing an evaluator invites them and shows a profile card with the saved state', async () => {
  await open(1, names.e1.last);
  // the open list is itself accessible
  expect(await axe()).toEqual([]);
  await option('e1').click();

  const cell = row(paper);
  await expect(cell.getByText(full(names.e1))).toBeVisible();
  await expect(cell.getByText(emailOf('e1'))).toBeVisible();
  await expect(cell.getByText('Reviewer Institute')).toBeVisible();
  await expect(cell.getByText('Invited')).toBeVisible();
  await expect(cell.getByText('IE', { exact: true })).toBeVisible(); // initials avatar (there is no photo field)
  await expect(cell.locator('img')).toHaveCount(0);

  await choose(2, 'e2');
  await expect(cell.getByText(full(names.e2))).toBeVisible();
  await expect(cell.getByText('Invited')).toHaveCount(2);

  // in the database: one round, both slots invited, through the normal invitation flow
  const rows = await roundAssignments();
  expect(rows.map((a) => [a.slotNumber, a.status])).toEqual(
    expect.arrayContaining([
      [1, 'INVITED'],
      [2, 'INVITED'],
    ]),
  );
  expect(await axe()).toEqual([]);
});

test('after a reload the assignments come from the database', async () => {
  await page.reload();
  const cell = row(paper);
  await expect(cell.getByText(full(names.e1))).toBeVisible();
  await expect(cell.getByText(full(names.e2))).toBeVisible();
  await expect(cell.getByText('Invited')).toHaveCount(2);
  await expect(box(1)).toHaveValue(full(names.e1));
  await expect(box(2)).toHaveValue(full(names.e2));
});

test('the same evaluator cannot be picked for both slots: the option is disabled in the UI and refused by the server', async () => {
  await open(2, names.e1.last);
  const taken = option('e1');
  await expect(taken).toHaveAttribute('aria-disabled', 'true');
  await expect(taken).toContainText('Already assigned to Evaluator 1');
  await taken.click({ force: true }); // Playwright refuses to click a disabled option; a real click must still do nothing
  await expect(box(2)).toHaveAttribute('aria-expanded', 'true'); // nothing was chosen
  await page.keyboard.press('Escape');
  await expect(row(paper).getByText(full(names.e2))).toBeVisible();

  // the backend enforces it too, whatever the UI does
  const [s1, s2] = [(await activeIn(1))[0], (await activeIn(2))[0]];
  const refused = await api.put(`${API}/admin/papers/${paper.id}/assignments/slots/2`, {
    headers: bearer(admin),
    data: { evaluatorId: evaluators.e1.id, expectedAssignmentId: s2.id },
  });
  expect(refused.status()).toBe(409);
  expect((await refused.json()).error.code).toBe('DUPLICATE_EVALUATOR');
  expect((await activeIn(1))[0].id).toBe(s1.id);
  expect((await activeIn(2))[0].id).toBe(s2.id);
});

test('a pending invitation can be changed; the old record is kept and the old evaluator cannot return', async () => {
  const before = (await activeIn(1))[0];
  await choose(1, 'e3');
  const cell = row(paper);
  await expect(cell.getByText(full(names.e3))).toBeVisible();
  await expect(cell.getByText(full(names.e1))).toHaveCount(0);

  await page.reload();
  await expect(row(paper).getByText(full(names.e3))).toBeVisible();
  const history = (await roundAssignments()).filter((a) => a.slotNumber === 1);
  expect(history.map((a) => a.status).sort()).toEqual(['CANCELLED', 'INVITED']);
  expect(history.find((a) => a.id === before.id)?.status).toBe('CANCELLED');

  // the removed evaluator is listed but disabled, with the reason
  await open(1, names.e1.last);
  await expect(option('e1')).toHaveAttribute('aria-disabled', 'true');
  await expect(option('e1')).toContainText('Previously removed from this round');
  await page.keyboard.press('Escape');
});

test('removing a pending invitation asks to confirm, empties the slot and keeps the history', async () => {
  await row(paper)
    .getByRole('button', { name: new RegExp(`^Remove Evaluator 2, ${names.e2.first}`) })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Remove Evaluator 2' });
  await expect(dialog).toBeVisible();
  expect(await axe()).toEqual([]);
  await dialog.getByRole('button', { name: 'Remove evaluator' }).click();
  await expect(dialog).toBeHidden();

  await expect(box(2)).toHaveValue('');
  await expect(row(paper).getByText(emailOf('e2'))).toHaveCount(0); // the profile card is gone
  await page.reload();
  await expect(box(2)).toHaveValue('');
  await expect(row(paper).getByText(new RegExp(`${names.e2.first}.*was removed`))).toBeVisible();
  expect(await activeIn(2)).toHaveLength(0);
  expect((await roundAssignments()).filter((a) => a.slotNumber === 2)[0].status).toBe('CANCELLED');
});

test('changing someone who already accepted needs a reason; the same-affiliation override needs a second one; both are audited', async () => {
  const slotOne = (await activeIn(1))[0];
  await respond('e3', slotOne.id);
  await page.reload();
  await expect(row(paper).getByText('Accepted')).toBeVisible();

  await choose(1, 'e4'); // e4 shares the author's affiliation
  await expect(option('e4')).toHaveCount(0); // the list closed after choosing; the dialog opened
  const dialog = page.getByRole('dialog', { name: 'Change Evaluator 1' });
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByRole('button', { name: 'Change evaluator' });
  await expect(confirm).toBeDisabled();

  const reason = dialog.getByLabel(/Reason for the change/);
  const affiliation = dialog.getByLabel(/Reason for overriding the same-affiliation block/);
  await reason.fill('Evaluator three is unwell and asked to be replaced.');
  await expect(confirm).toBeDisabled(); // the affiliation reason is still missing
  await affiliation.fill('short');
  await expect(confirm).toBeDisabled();
  expect(await axe()).toEqual([]);
  await affiliation.fill('No other qualified evaluator in this sub-field is free this month.');
  await expect(confirm).toBeEnabled();
  await confirm.click();

  await expect(row(paper).getByText(full(names.e4))).toBeVisible();
  await page.reload();
  await expect(row(paper).getByText(full(names.e4))).toBeVisible();
  await expect(row(paper).getByText('Invited')).toBeVisible();

  const audit = await unwrap<Array<{ action: string; details: Record<string, unknown> }>>(
    await api.get(`${API}/admin/audit-logs?action=REVIEW_AFFILIATION_OVERRIDE&pageSize=50`, {
      headers: bearer(admin),
    }),
    'audit log',
  );
  expect(
    audit.some(
      (e) =>
        e.details.evaluatorId === evaluators.e4.id &&
        String(e.details.reason).startsWith('No other qualified evaluator'),
    ),
  ).toBe(true);
  const cancelled = await unwrap<Array<{ details: Record<string, unknown> }>>(
    await api.get(`${API}/admin/audit-logs?action=REVIEW_ASSIGNMENT_CANCELLED&pageSize=50`, {
      headers: bearer(admin),
    }),
    'audit log',
  );
  expect(
    cancelled.some(
      (e) => e.details.reason === 'Evaluator three is unwell and asked to be replaced.',
    ),
  ).toBe(true);
});

test('a stale view is refused with a clear message and the list shows what is really there', async () => {
  // another editor fills Slot 2 while this page still shows it empty
  await expect(box(2)).toHaveValue('');
  const taken = await api.put(`${API}/admin/papers/${paper.id}/assignments/slots/2`, {
    headers: bearer(admin),
    data: { evaluatorId: evaluators.e5.id, expectedAssignmentId: null },
  });
  expect(taken.status()).toBe(200);

  await choose(2, 'e6');
  await expect(row(paper).getByRole('alert')).toContainText('changed by someone else');
  await expect(row(paper).getByText(full(names.e5))).toBeVisible(); // refreshed to the truth
  await expect(row(paper).getByText(full(names.e6))).toHaveCount(0);
  expect(await activeIn(2)).toHaveLength(1);
  expect((await activeIn(2))[0].evaluator.id).toBe(evaluators.e5.id);
  expect(await axe()).toEqual([]);
});

test('a manuscript that has not been screened shows disabled dropdowns, the reason and a way to screen it', async () => {
  await showPaper(unscreened);
  const boxes = row(unscreened).getByRole('combobox');
  await expect(boxes).toHaveCount(2);
  for (let i = 0; i < 2; i += 1) await expect(boxes.nth(i)).toBeDisabled();
  await expect(row(unscreened)).toContainText('has not been screened yet');
  expect(await axe()).toEqual([]);
  await row(unscreened)
    .getByRole('link', { name: `Screen ${unscreened.paperCode}` })
    .click();
  await expect(page).toHaveURL(new RegExp(`/admin/papers/${unscreened.id}$`));
});

test('the search and status filter still work, and the table stays usable on a narrow screen', async () => {
  await page.goto('/admin/papers');
  await expect(page.getByRole('columnheader', { name: 'Evaluators' })).toBeVisible();
  await page.getByLabel('Search submissions').fill(paper.paperCode);
  await expect(row(paper)).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(2); // header + the one match
  await page.getByLabel('Status').selectOption('AWAITING_REVIEWER_ASSIGNMENT');
  await expect(row(paper)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 800 });
  await showPaper(paper);
  const first = box(1);
  await first.scrollIntoViewIfNeeded();
  await expect(first).toBeVisible();
  // Evaluator 1 and Evaluator 2 stack: the second is below the first, not beside it
  const [one, two] = [await box(1).boundingBox(), await box(2).boundingBox()];
  expect(two!.y).toBeGreaterThan(one!.y + one!.height - 1);
  expect(Math.abs(two!.x - one!.x)).toBeLessThan(2);
  await first.click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 720 });
});
