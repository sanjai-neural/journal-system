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
  submitApplication,
  unwrap,
  type Actor,
} from './helpers/api';
import {
  deskScreen,
  screenAssignAndAccept,
  submitManuscript,
  submitReviewViaApi,
} from './helpers/flow';
import { loginAs, settleAnimations } from './helpers/ui';

/**
 * The Evaluators column of the admin submissions table, as an editor uses it: two compact one-line slots per row, a
 * searchable picker, a profile popover and a "⋯" menu; changes that persist, the same evaluator refused twice, a pending
 * invitation changed, one removed, a stale view refused, the same-affiliation override, every state checked with axe,
 * and a layout guard (no horizontal overflow, short rows, cards on narrow screens).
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
/** A round in progress: one evaluator is reviewing, the other has accepted. */
let running: { id: string; paperCode: string; title: string };
/** Both reviews are in: the editors are deciding, so evaluators are read-only. */
let finished: { id: string; paperCode: string; title: string };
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
const card = (p: { paperCode: string }): Locator =>
  page.getByRole('listitem').filter({ hasText: p.paperCode });
const nameButton = (slot: 1 | 2, who: keyof typeof names, status: string): Locator =>
  row(paper).getByRole('button', { name: `Reviewer ${slot}, ${full(names[who])}, ${status}` });
const assignButton = (slot: 1 | 2): Locator =>
  row(paper).getByRole('button', { name: `Assign reviewer ${slot}` });
const actions = (slot: 1 | 2): Locator =>
  row(paper).getByRole('button', { name: `Reviewer ${slot} actions` });
const search = (): Locator => page.getByRole('combobox', { name: /^Search reviewers/ });
const option = (who: keyof typeof names): Locator =>
  page.getByRole('option', { name: new RegExp(names[who].last) });
const pick = async (who: keyof typeof names): Promise<void> => {
  await search().fill(names[who].last);
  await option(who).click();
};
const openChange = async (slot: 1 | 2): Promise<void> => {
  await actions(slot).click();
  await page.getByRole('menuitem', { name: 'Change reviewer' }).click();
};
/** A status dot, by its accessible name: "<person>, <state>". */
const dot = (p: { paperCode: string }, who: keyof typeof names, word: string): Locator =>
  row(p).getByRole('img', { name: `${full(names[who])}, ${word}`, exact: true });
const TODAY = '\\d{1,2} \\w{3,4} \\d{4}';
/** New submissions is where slots are filled; "All papers" has the papers of every stage. */
const ALL = '/admin/papers/all';
const showPaper = async (p: { paperCode: string }, path = '/admin/papers'): Promise<void> => {
  await page.goto(`${path}?search=${encodeURIComponent(p.paperCode)}`);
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
  running = await submitManuscript(
    api,
    authorActor,
    author,
    `A Manuscript Whose Evaluators Are Busy Reviewing It Right Now ${stamp}`,
  );
  const [first] = await screenAssignAndAccept(api, admin, running.id, [
    evaluators.e5,
    evaluators.e6,
  ]);
  // opening the manuscript is what moves an assignment to "reviewing"
  const manuscript = await api.get(`${API}/evaluator/assignments/${first}/manuscript`, {
    headers: bearer(evaluators.e5),
  });
  expect(manuscript.status()).toBe(200);
  finished = await submitManuscript(
    api,
    authorActor,
    author,
    `A Manuscript With Both Reviews Submitted And Awaiting A Decision ${stamp}`,
  );
  const ids = await screenAssignAndAccept(api, admin, finished.id, [evaluators.e1, evaluators.e2]);
  for (const [who, id] of [
    [evaluators.e1, ids[0]],
    [evaluators.e2, ids[1]],
  ] as const) {
    await submitReviewViaApi(api, who, id, {
      recommendation: 'ACCEPT',
      commentsForAuthor:
        'A clear, careful and well presented manuscript that is ready to be accepted.',
      confidentialComments: 'No concerns.',
    });
  }
  // a waiting application puts a count badge in the portal tab bar: the layout guard must hold with it showing
  await submitApplication(api, {
    email: `applicant.${stamp}@slots-applicants.example.test`,
    first: 'Pat',
    last: 'Pending',
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  page = await context.newPage();
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
});

test.afterAll(async () => {
  await page?.context().close();
  await api?.dispose();
});

test('each row has an Evaluators column with two one-line empty slots that say "Assign evaluator"', async () => {
  await showPaper(paper);
  await expect(page.getByRole('columnheader', { name: 'Reviewers' })).toBeVisible();
  // headers are upper-cased by CSS, so compare the words
  const headers = await page.getByRole('columnheader').allInnerTexts();
  expect(headers.map((h) => h.trim().toLowerCase())).toEqual([
    'id',
    'title',
    'submitted by',
    'reviewers',
    'status',
    'submitted',
  ]);
  for (const slot of [1, 2] as const) {
    await expect(assignButton(slot)).toBeEnabled();
    await expect(assignButton(slot)).toHaveText('Assign reviewer');
  }
  await expect(row(paper).getByRole('combobox')).toHaveCount(0); // no dropdowns sitting in the row
  await expect(row(paper)).toContainText('No round yet'); // the old "Reviewers" information is still shown
  await expect(row(paper)).toContainText(author.email); // and who submitted it
  expect(await axe()).toEqual([]); // state: empty
});

test('choosing an evaluator assigns at once; the row shows name and status, the profile is one click away', async () => {
  await assignButton(1).click();
  await expect(search()).toBeFocused();
  await search().fill(names.e1.last);
  expect(await axe()).toEqual([]); // the open picker is itself accessible
  await option('e1').click();

  await expect(nameButton(1, 'e1', 'Invited')).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Invitation sent for Slot 1.' }),
  ).toBeVisible();
  const cell = row(paper);
  await expect(cell.getByText('Invited', { exact: true })).toBeVisible(); // not accepted: a word too
  await expect(dot(paper, 'e1', 'invited')).toBeVisible();
  // no profile in the row
  await expect(cell.getByText(emailOf('e1'))).toHaveCount(0);
  await expect(cell.getByText('Reviewer Institute')).toHaveCount(0);

  await nameButton(1, 'e1', 'Invited').click();
  const profile = page.getByRole('dialog', { name: 'Reviewer 1 profile' });
  await expect(profile.getByText(full(names.e1))).toBeVisible();
  await expect(profile.getByText(emailOf('e1'))).toBeVisible();
  await expect(profile.getByText('Reviewer Institute')).toBeVisible();
  await expect(profile.getByText('Computer Science')).toBeVisible();
  await expect(profile.getByText('IE', { exact: true })).toBeVisible(); // initials avatar (no photo field)
  await expect(profile.locator('img')).toHaveCount(0);
  await expect(profile.getByRole('button', { name: 'Change' })).toBeVisible();
  await expect(profile.getByRole('button', { name: 'Remove' })).toBeVisible();
  expect(await axe()).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(profile).toBeHidden();
  await expect(nameButton(1, 'e1', 'Invited')).toBeFocused();
});

test('the whole flow works from the keyboard: Tab to a slot, Enter opens, arrows and Enter choose, Esc closes', async () => {
  await nameButton(1, 'e1', 'Invited').focus();
  await page.keyboard.press('Tab');
  // the status dot is the next stop, and focusing it opens its tooltip
  const invited = dot(paper, 'e1', 'invited');
  await expect(invited).toBeFocused();
  await expect(invited.getByRole('tooltip')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(actions(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Reviewer 1 actions' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Change reviewer' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Remove reviewer' })).toBeFocused();
  expect(await axe()).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(actions(1)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(assignButton(2)).toBeFocused();
  // visible focus
  const ring = await assignButton(2).evaluate((el) => getComputedStyle(el).boxShadow);
  expect(ring).not.toBe('none');

  await page.keyboard.press('Enter');
  await expect(search()).toBeFocused();
  await page.keyboard.type(names.e2.last);
  await expect(option('e2')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(nameButton(2, 'e2', 'Invited')).toBeVisible();
  await expect(row(paper).getByText('Invited', { exact: true })).toHaveCount(2);

  // in the database: one round, both slots invited, through the normal invitation flow
  const rows = await roundAssignments();
  expect(rows.map((a) => [a.slotNumber, a.status])).toEqual(
    expect.arrayContaining([
      [1, 'INVITED'],
      [2, 'INVITED'],
    ]),
  );
  expect(await axe()).toEqual([]); // state: invited
});

test('after a reload the assignments come from the database', async () => {
  await page.reload();
  await expect(nameButton(1, 'e1', 'Invited')).toBeVisible();
  await expect(nameButton(2, 'e2', 'Invited')).toBeVisible();
  await expect(row(paper).getByText('Invited', { exact: true })).toHaveCount(2);
  await expect(nameButton(1, 'e1', 'Invited')).toHaveAttribute('title', full(names.e1));
});

test('the same evaluator cannot be picked for both slots: the option is disabled in the UI and refused by the server', async () => {
  await openChange(2);
  await search().fill(names.e1.last);
  const taken = option('e1');
  await expect(taken).toHaveAttribute('aria-disabled', 'true');
  await expect(taken).toContainText('Already assigned to Reviewer 1');
  await taken.click({ force: true }); // Playwright refuses to click a disabled option; a real click must still do nothing
  await expect(page.getByRole('dialog', { name: 'Change reviewer 2' })).toBeVisible(); // nothing was chosen
  await page.keyboard.press('Escape');
  await expect(nameButton(2, 'e2', 'Invited')).toBeVisible();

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

test('a pending invitation is changed after a simple confirmation; history is kept and the old evaluator may return', async () => {
  const before = (await activeIn(1))[0];
  await openChange(1);
  await pick('e3');
  const confirm = page.getByRole('dialog', { name: 'Change Reviewer 1' });
  await expect(confirm.getByRole('textbox')).toHaveCount(0); // an invitation needs no reason
  await confirm.getByRole('button', { name: 'Change reviewer' }).click();
  await expect(nameButton(1, 'e3', 'Invited')).toBeVisible();
  await expect(row(paper).getByRole('button', { name: new RegExp(names.e1.last) })).toHaveCount(0);

  await page.reload();
  await expect(nameButton(1, 'e3', 'Invited')).toBeVisible();
  const history = (await roundAssignments()).filter((a) => a.slotNumber === 1);
  expect(history.map((a) => a.status).sort()).toEqual(['CANCELLED', 'INVITED']);
  expect(history.find((a) => a.id === before.id)?.status).toBe('CANCELLED');

  // the removed evaluator can be chosen again (spec 15 follows that through); eligible evaluators come first
  await openChange(1);
  // (scoped to the picker: the status filter's native <option>s share the role)
  await expect(page.getByRole('listbox').getByRole('option').first()).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await search().fill(names.e1.last);
  await expect(option('e1')).not.toHaveAttribute('aria-disabled', 'true');
  await expect(option('e1')).not.toContainText(/removed|Declined/);
  await page.keyboard.press('Escape');
});

test('removing a pending invitation asks to confirm, empties the slot and keeps the history', async () => {
  await actions(2).click();
  await page.getByRole('menuitem', { name: 'Remove reviewer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove Reviewer 2' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  expect(await axe()).toEqual([]);
  await dialog.getByRole('button', { name: 'Remove reviewer' }).click();
  await expect(dialog).toBeHidden();

  await expect(assignButton(2)).toBeVisible();
  await expect(nameButton(2, 'e2', 'Invited')).toHaveCount(0);
  await page.reload();
  await expect(assignButton(2)).toBeVisible();
  // the history is a warning icon on the same line; the sentence is its name and a tooltip on hover and on focus
  const warning = row(paper).getByRole('img', {
    name: `${full(names.e2)} was removed from this slot. You can assign them again.`,
  });
  await expect(warning).toBeVisible();
  const tooltip = warning.getByRole('tooltip', { includeHidden: true });
  await expect(tooltip).toBeHidden();
  await expect(row(paper).getByText('Removed', { exact: true })).toHaveCount(0);
  await warning.hover();
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText(
    `${full(names.e2)} was removed from this slot. You can assign them again.`,
  );
  await page.mouse.move(0, 0);
  await expect(tooltip).toBeHidden();
  await assignButton(2).focus();
  await page.keyboard.press('Tab');
  await expect(warning).toBeFocused();
  await expect(tooltip).toBeVisible();
  expect(await axe()).toEqual([]);
  expect(await activeIn(2)).toHaveLength(0);
  expect((await roundAssignments()).filter((a) => a.slotNumber === 2)[0].status).toBe('CANCELLED');
});

test('changing someone who already accepted needs a reason; the same-affiliation override needs a second one; both are audited', async () => {
  const slotOne = (await activeIn(1))[0];
  await respond('e3', slotOne.id);
  await page.reload();
  await expect(nameButton(1, 'e3', 'Accepted')).toBeVisible();
  await expect(dot(paper, 'e3', 'accepted')).toBeVisible();
  await expect(row(paper).getByText('Accepted', { exact: true })).toHaveCount(0); // dot only

  await openChange(1);
  await search().fill(names.e4.last);
  await expect(option('e4')).toContainText('Same affiliation as an author: needs a written reason');
  await option('e4').click();
  const dialog = page.getByRole('dialog', { name: 'Change Reviewer 1' });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('listbox')).toHaveCount(0); // the picker closed when the dialog opened
  const confirm = dialog.getByRole('button', { name: 'Change reviewer' });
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

  await expect(nameButton(1, 'e4', 'Invited')).toBeVisible();
  await page.reload();
  await expect(nameButton(1, 'e4', 'Invited')).toBeVisible();
  await expect(row(paper).getByText('Invited', { exact: true })).toBeVisible();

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
  await expect(assignButton(2)).toBeVisible();
  const taken = await api.put(`${API}/admin/papers/${paper.id}/assignments/slots/2`, {
    headers: bearer(admin),
    data: { evaluatorId: evaluators.e5.id, expectedAssignmentId: null },
  });
  expect(taken.status()).toBe(200);

  await assignButton(2).click();
  await pick('e6');
  await expect(
    page.getByRole('alert').filter({ hasText: 'changed by someone else' }),
  ).toBeVisible();
  await expect(nameButton(2, 'e5', 'Invited')).toBeVisible(); // refreshed to the truth
  await expect(row(paper).getByRole('button', { name: new RegExp(names.e6.last) })).toHaveCount(0);
  expect(await activeIn(2)).toHaveLength(1);
  expect((await activeIn(2))[0].evaluator.id).toBe(evaluators.e5.id);
  expect(await axe()).toEqual([]);
});

test('a declined invitation is a red dot with the word "Declined" in the same column', async () => {
  const slotTwo = (await activeIn(2))[0];
  await unwrap(
    await api.post(`${API}/evaluator/assignments/${slotTwo.id}/respond`, {
      headers: bearer(evaluators.e5),
      data: { action: 'DECLINE', declineReason: 'This is outside my field' },
    }),
    'e5 declines',
  );
  await page.reload();
  const declined = dot(paper, 'e5', 'declined');
  await expect(declined).toBeVisible();
  await expect(declined.getByText('Declined', { exact: true })).toBeVisible();
  await expect(declined.locator('svg')).toHaveAttribute('data-shape', 'cross');
  await expect(declined.locator('circle')).toHaveAttribute('fill', '#dc2626');
  await expect(assignButton(2)).toBeVisible();
  // same grid column as the dot of the filled slot above it
  const [above, below] = [
    (await row(paper).locator('[data-slot="1"] [data-status] svg').boundingBox())!,
    (await declined.locator('svg').boundingBox())!,
  ];
  expect(Math.abs(above.x - below.x)).toBeLessThanOrEqual(0.5);
  await assignButton(2).focus();
  await page.keyboard.press('Tab');
  await expect(declined).toBeFocused();
  await expect(declined.getByRole('tooltip')).toHaveText(
    new RegExp(`^${full(names.e5)} declined on ${TODAY}\\. Choose someone else\\.$`),
  );
  await expect(declined.getByRole('tooltip')).toBeInViewport({ ratio: 1 });
  expect(await axe()).toEqual([]); // state: declined
});

test('a running round shows "reviewing" and "accepted" as dots with tooltips, still changeable', async () => {
  await showPaper(running, ALL);
  await expect(
    row(running).getByRole('button', { name: `Reviewer 1, ${full(names.e5)}, Reviewing` }),
  ).toBeVisible();
  await expect(
    row(running).getByRole('button', { name: `Reviewer 2, ${full(names.e6)}, Accepted` }),
  ).toBeVisible();
  const reviewing = dot(running, 'e5', 'reviewing');
  const accepted = dot(running, 'e6', 'accepted');
  await expect(reviewing.locator('svg')).toHaveAttribute('data-shape', 'clock');
  await expect(accepted.locator('svg')).toHaveAttribute('data-shape', 'disc');
  expect(Math.round((await reviewing.locator('svg').boundingBox())!.width)).toBe(12);
  await expect(reviewing.locator('circle')).toHaveAttribute('fill', '#facc15'); // yellow
  await expect(accepted.locator('circle')).toHaveAttribute('fill', '#15803d'); // green
  // accepted and reviewing are the dot only: the words are in the name, the tooltip and the legend
  for (const target of [reviewing, accepted]) {
    await expect(target).toHaveText(/^(Reviewing; accepted|Accepted) on /);
    await expect(target.getByRole('tooltip', { includeHidden: true })).toBeHidden();
  }
  await reviewing.hover();
  const tooltip = reviewing.getByRole('tooltip');
  await expect(tooltip).toHaveText(new RegExp(`^Reviewing; accepted on ${TODAY}$`));
  await expect(tooltip).toBeInViewport({ ratio: 1 });
  await page.mouse.move(0, 0);
  await expect(reviewing.getByRole('tooltip', { includeHidden: true })).toBeHidden();
  // keyboard: from the name button, one Tab reaches the dot and shows the same kind of tooltip
  await row(running)
    .getByRole('button', { name: `Reviewer 2, ${full(names.e6)}, Accepted` })
    .focus();
  await page.keyboard.press('Tab');
  await expect(accepted).toBeFocused();
  await expect(accepted.getByRole('tooltip')).toHaveText(
    new RegExp(`^Accepted on ${TODAY} \\(plain green\\)$`),
  );
  expect(await axe()).toEqual([]); // with a tooltip open
  // the key to the colours sits under the list
  const legend = page.getByRole('list', { name: 'Reviewer status:' });
  await expect(legend.getByRole('listitem')).toHaveText([
    'Invited',
    'Accepted',
    'Reviewing',
    'Review submitted',
    'Declined',
  ]);
  await expect(row(running).getByRole('button', { name: /actions$/ })).toHaveCount(2);
  expect(await axe()).toEqual([]); // state: reviewing
});

test('a finished round is read-only: names with badges, no menu, no way to assign', async () => {
  await showPaper(finished, ALL);
  for (const who of ['e1', 'e2'] as const) {
    const submitted = dot(finished, who, 'review submitted');
    await expect(submitted.locator('svg')).toHaveAttribute('data-shape', 'check');
    await expect(submitted.getByRole('tooltip', { includeHidden: true })).toHaveText(
      new RegExp(`^Review submitted on ${TODAY} \\(green with a check mark\\)$`),
    );
  }
  await expect(row(finished).getByText('Submitted', { exact: true })).toHaveCount(0); // dot only
  await expect(row(finished).getByRole('button', { name: /actions$/ })).toHaveCount(0);
  await expect(row(finished).getByRole('button', { name: /^Assign reviewer/ })).toHaveCount(0);
  expect(await axe()).toEqual([]); // state: read-only
  await row(finished)
    .getByRole('button', { name: `Reviewer 1, ${full(names.e1)}, Submitted` })
    .click();
  const profile = page.getByRole('dialog', { name: 'Reviewer 1 profile' });
  await expect(profile).toContainText('can no longer be changed');
  await expect(profile.getByRole('button')).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('an unscreened manuscript shows one quiet "Screen first" link instead of disabled controls', async () => {
  await showPaper(unscreened);
  const target = row(unscreened);
  await expect(target.getByRole('combobox')).toHaveCount(0);
  // no evaluator control at all; the row's one button is the row menu (editorial direct publication), and it works
  await expect(target.locator('[data-cell="evaluators"]').getByRole('button')).toHaveCount(0);
  await expect(target.getByRole('button')).toHaveCount(1);
  await expect(
    target.getByRole('button', { name: `More actions for ${unscreened.paperCode}` }),
  ).toBeEnabled();
  const link = target.getByRole('link', { name: `Screen first: ${unscreened.paperCode}` });
  await expect(link).toHaveText('Screen first');
  expect(await axe()).toEqual([]); // state: unscreened
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/admin/papers/${unscreened.id}$`));
});

interface Layout {
  pageOverflow: number;
  tableOverflow: number;
}
const measure = (): Promise<Layout> =>
  page.evaluate(() => {
    const table = document.querySelector('table');
    const wrapper = table?.parentElement;
    return {
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      tableOverflow:
        table && wrapper
          ? Math.max(table.scrollWidth, table.getBoundingClientRect().width) -
            wrapper.getBoundingClientRect().width
          : 0,
    };
  });
const height = async (target: Locator): Promise<number> => (await target.boundingBox())!.height;
const COLUMN_IDS = ['id', 'title', 'submitter', 'evaluators', 'status', 'submitted'] as const;

/** Where the first visible text (or the badge box) starts, for every header and every cell of every row. */
const leftEdges = () =>
  page.evaluate((ids) => {
    const textLeft = (root: Element): number => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim() || node.parentElement?.closest('.sr-only')) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().left;
      }
      throw new Error('no text in ' + root.outerHTML.slice(0, 80));
    };
    return ids.map((id) => {
      const header = document.querySelector(`th[data-column="${id}"]`)!;
      const cells = [...document.querySelectorAll(`tbody [data-cell="${id}"]`)].map((cell) =>
        // the status badge centres its text, so its box is what starts at the column edge
        id === 'status' ? cell.firstElementChild!.getBoundingClientRect().left : textLeft(cell),
      );
      return { id, header: textLeft(header), cells };
    });
  }, COLUMN_IDS);

/** The vertical centre of every cell's content, row by row. */
const centres = () =>
  page.evaluate(
    (ids) =>
      [...document.querySelectorAll('tbody tr')].map((tr) =>
        ids.map((id) => {
          const box = tr.querySelector(`[data-cell="${id}"]`)!.getBoundingClientRect();
          return box.top + box.height / 2;
        }),
      ),
    COLUMN_IDS,
  );

test('the admin menu is on the left of the Submissions page, in the same place as on other admin pages', async () => {
  const nav = page.getByRole('navigation', { name: 'Portal sections' });
  for (const width of [1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const places: Array<{ x: number; y: number; width: number }> = [];
    for (const path of ['/admin/papers', `/admin/papers/${paper.id}`, '/admin/users']) {
      await page.goto(path);
      const link = async (name: RegExp) => {
        const target = nav.getByRole('link', { name });
        await expect(target).toBeVisible();
        return (await target.boundingBox())!;
      };
      const one = await link(/^Dashboard$/);
      const two = await link(/^Reviewers$/);
      const sub = await link(/^New submissions/);
      const last = await link(/^All papers/);
      expect(two.y, `${path} at ${width}: stacked`).toBeGreaterThan(one.y + one.height - 1);
      expect(Math.abs(two.x - one.x)).toBeLessThanOrEqual(1);
      // the four Submissions pages are indented, between the group's heading and the next section
      expect(sub.x).toBeGreaterThan(one.x + 10);
      expect(Math.abs(last.x - sub.x)).toBeLessThanOrEqual(1);
      expect(sub.y).toBeGreaterThan(one.y + one.height - 1);
      expect(two.y).toBeGreaterThan(last.y + last.height - 1);
      // the page content starts to the right of the menu
      const heading = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
      expect(heading.x, `${path} at ${width}: beside`).toBeGreaterThan(one.x + one.width);
      places.push({ x: one.x, y: one.y, width: one.width });
    }
    for (const place of places) expect(place, `same place at ${width}`).toEqual(places[0]);
  }
});

test('layout guard: no horizontal overflow, the six columns at their widths, headers over their content, centred rows', async () => {
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(ALL); // the full first page: every title, e-mail and status the run has created
    await expect(row(finished)).toBeVisible();

    // (a) nothing scrolls sideways
    const layout = await measure();
    expect(layout.pageOverflow, `page overflow at ${width}`).toBeLessThanOrEqual(0);
    expect(layout.tableOverflow, `table overflow at ${width}`).toBeLessThanOrEqual(0.5);

    const columns = page.getByRole('columnheader');
    await expect(columns).toHaveCount(6);
    const widths: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const box = (await columns.nth(i).boundingBox())!;
      expect(box.x + box.width, `column ${i} is on screen at ${width}`).toBeLessThanOrEqual(width);
      widths.push(Math.round(box.width));
    }
    const [id, title, submitter, evaluatorsColumn, status, submitted] = widths;
    expect([id, submitter, evaluatorsColumn, status, submitted]).toEqual([112, 128, 264, 156, 112]);
    // stage 4's wider sidebar (256px, up from 210px) takes that much more off the title column's share
    expect(title, `title column width at ${width}`).toBeGreaterThanOrEqual(180);

    // (d) every header starts exactly where its column's content starts
    for (const column of await leftEdges()) {
      for (const left of column.cells) {
        expect(Math.abs(left - column.header), `${column.id} at ${width}`).toBeLessThanOrEqual(1);
      }
    }
    // (b) id, title, evaluators, status (and the rest) share one vertical centre in every row
    for (const [index, rowCentres] of (await centres()).entries()) {
      expect(
        Math.max(...rowCentres) - Math.min(...rowCentres),
        `row ${index} centres at ${width}`,
      ).toBeLessThanOrEqual(3);
    }

    // (c) rows with two evaluators are between 72 and 100 px, and every row is the same height
    for (const p of [paper, running, finished]) {
      await expect(row(p).locator('[data-slot]')).toHaveCount(2);
      const h = await height(row(p));
      expect(h, `row ${p.paperCode} at ${width}`).toBeGreaterThanOrEqual(72);
      expect(h, `row ${p.paperCode} at ${width}`).toBeLessThanOrEqual(100);
      expect(h, `row ${p.paperCode} stays within the 72-88 px design`).toBeLessThanOrEqual(88);
    }
    const rows = await page.locator('tbody tr').evaluateAll((trs) =>
      trs.map((tr) => {
        const badge = tr.querySelector('[data-cell="status"] > span') as HTMLElement;
        return {
          height: tr.getBoundingClientRect().height,
          badgeHeight: badge.getBoundingClientRect().height,
          badgeWidth: Math.round(badge.getBoundingClientRect().width),
          badgeClipped: badge.scrollWidth > badge.clientWidth,
          badgeText: badge.textContent,
        };
      }),
    );
    const heights = rows.map((r) => r.height);
    expect(
      Math.max(...heights) - Math.min(...heights),
      'consistent row height',
    ).toBeLessThanOrEqual(1);
    for (const r of rows) {
      expect(r.badgeHeight, `${r.badgeText} on one line`).toBeLessThan(26);
      expect(r.badgeClipped, `${r.badgeText} fits its badge`).toBe(false);
      expect(r.badgeWidth).toBe(140);
    }
    // every status dot sits at the same horizontal position, whatever the row or state
    const dotLefts = await page
      .locator('tbody [data-status] svg')
      .evaluateAll((marks) => marks.map((m) => m.getBoundingClientRect().left));
    expect(dotLefts.length).toBeGreaterThanOrEqual(5);
    expect(Math.max(...dotLefts) - Math.min(...dotLefts), 'dot column').toBeLessThanOrEqual(0.5);
    // beside a "Declined" dot the assign button keeps all its words and stops before the dot
    const declinedLine = row(paper).locator('[data-slot="2"]');
    const assignBox = (await declinedLine.getByRole('button').boundingBox())!;
    const dotBox = (await declinedLine.locator('[data-status="DECLINED"]').boundingBox())!;
    expect(assignBox.x + assignBox.width, `no overlap at ${width}`).toBeLessThanOrEqual(dotBox.x);
    expect(
      await declinedLine
        .getByRole('button')
        .getByText('Assign reviewer')
        .evaluate((el) => el.scrollWidth - el.clientWidth),
      `words not cut at ${width}`,
    ).toBeLessThanOrEqual(0);
    // and nothing in any cell sticks out of its column
    const spills = await page.locator('tbody td, tbody th').evaluateAll((cells) =>
      cells.flatMap((cell) => {
        const edge = cell.getBoundingClientRect().right;
        return [...cell.querySelectorAll('[data-cell] > *, [data-cell="id"], time')]
          .filter((el) => el.getBoundingClientRect().right > edge + 0.5)
          .map((el) => el.textContent);
      }),
    );
    expect(spills, `cell overflow at ${width}`).toEqual([]);
    // each slot is a single line of the same height, filled or empty
    for (const slot of await page.locator('tbody [data-slot]').all()) {
      expect(Math.round(await height(slot))).toBe(28);
    }
    await expect(row(finished).locator('[data-cell="submitted"] > time')).toHaveText(
      /^\d{1,2} \w{3,4} \d{4}$/,
    );
    // body text is 14 px; headers 12 px upper case
    await expect(row(finished).locator('td').first()).toHaveCSS('font-size', '14px');
    await expect(columns.first()).toHaveCSS('font-size', '12px');
    await expect(columns.first()).toHaveCSS('text-transform', 'uppercase');
  }

  expect(await axe()).toEqual([]);
});

test('every paper status has its own coloured, readable badge, in the table and on the paper page', async () => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(ALL);
  await expect(row(finished)).toBeVisible();
  const look = (badge: Locator) =>
    badge.evaluate((el) => {
      const css = getComputedStyle(el);
      return { background: css.backgroundColor, text: css.color, radius: css.borderTopLeftRadius };
    });
  const expected = [
    [unscreened, 'SUBMITTED', 'rgb(219, 234, 254)'], // blue
    [running, 'UNDER_REVIEW', 'rgb(219, 234, 254)'], // blue, shares submitted's
    [finished, 'DECISION_PENDING', 'rgb(243, 232, 255)'], // purple
    [paper, 'AWAITING_REVIEWER_ASSIGNMENT', 'rgb(253, 230, 138)'], // amber
  ] as const;
  for (const [target, status, background] of expected) {
    const badge = row(target).locator(`[data-paper-status="${status}"]`);
    const inTable = await look(badge);
    expect(inTable.background, status).toBe(background);
    expect(inTable.radius, 'a rounded box, not a pill').toBe('6px');
    // the same colours on the paper's own page: one source
    await page.goto(`/admin/papers/${target.id}`);
    const onPage = page.locator(`[data-paper-status="${status}"]`);
    await expect(onPage).toBeVisible();
    expect(await look(onPage)).toEqual(inTable);
    expect((await onPage.boundingBox())!.height, `${status} on one line`).toBeLessThan(26);
    await page.goto(ALL);
    await expect(row(finished)).toBeVisible();
  }
  expect(await axe()).toEqual([]); // includes colour contrast of every badge shown
});

test('the header stays in view while scrolling, rows highlight on hover, and Tab follows reading order', async () => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.goto(ALL);
  await expect(row(finished)).toBeVisible();
  const header = page.getByRole('columnheader', { name: 'Title' });
  const navbarBottom = (await page.locator('header').first().boundingBox())!.height;
  const natural = (await header.boundingBox())!.y;
  // scroll 120 px beyond the point where the header would normally leave the screen, with rows still below it
  const distance = natural - navbarBottom + 120;
  await page.evaluate((dy) => window.scrollBy(0, dy), distance);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(natural - navbarBottom + 60);
  await expect
    .poll(async () => Math.abs((await header.boundingBox())!.y - navbarBottom))
    .toBeLessThanOrEqual(1.5);
  await expect(header).toBeInViewport();

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${ALL}?search=${encodeURIComponent(paper.paperCode)}`);
  const target = row(paper);
  await target.hover({ position: { x: 5, y: 5 } });
  await expect(target).toHaveCSS('background-color', 'rgb(248, 250, 252)');
  const title = target.getByRole('link', { name: paper.title });
  await title.focus();
  expect(await title.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none'); // focus ring
  await page.keyboard.press('Tab'); // the next stop after the title is the first evaluator slot of the same row
  await expect(
    target.getByRole('button', { name: /^(Reviewer 1, |Assign reviewer 1)/ }),
  ).toBeFocused();
});

test('sorting is done by the server over all results, shown with an indicator and aria-sort', async () => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(ALL);
  const column = (name: string) => page.getByRole('columnheader', { name });
  await expect(column('Submitted').and(page.locator('[data-column="submitted"]'))).toHaveAttribute(
    'aria-sort',
    'descending',
  );
  const codes = async () =>
    // Scoped to the paper-code span itself, not the whole ID cell: that cell also carries the "Direct"
    // badge for an editorially-published paper, which would otherwise bleed into this text and break an
    // exact comparison against the API's pure paperCode list whenever such a paper (even one left over
    // from an earlier spec) lands on the visible page.
    (await page.locator('tbody [data-testid="paper-code"]').allInnerTexts()).map((t) => t.trim());
  const expected = async (query: string) =>
    (
      await unwrap<Array<{ paperCode: string }>>(
        await api.get(`${API}/admin/papers?pageSize=15&${query}`, { headers: bearer(admin) }),
        'sorted list',
      )
    ).map((p) => p.paperCode);
  await expect.poll(codes).toEqual(await expected('sortBy=submittedAt&sortOrder=desc'));

  await page.getByRole('button', { name: 'Title' }).click();
  await expect(page).toHaveURL(/sortBy=title&sortOrder=asc/);
  await expect(page.locator('th[data-column="title"]')).toHaveAttribute('aria-sort', 'ascending');
  await expect(page.locator('th[aria-sort]')).toHaveCount(1);
  await expect.poll(codes).toEqual(await expected('sortBy=title&sortOrder=asc'));
  await page.getByRole('button', { name: 'Title' }).click();
  await expect(page.locator('th[data-column="title"]')).toHaveAttribute('aria-sort', 'descending');
  await expect.poll(codes).toEqual(await expected('sortBy=title&sortOrder=desc'));
  // by column: a random reviewer name may contain "id" too
  await page.locator('th[data-column="id"]').getByRole('button').click();
  await expect.poll(codes).toEqual(await expected('sortBy=paperNumber&sortOrder=desc'));
  expect(await axe()).toEqual([]);
  await page.reload(); // the sort is kept in the address
  await expect(page.locator('th[data-column="id"]')).toHaveAttribute('aria-sort', 'descending');
});

test('the filter bar lines up, can be cleared, and the count and pagination sit under the table', async () => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(ALL);
  const bar = page.getByRole('search', { name: 'Filter submissions' });
  const line = (labels: string[]) => labels.map((label) => bar.getByLabel(label, { exact: true }));
  // advanced fields (everything but Search) start hidden behind "More filters", compact on phones
  const toggle = bar.getByRole('button', { name: /^(More|Fewer) filters$/ });
  await expect(bar.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
  const aligned = async (controls: Locator[]) => {
    const boxes = await Promise.all(controls.map(async (c) => (await c.boundingBox())!));
    for (const box of boxes) {
      // 44px since the redesign (docs/ui/DESIGN_SYSTEM.md stage 2) gave every single-line TextInput/
      // SelectInput the brief's touch-target height, up from the previous ~40px.
      expect(Math.round(box.height)).toBe(44);
      expect(Math.abs(box.y - boxes[0].y)).toBeLessThanOrEqual(1);
    }
    return boxes;
  };
  await aligned([bar.getByLabel('Search submissions', { exact: true }), toggle]);

  await toggle.click();
  const first = line(['Subject category', 'Stage group', 'Exact status', 'Submitted from']);
  const second = line(['Submitted to', 'Sort by']);
  await aligned(first);
  await aligned(second);

  await bar.getByLabel('Search submissions').fill(paper.paperCode);
  await bar.getByLabel('Exact status').selectOption('AWAITING_REVIEWER_ASSIGNMENT');
  const clear = bar.getByRole('button', { name: 'Clear filters' });
  await expect(clear).toBeVisible();
  await aligned([bar.getByLabel('Search submissions', { exact: true }), toggle, clear]);
  await aligned(first);
  await aligned(second);

  const pagination = page.getByRole('navigation', { name: 'Pagination' });
  await expect(pagination).toContainText('1 result · Page 1 of 1');
  const table = (await page.getByRole('table').boundingBox())!;
  const foot = (await pagination.boundingBox())!;
  expect(foot.y).toBeGreaterThanOrEqual(table.y + table.height - 1);
  const next = (await pagination.getByRole('button', { name: 'Next page' }).boundingBox())!;
  expect(Math.abs(next.x + next.width - (table.x + table.width - 16))).toBeLessThanOrEqual(2);

  await clear.click();
  await expect(page).not.toHaveURL(/search=|status=/);
  await expect(bar.getByLabel('Search submissions')).toHaveValue('');
  await expect(clear).toHaveCount(0);
  // the clear remounted the bar fresh; advanced fields are hidden again
  await expect(bar.getByRole('button', { name: 'More filters' })).toBeVisible();
  await expect(row(finished)).toBeVisible();
});

test('loading, empty and error states: same row height while loading, a way out of an empty result, a retry', async () => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const listCall = /\/api\/v1\/admin\/papers\?/;

  // loading: hold the list request until the skeleton has been checked
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(listCall, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(ALL);
  await expect(page.getByTestId('submissions-skeleton')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Loading submissions' })).toBeAttached();
  const skeletonRow = await height(page.locator('[data-skeleton-row]').first());
  // not the axe() helper: it waits for animations to end, and the skeleton's pulse never does (no text animates)
  const loadingScan = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(loadingScan.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  release();
  await expect(row(finished)).toBeVisible();
  expect(Math.abs((await height(row(finished))) - skeletonRow)).toBeLessThanOrEqual(1);
  await page.unroute(listCall);

  // error, then retry
  await page.route(listCall, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, error: { code: 'INTERNAL', message: 'boom' } }),
    }),
  );
  await page.goto(ALL);
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('alert')).toContainText('Submissions could not be loaded.');
  expect(await axe()).toEqual([]);
  await page.unroute(listCall);
  await retry.click();
  await expect(row(finished)).toBeVisible();

  // empty result with a way out
  await page.goto(`${ALL}?search=no-such-manuscript-anywhere`);
  await expect(
    page.getByRole('heading', { name: 'No submissions match these filters' }),
  ).toBeVisible();
  expect(await axe()).toEqual([]);
  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(row(finished)).toBeVisible();
});

test('search and status filter still work; below 1280 px each submission is a card with no horizontal scrolling', async () => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(ALL);
  await expect(page.getByRole('columnheader', { name: 'Reviewers' })).toBeVisible();
  await page.getByLabel('Search submissions').fill(paper.paperCode);
  await expect(page.getByRole('row')).toHaveCount(2); // header + the one match
  await page.getByRole('button', { name: 'More filters' }).click(); // advanced fields start hidden
  await page.getByLabel('Exact status').selectOption('AWAITING_REVIEWER_ASSIGNMENT');
  await expect(row(paper)).toBeVisible();

  for (const width of [1279, 1024, 1023, 768, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(ALL);
    await expect(card(finished)).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    // the badge's screen-reader text once stretched the whole page on phones; below the sidebar's own
    // breakpoint the menu is a closed drawer, so open it first to reach the same check
    if (width < 1024) await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(
      page.getByRole('navigation', { name: 'Portal sections' }).getByText('pending'),
    ).toHaveCount(1);
    if (width < 1024) await page.getByRole('button', { name: 'Close menu' }).click();
    expect((await measure()).pageOverflow, `page overflow at ${width}`).toBeLessThanOrEqual(0);
    // title, then submitter and date, then evaluators, then status: top to bottom, all on one left edge
    const parts = await Promise.all(
      ['title', 'submitter', 'evaluators', 'status'].map(
        async (part) => (await card(finished).locator(`[data-part="${part}"]`).boundingBox())!,
      ),
    );
    for (let i = 1; i < parts.length; i += 1) {
      expect(parts[i].y).toBeGreaterThanOrEqual(parts[i - 1].y + parts[i - 1].height);
      expect(Math.abs(parts[i].x - parts[0].x)).toBeLessThanOrEqual(1);
    }
    expect(await axe()).toEqual([]);
  }

  await page.goto(`/admin/papers?search=${encodeURIComponent(paper.paperCode)}`);
  const target = card(paper);
  await expect(target).toBeVisible();
  // Evaluator 1 and Evaluator 2 stack: the second is below the first, not beside it
  const [one, two] = [
    await target.locator('[data-slot="1"]').boundingBox(),
    await target.locator('[data-slot="2"]').boundingBox(),
  ];
  expect(two!.y).toBeGreaterThan(one!.y + one!.height - 1);
  expect(Math.abs(two!.x - one!.x)).toBeLessThan(2);
  // the popovers fit on the phone screen
  await target.getByRole('button', { name: /^Reviewer 1, / }).click();
  const profile = page.getByRole('dialog', { name: 'Reviewer 1 profile' });
  const fits = (await profile.boundingBox())!;
  expect(fits.x).toBeGreaterThanOrEqual(0);
  expect(fits.x + fits.width).toBeLessThanOrEqual(390);
  await profile.getByRole('button', { name: 'Change' }).click();
  const picker = (await page.getByRole('dialog', { name: 'Change reviewer 1' }).boundingBox())!;
  expect(picker.x).toBeGreaterThanOrEqual(0);
  expect(picker.x + picker.width).toBeLessThanOrEqual(390);
  await expect(page.getByRole('listbox')).toBeVisible();
  expect(await axe()).toEqual([]);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 800 });
});

/**
 * Waits until the panel and its trigger have neither moved nor changed size for ten animation frames in a row. The popover
 * repositions a frame or more after the page scrolls or its list arrives, so measuring as soon as it is visible can catch
 * the position it is about to leave.
 */
const settledPosition = async (panel: Locator, trigger: Locator): Promise<void> => {
  const anchor = await trigger.elementHandle();
  await panel.evaluate(
    (element, anchorElement) =>
      new Promise<void>((resolve) => {
        let previous = '';
        let still = 0;
        const frame = () => {
          const current = [element, anchorElement as Element]
            .map((e) => {
              const r = e.getBoundingClientRect();
              return [r.x, r.y, r.width, r.height].join(',');
            })
            .join('|');
          still = current === previous ? still + 1 : 0;
          previous = current;
          if (still >= 10) resolve();
          else window.requestAnimationFrame(frame);
        };
        window.requestAnimationFrame(frame);
      }),
    anchor,
  );
};

test('menus, profiles and pickers open at the left edge of their trigger, flip or shift only for lack of room', async () => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/admin/papers?search=${encodeURIComponent(paper.paperCode)}`);
    const target = width >= 1280 ? row(paper) : card(paper);
    await expect(target).toBeVisible();
    const popovers = [
      {
        name: 'row action menu',
        trigger: target.getByRole('button', { name: 'Reviewer 1 actions' }),
        panel: page.getByRole('menu', { name: 'Reviewer 1 actions' }),
      },
      {
        name: 'reviewer profile',
        trigger: target.getByRole('button', { name: /^Reviewer 1, / }),
        panel: page.getByRole('dialog', { name: 'Reviewer 1 profile' }),
      },
      {
        name: 'reviewer picker',
        trigger: target.getByRole('button', { name: 'Assign reviewer 2' }),
        panel: page.getByRole('dialog', { name: 'Assign reviewer 2' }),
      },
    ];
    for (const { name, trigger, panel } of popovers) {
      for (const key of ['Enter', 'Space']) {
        const where = `${name} at ${width} (${key})`;
        await trigger.focus();
        await page.keyboard.press(key);
        await expect(panel, where).toBeVisible();
        if (name === 'evaluator picker') {
          await expect(page.getByRole('combobox', { name: /^Search reviewers/ })).toBeFocused();
          await expect(page.getByRole('listbox')).toBeVisible(); // measured with its list loaded
        }
        await settledPosition(panel, trigger); // measured where it comes to rest
        const anchor = (await trigger.boundingBox())!;
        const box = (await panel.boundingBox())!;
        // inside the window on all four sides
        expect(box.x, where).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, where).toBeLessThanOrEqual(width);
        expect(box.y, where).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, where).toBeLessThanOrEqual(800.5);
        const roomOnTheRight = anchor.x + box.width <= width - 8;
        const roomEndingAtTrigger = anchor.x + anchor.width - box.width >= 8;
        if (roomOnTheRight) {
          await expect(panel, where).toHaveAttribute('data-align', 'start');
          expect(Math.abs(box.x - anchor.x), `${where}: left edges`).toBeLessThanOrEqual(1);
        } else if (roomEndingAtTrigger) {
          await expect(panel, where).toHaveAttribute('data-align', 'end');
          expect(
            Math.abs(box.x + box.width - (anchor.x + anchor.width)),
            `${where}: right edges`,
          ).toBeLessThanOrEqual(1);
        } else {
          await expect(panel, where).toHaveAttribute('data-align', 'shift');
        }
        // on a desktop there is room for all three, so all three must be left-aligned
        if (width === 1280) expect(roomOnTheRight, where).toBe(true);
        await page.keyboard.press('Escape');
        await expect(panel, where).toBeHidden();
        await expect(trigger, `${where}: focus returns`).toBeFocused();
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
});
