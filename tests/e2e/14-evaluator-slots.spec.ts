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
  row(paper).getByRole('button', { name: `Evaluator ${slot}, ${full(names[who])}, ${status}` });
const assignButton = (slot: 1 | 2): Locator =>
  row(paper).getByRole('button', { name: `Assign evaluator ${slot}` });
const actions = (slot: 1 | 2): Locator =>
  row(paper).getByRole('button', { name: `Evaluator ${slot} actions` });
const search = (): Locator => page.getByRole('combobox', { name: /^Search evaluators/ });
const option = (who: keyof typeof names): Locator =>
  page.getByRole('option', { name: new RegExp(names[who].last) });
const pick = async (who: keyof typeof names): Promise<void> => {
  await search().fill(names[who].last);
  await option(who).click();
};
const openChange = async (slot: 1 | 2): Promise<void> => {
  await actions(slot).click();
  await page.getByRole('menuitem', { name: 'Change evaluator' }).click();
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
  await expect(page.getByRole('columnheader', { name: 'Evaluators' })).toBeVisible();
  // headers are upper-cased by CSS, so compare the words
  const headers = await page.getByRole('columnheader').allInnerTexts();
  expect(headers.map((h) => h.trim().toLowerCase())).toEqual([
    'id',
    'title',
    'evaluators',
    'submitted',
    'status',
  ]);
  for (const slot of [1, 2] as const) {
    await expect(assignButton(slot)).toBeEnabled();
    await expect(assignButton(slot)).toHaveText('Assign evaluator');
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
  await expect(cell.getByText('Invited')).toBeVisible();
  // no profile in the row
  await expect(cell.getByText(emailOf('e1'))).toHaveCount(0);
  await expect(cell.getByText('Reviewer Institute')).toHaveCount(0);

  await nameButton(1, 'e1', 'Invited').click();
  const profile = page.getByRole('dialog', { name: 'Evaluator 1 profile' });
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
  await expect(actions(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Evaluator 1 actions' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Change evaluator' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Remove evaluator' })).toBeFocused();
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
  await expect(row(paper).getByText('Invited')).toHaveCount(2);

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
  await expect(row(paper).getByText('Invited')).toHaveCount(2);
  await expect(nameButton(1, 'e1', 'Invited')).toHaveAttribute('title', full(names.e1));
});

test('the same evaluator cannot be picked for both slots: the option is disabled in the UI and refused by the server', async () => {
  await openChange(2);
  await search().fill(names.e1.last);
  const taken = option('e1');
  await expect(taken).toHaveAttribute('aria-disabled', 'true');
  await expect(taken).toContainText('Already assigned to Evaluator 1');
  await taken.click({ force: true }); // Playwright refuses to click a disabled option; a real click must still do nothing
  await expect(page.getByRole('dialog', { name: 'Change evaluator 2' })).toBeVisible(); // nothing was chosen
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

test('a pending invitation is changed after a simple confirmation; history is kept and the old evaluator cannot return', async () => {
  const before = (await activeIn(1))[0];
  await openChange(1);
  await pick('e3');
  const confirm = page.getByRole('dialog', { name: 'Change Evaluator 1' });
  await expect(confirm.getByRole('textbox')).toHaveCount(0); // an invitation needs no reason
  await confirm.getByRole('button', { name: 'Change evaluator' }).click();
  await expect(nameButton(1, 'e3', 'Invited')).toBeVisible();
  await expect(row(paper).getByRole('button', { name: new RegExp(names.e1.last) })).toHaveCount(0);

  await page.reload();
  await expect(nameButton(1, 'e3', 'Invited')).toBeVisible();
  const history = (await roundAssignments()).filter((a) => a.slotNumber === 1);
  expect(history.map((a) => a.status).sort()).toEqual(['CANCELLED', 'INVITED']);
  expect(history.find((a) => a.id === before.id)?.status).toBe('CANCELLED');

  // the removed evaluator is listed but disabled, with the reason; eligible evaluators come first
  await openChange(1);
  // (scoped to the picker: the status filter's native <option>s share the role)
  await expect(page.getByRole('listbox').getByRole('option').first()).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await search().fill(names.e1.last);
  await expect(option('e1')).toHaveAttribute('aria-disabled', 'true');
  await expect(option('e1')).toContainText('Previously removed from this round');
  await page.keyboard.press('Escape');
});

test('removing a pending invitation asks to confirm, empties the slot and keeps the history', async () => {
  await actions(2).click();
  await page.getByRole('menuitem', { name: 'Remove evaluator' }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove Evaluator 2' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  expect(await axe()).toEqual([]);
  await dialog.getByRole('button', { name: 'Remove evaluator' }).click();
  await expect(dialog).toBeHidden();

  await expect(assignButton(2)).toBeVisible();
  await expect(nameButton(2, 'e2', 'Invited')).toHaveCount(0);
  await page.reload();
  await expect(assignButton(2)).toBeVisible();
  // the history is a short warning on the same line, with the whole sentence on hover and for screen readers
  await expect(row(paper).getByText('Removed', { exact: true })).toBeVisible();
  await expect(
    row(paper).getByTitle(`${full(names.e2)} was removed. Choose a replacement.`),
  ).toBeVisible();
  expect(await activeIn(2)).toHaveLength(0);
  expect((await roundAssignments()).filter((a) => a.slotNumber === 2)[0].status).toBe('CANCELLED');
});

test('changing someone who already accepted needs a reason; the same-affiliation override needs a second one; both are audited', async () => {
  const slotOne = (await activeIn(1))[0];
  await respond('e3', slotOne.id);
  await page.reload();
  await expect(nameButton(1, 'e3', 'Accepted')).toBeVisible();

  await openChange(1);
  await search().fill(names.e4.last);
  await expect(option('e4')).toContainText('Same affiliation as an author: needs a written reason');
  await option('e4').click();
  const dialog = page.getByRole('dialog', { name: 'Change Evaluator 1' });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('listbox')).toHaveCount(0); // the picker closed when the dialog opened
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

  await expect(nameButton(1, 'e4', 'Invited')).toBeVisible();
  await page.reload();
  await expect(nameButton(1, 'e4', 'Invited')).toBeVisible();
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

test('a running round shows "Reviewing" and "Accepted", still changeable', async () => {
  await showPaper(running);
  await expect(
    row(running).getByRole('button', { name: `Evaluator 1, ${full(names.e5)}, Reviewing` }),
  ).toBeVisible();
  await expect(
    row(running).getByRole('button', { name: `Evaluator 2, ${full(names.e6)}, Accepted` }),
  ).toBeVisible();
  await expect(row(running).getByRole('button', { name: /actions$/ })).toHaveCount(2);
  expect(await axe()).toEqual([]); // state: reviewing
});

test('a finished round is read-only: names with badges, no menu, no way to assign', async () => {
  await showPaper(finished);
  await expect(row(finished).getByText('Submitted', { exact: true })).toHaveCount(2);
  await expect(row(finished).getByRole('button', { name: /actions$/ })).toHaveCount(0);
  await expect(row(finished).getByRole('button', { name: /^Assign evaluator/ })).toHaveCount(0);
  expect(await axe()).toEqual([]); // state: read-only
  await row(finished)
    .getByRole('button', { name: `Evaluator 1, ${full(names.e1)}, Submitted` })
    .click();
  const profile = page.getByRole('dialog', { name: 'Evaluator 1 profile' });
  await expect(profile).toContainText('can no longer be changed');
  await expect(profile.getByRole('button')).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('an unscreened manuscript shows one quiet "Screen first" link instead of disabled controls', async () => {
  await showPaper(unscreened);
  const target = row(unscreened);
  await expect(target.getByRole('combobox')).toHaveCount(0);
  await expect(target.getByRole('button')).toHaveCount(0);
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

test('layout guard: no horizontal overflow at 1280 px and wider, short rows, a wide title, one-line badges', async () => {
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/admin/papers'); // the full first page: every title, e-mail and status the run has created
    await expect(row(finished)).toBeVisible();
    const layout = await measure();
    expect(layout.pageOverflow, `page overflow at ${width}`).toBeLessThanOrEqual(0);
    expect(layout.tableOverflow, `table overflow at ${width}`).toBeLessThanOrEqual(0.5);

    const columns = page.getByRole('columnheader');
    await expect(columns).toHaveCount(5);
    for (let i = 0; i < 5; i += 1) {
      const box = (await columns.nth(i).boundingBox())!;
      expect(box.x + box.width, `column ${i} is on screen at ${width}`).toBeLessThanOrEqual(width);
    }
    expect((await columns.nth(1).boundingBox())!.width).toBeGreaterThanOrEqual(318); // title ≈ 320
    const evaluatorsWidth = (await columns.nth(2).boundingBox())!.width;
    expect(Math.round(evaluatorsWidth)).toBe(280);
    await expect(
      row(finished)
        .getByText(/\d{4}$/)
        .first(),
    ).toBeVisible(); // the submitted date

    // rows with two evaluators stay short (this is what regressed to 500 px before)
    for (const p of [paper, running, finished]) {
      await expect(row(p).locator('[data-slot]')).toHaveCount(2);
      expect(await height(row(p)), `row ${p.paperCode} at ${width}`).toBeLessThan(120);
    }
    // no row of the page is tall, and every status badge sits on one line
    const sizes = await page.locator('tbody tr').evaluateAll((rows) =>
      rows.map((r) => ({
        row: r.getBoundingClientRect().height,
        badge: r.querySelector('td:last-child span')!.getBoundingClientRect().height,
      })),
    );
    for (const size of sizes) {
      expect(size.row).toBeLessThan(120);
      expect(size.badge).toBeLessThan(26);
    }
    // each slot is a single line of the same height
    for (const slot of await row(running).locator('[data-slot]').all()) {
      expect(Math.round(await height(slot))).toBe(32);
    }
  }

  // between 1024 and 1279 px it is still a table without scrolling (the submitter moves under the title)
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto('/admin/papers');
  await expect(row(finished)).toBeVisible();
  await expect(page.getByRole('columnheader')).toHaveCount(4);
  await expect(row(finished)).toContainText(`${author.first} ${author.last} ·`);
  const narrowTable = await measure();
  expect(narrowTable.pageOverflow).toBeLessThanOrEqual(0);
  expect(narrowTable.tableOverflow).toBeLessThanOrEqual(0.5);
});

test('search and status filter still work; below 1024 px each submission is a card with no horizontal scrolling', async () => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/admin/papers');
  await expect(page.getByRole('columnheader', { name: 'Evaluators' })).toBeVisible();
  await page.getByLabel('Search submissions').fill(paper.paperCode);
  await expect(page.getByRole('row')).toHaveCount(2); // header + the one match
  await page.getByLabel('Status').selectOption('AWAITING_REVIEWER_ASSIGNMENT');
  await expect(row(paper)).toBeVisible();

  for (const width of [1023, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/admin/papers');
    await expect(card(finished)).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    // the badge's screen-reader text once stretched the whole page on phones
    await expect(
      page.getByRole('navigation', { name: 'Portal sections' }).getByText('pending'),
    ).toHaveCount(1);
    expect((await measure()).pageOverflow, `page overflow at ${width}`).toBeLessThanOrEqual(0);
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
  await target.getByRole('button', { name: /^Evaluator 1, / }).click();
  const profile = page.getByRole('dialog', { name: 'Evaluator 1 profile' });
  const fits = (await profile.boundingBox())!;
  expect(fits.x).toBeGreaterThanOrEqual(0);
  expect(fits.x + fits.width).toBeLessThanOrEqual(390);
  await profile.getByRole('button', { name: 'Change' }).click();
  const picker = (await page.getByRole('dialog', { name: 'Change evaluator 1' }).boundingBox())!;
  expect(picker.x).toBeGreaterThanOrEqual(0);
  expect(picker.x + picker.width).toBeLessThanOrEqual(390);
  await expect(page.getByRole('listbox')).toBeVisible();
  expect(await axe()).toEqual([]);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 800 });
});
