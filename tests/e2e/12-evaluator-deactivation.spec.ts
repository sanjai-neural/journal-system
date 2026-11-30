import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import {
  API,
  apiLogin,
  bearer,
  loginAdmin,
  newApi,
  provisionEvaluator,
  registerVerifiedAuthor,
  unwrap,
  type Actor,
} from './helpers/api';
import { screenAssignAndAccept, submitManuscript, submitReviewViaApi } from './helpers/flow';
import { completeStepUpIfPrompted, loginAs, settleAnimations } from './helpers/ui';

/**
 * An evaluator who leaves while holding a review must not leave the paper waiting: deactivation cancels their open
 * assignments, the editor sees the empty slot, fills it through the existing replacement dialog, and the review completes.
 */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const TITLE = `A Paper Whose Reviewer Leaves Mid Review ${stamp}`;
const author = {
  first: 'Lena',
  last: 'Leavingwriter',
  email: `lena.${stamp}@leaving-authors.example.test`,
};

let leaving: Actor;
let partner: Actor;
let spare: Actor;
let paperId = '';
let assignments: [string, string];
let paperCode = '';

const axe = async (page: Page) => {
  await settleAnimations(page);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};

test.beforeAll(async () => {
  const api = await newApi();
  const admin = await loginAdmin(api);
  const writer = await registerVerifiedAuthor(api, author);
  leaving = await provisionEvaluator(api, admin, {
    email: `leaving.${stamp}@leaving-lab.example.test`,
    first: 'Lou',
    last: `Leaving${stamp}`,
  });
  partner = await provisionEvaluator(api, admin, {
    email: `partner.${stamp}@partner-lab.example.test`,
    first: 'Pat',
    last: `Partner${stamp}`,
  });
  spare = await provisionEvaluator(api, admin, {
    email: `spare.${stamp}@spare-lab.example.test`,
    first: 'Sam',
    last: `Spare${stamp}`,
  });
  const paper = await submitManuscript(api, writer, author, TITLE);
  paperId = paper.id;
  paperCode = paper.paperCode;
  assignments = await screenAssignAndAccept(api, admin, paper.id, [leaving, partner]);
  await api.dispose();
});

test('the editor deactivates the evaluator, sees the empty slot, and fills it through the existing dialog', async ({
  page,
}) => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  await page.goto('/admin/users');
  await page.getByLabel('Search').fill(leaving.email);
  await page.getByRole('button', { name: /^Deactivate Lou/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Reason/).fill('Left the editorial board and no longer reviews for us');
  await dialog.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await completeStepUpIfPrompted(page);

  // straight to the slots that now need someone
  const panel = page.getByRole('dialog', { name: /Review slots left empty by Lou/ });
  await expect(panel).toBeVisible();
  const slot = panel.getByRole('list', { name: 'Empty review slots' }).getByRole('listitem');
  await expect(slot).toHaveCount(1);
  await expect(slot).toContainText(TITLE);
  await expect(slot).toContainText(`${paperCode} · round 1 · slot 1`);
  expect(await axe(page), 'empty slots panel').toEqual([]);

  // the existing replacement dialog: the person who left is not offered, a colleague is
  await panel.getByRole('button', { name: `Replace reviewer: slot 1 of ${paperCode}` }).click();
  const replace = page.getByRole('dialog', { name: /Assign replacement for Slot 1/ });
  await expect(replace).toBeVisible();
  await replace.getByLabel('Filter evaluators').fill(`Spare${stamp}`);
  await expect(replace.getByRole('radio', { name: /Select Sam/ })).toBeVisible();
  await replace.getByLabel('Filter evaluators').fill(`Leaving${stamp}`);
  await expect(replace.getByRole('radio')).toHaveCount(0); // deactivated evaluators are not candidates
  await replace.getByLabel('Filter evaluators').fill(`Spare${stamp}`);
  await replace.getByRole('radio', { name: /Select Sam/ }).check();
  await replace.getByRole('button', { name: 'Assign replacement' }).click();

  // back on the list: nothing is waiting any more
  await expect(
    page
      .getByRole('dialog', { name: /Review slots left empty by Lou/ })
      .getByText('Every slot has a replacement'),
  ).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click(); // footer button; the header × has the same name
  await expect(page.getByRole('button', { name: /Replacements needed/ })).toHaveCount(0);
});

test('the paper is not stuck: the replacement accepts, both reviews arrive, and the paper reaches the decision stage', async () => {
  const api = await newApi();
  const admin = await loginAdmin(api);
  const detail = await unwrap<{
    rounds: Array<{
      assignments: Array<{
        id: string;
        slotNumber: number;
        status: string;
      }>;
    }>;
  }>(await api.get(`${API}/admin/papers/${paperId}`, { headers: bearer(admin) }), 'paper detail');
  const all = detail.rounds.flatMap((r) => r.assignments);
  expect(all.find((a) => a.slotNumber === 1 && a.status === 'CANCELLED')).toBeDefined(); // the leaver's record is kept
  const replacement = all.find((a) => a.slotNumber === 1 && a.status === 'INVITED');
  expect(replacement).toBeDefined();

  const spareSession = await apiLogin(api, spare.email, spare.password, 'EVALUATOR');
  const partnerSession = await apiLogin(api, partner.email, partner.password, 'EVALUATOR');
  await unwrap(
    await api.post(`${API}/evaluator/assignments/${replacement!.id}/respond`, {
      headers: bearer(spareSession),
      data: { action: 'ACCEPT' },
    }),
    'replacement accepts',
  );
  for (const [who, id] of [
    [partnerSession, assignments[1]],
    [spareSession, replacement!.id],
  ] as const) {
    await submitReviewViaApi(api, who, id, {
      recommendation: 'MINOR_REVISION',
      commentsForAuthor:
        'A careful piece of work; the evaluation needs one more baseline to be fully convincing to readers.',
      confidentialComments: `confidential-${stamp}`,
    });
  }
  const after = await unwrap<{ status: string }>(
    await api.get(`${API}/admin/papers/${paperId}`, { headers: bearer(admin) }),
    'paper after reviews',
  );
  expect(after.status).toBe('DECISION_PENDING');
  await api.dispose();
});

test('the deactivated reviewer is locked out, including through their old invitation e-mail and session', async () => {
  const api = await newApi();
  const signIn = await api.post(`${API}/auth/login`, {
    data: { email: leaving.email, password: leaving.password, portal: 'EVALUATOR' },
  });
  expect(signIn.status()).toBe(403);
  const old = await api.get(`${API}/evaluator/assignments`, { headers: bearer(leaving) });
  expect([401, 403]).toContain(old.status());
  await api.dispose();
});
