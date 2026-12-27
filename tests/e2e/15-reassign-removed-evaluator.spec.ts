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
 * An evaluator the editor removed can be assigned again (same slot or the other one): a new invitation is created, the
 * removed record stays as history. Someone who declined stays blocked for that round.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const returning = { first: 'Rhea', last: `Returning${stamp}` };
const decliner = { first: 'Dev', last: `Decliner${stamp}` };
const author = {
  email: `ada.${stamp}@reassign-authors.example.test`,
  first: 'Ada',
  last: 'Reassignauthor',
};
const full = (p: { first: string; last: string }) => `${p.first} ${p.last}`;

let api: APIRequestContext;
let admin: Actor;
let returningActor: Actor;
let declinerActor: Actor;
let paper: { id: string; paperCode: string };
let page: Page;

interface Record_ {
  id: string;
  slotNumber: number;
  status: string;
  evaluator: { id: string };
}
const records = async (): Promise<Record_[]> => {
  const detail = await unwrap<{ rounds: Array<{ assignments: Record_[] }> }>(
    await api.get(`${API}/admin/papers/${paper.id}`, { headers: bearer(admin) }),
    'paper detail',
  );
  return detail.rounds.flatMap((r) => r.assignments);
};
const mine = async () => (await records()).filter((r) => r.evaluator.id === returningActor.id);
/** The table shows a new reviewer before the server has saved them, so wait for the record itself. */
const savedInvitation = async (who: Actor, slot: 1 | 2, notId?: string): Promise<Record_> => {
  let found: Record_ | undefined;
  await expect
    .poll(async () => {
      found = (await records()).find(
        (r) =>
          r.evaluator.id === who.id &&
          r.slotNumber === slot &&
          r.status === 'INVITED' &&
          r.id !== notId,
      );
      return found;
    })
    .toBeDefined();
  return found!;
};

const row = (): Locator => page.getByRole('row').filter({ hasText: paper.paperCode });
const nameButton = (slot: 1 | 2, who: typeof returning) =>
  row().getByRole('button', { name: new RegExp(`^Reviewer ${slot}, ${full(who)},`) });
const assignButton = (slot: 1 | 2) =>
  row().getByRole('button', { name: `Assign reviewer ${slot}` });
const option = (who: typeof returning) => page.getByRole('option', { name: new RegExp(who.last) });
const pick = async (slot: 1 | 2, who: typeof returning) => {
  await assignButton(slot).click();
  await page.getByRole('combobox', { name: /^Search reviewers/ }).fill(who.last);
  await option(who).click();
};
const remove = async (slot: 1 | 2) => {
  await row()
    .getByRole('button', { name: `Reviewer ${slot} actions` })
    .click();
  await page.getByRole('menuitem', { name: 'Remove reviewer' }).click();
  await page.getByRole('button', { name: 'Remove reviewer', exact: true }).click();
  await expect(assignButton(slot)).toBeVisible();
};
const axe = async () => {
  await settleAnimations(page);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  api = await newApi();
  admin = await loginAdmin(api);
  const authorActor = await registerVerifiedAuthor(api, author);
  const evaluator = (tag: string, who: typeof returning) =>
    provisionEvaluator(api, admin, {
      email: `${tag}.${stamp}@reassign-reviewers.example.test`,
      ...who,
      affiliation: 'Reviewer Institute',
    });
  returningActor = await evaluator('returning', returning);
  declinerActor = await evaluator('decliner', decliner);
  paper = await submitManuscript(
    api,
    authorActor,
    author,
    `A Manuscript Whose Removed Evaluator Is Invited Again ${stamp}`,
  );
  await deskScreen(api, admin, paper.id);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  page = await context.newPage();
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
});

test.afterAll(async () => {
  await page?.context().close();
  await api?.dispose();
});

test('remove an evaluator, assign the same one again, reload and find the new invitation saved', async () => {
  await page.goto(`/admin/papers?search=${encodeURIComponent(paper.paperCode)}`);
  await pick(1, returning);
  await expect(nameButton(1, returning)).toBeVisible();
  const first = await savedInvitation(returningActor, 1);

  await remove(1);
  await expect(
    row().getByRole('img', {
      name: `${full(returning)} was removed from this slot. You can assign them again.`,
    }),
  ).toBeVisible();

  await assignButton(1).click();
  await page.getByRole('combobox', { name: /^Search reviewers/ }).fill(returning.last);
  await expect(option(returning)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(option(returning)).not.toContainText(/removed|Declined/);
  expect(await axe()).toEqual([]);
  await option(returning).click();
  await expect(nameButton(1, returning)).toBeVisible();
  await savedInvitation(returningActor, 1, first.id);

  await page.reload();
  await expect(nameButton(1, returning)).toBeVisible();
  const history = await mine();
  expect(history.map((r) => r.status).sort()).toEqual(['CANCELLED', 'INVITED']);
  expect(history.find((r) => r.id === first.id)?.status).toBe('CANCELLED'); // the old record is not reused
  expect(history.find((r) => r.status === 'INVITED')?.id).not.toBe(first.id);
  expect(await axe()).toEqual([]);
});

test('the evaluator removed from slot 1 can be given slot 2, and that persists too', async () => {
  await remove(1);
  await pick(2, returning);
  await expect(nameButton(2, returning)).toBeVisible();
  await savedInvitation(returningActor, 2);
  await page.reload();
  await expect(nameButton(2, returning)).toBeVisible();
  await expect(assignButton(1)).toBeVisible();
  const history = await mine();
  expect(history.filter((r) => r.status === 'CANCELLED')).toHaveLength(2);
  expect(history.filter((r) => r.status === 'INVITED').map((r) => r.slotNumber)).toEqual([2]);

  // while they hold slot 2, slot 1 shows them as taken
  await assignButton(1).click();
  await page.getByRole('combobox', { name: /^Search reviewers/ }).fill(returning.last);
  await expect(option(returning)).toContainText('Already assigned to Reviewer 2');
  await page.keyboard.press('Escape');
});

test('someone who declined stays blocked for this round, and the list says why', async () => {
  await pick(1, decliner);
  await expect(nameButton(1, decliner)).toBeVisible();
  const invitation = await savedInvitation(declinerActor, 1);
  await unwrap(
    await api.post(`${API}/evaluator/assignments/${invitation.id}/respond`, {
      headers: bearer(declinerActor),
      data: { action: 'DECLINE', declineReason: 'This is outside my field' },
    }),
    'decline',
  );
  await page.reload();
  await assignButton(1).click();
  await page.getByRole('combobox', { name: /^Search reviewers/ }).fill(decliner.last);
  await expect(option(decliner)).toHaveAttribute('aria-disabled', 'true');
  await expect(option(decliner)).toContainText('Declined this round');
  expect(await axe()).toEqual([]);
  await page.keyboard.press('Escape');
  const refused = await api.put(`${API}/admin/papers/${paper.id}/assignments/slots/1`, {
    headers: bearer(admin),
    data: { evaluatorId: declinerActor.id, expectedAssignmentId: null },
  });
  expect(refused.status()).toBe(409);
  expect((await refused.json()).error.code).toBe('DUPLICATE_EVALUATOR');
});
