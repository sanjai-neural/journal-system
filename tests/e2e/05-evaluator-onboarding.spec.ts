import fs from 'node:fs';
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { E2E } from '../../playwright.config';
import {
  API,
  bearer,
  loginAdmin,
  newApi,
  submitApplication,
  unwrap,
  type Actor,
} from './helpers/api';
import { linkFrom, readOutbox, waitForEmail } from './helpers/outbox';
import {
  completeStepUpIfPrompted,
  PASSWORD,
  fillProfile,
  fixture,
  loginAs,
  PHOTO,
} from './helpers/ui';

/**
 * Evaluator onboarding, end to end, as real people experience it:
 *   applicant applies → admin reviews and approves → applicant accepts the e-mailed invitation → signs in as an evaluator.
 * Evaluators never self-register: nothing exists for the applicant until an editor approves.
 */
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const applicant = {
  email: `margaret.${stamp}@draper-applicants.example.test`,
  first: 'Margaret',
  last: 'Hamilton',
  affiliation: 'Draper Laboratory',
  discipline: 'Software Engineering',
};
const declined = {
  email: `declined.${stamp}@applicants-two.example.test`,
  first: 'Dana',
  last: 'Declined',
};
const INTERNAL_NOTE = `INTERNAL-ONLY-${stamp}: publication record does not match the stated discipline`;

let browserRef: Browser;
let admin: Page;
let api: APIRequestContext;
let adminToken: Actor;
const contexts: BrowserContext[] = [];

async function newPage(): Promise<Page> {
  const context = await browserRef.newContext({ acceptDownloads: true });
  contexts.push(context);
  return context.newPage();
}

const toast = (page: Page, text: string | RegExp) =>
  expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();

async function openApplication(
  page: Page,
  tab: RegExp,
  who: string,
  button: 'Review' | 'View',
): Promise<void> {
  await page.goto('/admin/applications');
  await page.getByRole('tab', { name: tab }).click();
  await page.getByRole('button', { name: new RegExp(`${button} application from ${who}`) }).click();
  await expect(
    page.getByRole('dialog', { name: new RegExp(`Application from ${who}`) }),
  ).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  browserRef = browser;
  api = await newApi();
  adminToken = await loginAdmin(api);
  admin = await newPage();
});

test.afterAll(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  await api.dispose();
});

test.describe('1 · an applicant applies on the public page', () => {
  test('the page explains the programme and offers an accessible application form', async () => {
    const visitor = await newPage();
    await visitor.goto('/become-an-evaluator');
    await expect(
      visitor.getByRole('heading', { level: 1, name: 'Become a reviewer' }),
    ).toBeVisible();
    for (const heading of [
      'What reviewing with us looks like',
      'Who can apply',
      'How it works',
      'Frequently asked questions',
      'Apply now',
    ]) {
      await expect(visitor.getByRole('heading', { level: 2, name: heading })).toBeVisible();
    }
    // the FAQ is real disclosure content, not decoration
    await visitor.getByText('Who can see my CV?').click();
    await expect(visitor.getByText(/recorded in the audit log/)).toBeVisible();
    // the administrator area is never advertised here
    expect(await visitor.locator('a[href^="/admin"]').count()).toBe(0);
  });

  test('an incomplete form is refused with a focused, linked error summary and nothing is sent', async () => {
    const visitor = await newPage();
    const sent: string[] = [];
    visitor.on(
      'request',
      (r) => r.url().includes('/public/evaluator-applications') && sent.push(r.method()),
    );
    await visitor.goto('/become-an-evaluator#apply');
    await visitor.getByRole('button', { name: 'Send application' }).click();
    const summary = visitor.getByRole('alert');
    await expect(summary).toBeFocused();
    await expect(summary).toContainText('Please correct the following');
    await expect(summary.getByRole('link', { name: 'Curriculum vitae' })).toBeVisible();
    await expect(summary.getByRole('link', { name: 'Declaration' })).toBeVisible();
    expect(sent).toEqual([]);
  });

  test('submitting a complete application shows a confirmation, e-mails the applicant and creates no account', async () => {
    const visitor = await newPage();
    await visitor.goto('/become-an-evaluator#apply');
    await visitor.getByLabel('First name').fill(applicant.first);
    await visitor.getByLabel('Last name').fill(applicant.last);
    await visitor.getByLabel('E-mail address').fill(applicant.email);
    await visitor.getByLabel('Affiliation').fill(applicant.affiliation);
    await visitor.getByLabel('Discipline').fill(applicant.discipline);
    await visitor.getByLabel('Keywords').fill('flight software, reliability, systems engineering');
    await visitor.getByLabel('ORCID iD (optional)').fill('0000-0002-1825-0097');
    await visitor
      .locator('input[type="file"][accept*="pdf"]')
      .setInputFiles(fixture('manuscript.pdf'));
    await visitor.locator('input[type="file"][accept^="image"]').setInputFiles(PHOTO);
    await visitor.getByLabel(/I declare that I have no conflict/).check();
    await visitor.getByRole('button', { name: 'Send application' }).click();

    const confirmation = visitor.getByRole('heading', { name: 'Application received' });
    await expect(confirmation).toBeVisible();
    await expect(confirmation).toBeFocused();
    await expect(visitor.getByText(/No account has been created/)).toBeVisible();

    const mail = await waitForEmail(applicant.email, 'received your application');
    expect(mail.text).toContain('Margaret');
    expect(mail.text).not.toMatch(/token=/);

    // not an account: the evaluator sign-in page refuses these details exactly like any wrong password
    await loginAs(visitor, applicant.email, PASSWORD, /\/evaluator\/login$/, 'evaluator');
    await expect(visitor.getByRole('alert')).toHaveText('Invalid email or password.');
  });

  test('a repeat application for the same address looks identical but is not duplicated and sends nothing', async () => {
    const before = readOutbox().filter((m) => m.to.toLowerCase() === applicant.email).length;
    const visitor = await newPage();
    await visitor.goto('/become-an-evaluator#apply');
    await visitor.getByLabel('First name').fill(applicant.first);
    await visitor.getByLabel('Last name').fill(applicant.last);
    await visitor.getByLabel('E-mail address').fill(applicant.email);
    await visitor.getByLabel('Affiliation').fill(applicant.affiliation);
    await visitor.getByLabel('Discipline').fill(applicant.discipline);
    await visitor.getByLabel('Keywords').fill('reliability');
    await visitor
      .locator('input[type="file"][accept*="pdf"]')
      .setInputFiles(fixture('manuscript.pdf'));
    await visitor.locator('input[type="file"][accept^="image"]').setInputFiles(PHOTO);
    await visitor.getByLabel(/I declare that I have no conflict/).check();
    await visitor.getByRole('button', { name: 'Send application' }).click();
    await expect(visitor.getByRole('heading', { name: 'Application received' })).toBeVisible();

    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(readOutbox().filter((m) => m.to.toLowerCase() === applicant.email).length).toBe(before);
    const queue = await unwrap<{ items: unknown[] }>(
      await api.get(
        `${API}/admin/evaluator-applications?q=${encodeURIComponent(applicant.email)}`,
        { headers: bearer(adminToken) },
      ),
      'queue lookup',
    );
    expect(queue.items).toHaveLength(1);
  });
});

test.describe('2 · the administrator reviews and approves', () => {
  test('signs in on the editorial page and sees the waiting application in the navigation and the queue', async () => {
    await loginAs(admin, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
    const nav = admin.getByRole('navigation', { name: 'Portal sections' });
    await expect(nav.getByRole('link', { name: /Applications/ })).toContainText(/\d+\s*pending/);
    await nav.getByRole('link', { name: /Applications/ }).click();
    await expect(admin).toHaveURL(/\/admin\/applications$/);
    await expect(
      admin.getByRole('heading', { level: 1, name: 'Reviewer applications' }),
    ).toBeVisible();
    const row = admin.getByRole('row', { name: new RegExp(applicant.email) });
    await expect(row).toContainText('Margaret Hamilton');
    await expect(row).toContainText('PENDING');
  });

  test('reads the application, downloads the CV through the authenticated route and records internal notes', async () => {
    await openApplication(admin, /^Pending/, 'Margaret Hamilton', 'Review');
    const dialog = admin.getByRole('dialog', { name: /Application from Margaret Hamilton/ });
    await expect(dialog).toContainText(applicant.affiliation);
    await expect(dialog).toContainText('0000-0002-1825-0097');
    await expect(dialog).toContainText('flight software');
    await expect(dialog).toContainText('Confirmed on');

    const [download] = await Promise.all([
      admin.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Download CV' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^application-Hamilton-[0-9a-f]{8}\.pdf$/);
    expect(
      fs
        .readFileSync((await download.path()) as string)
        .subarray(0, 4)
        .toString(),
    ).toBe('%PDF');

    await dialog
      .getByLabel('Internal notes')
      .fill('Strong flight-software record; welcome on the panel.');
  });

  test('approving asks for confirmation, creates the invitation and moves the application to Approved', async () => {
    const dialog = admin.getByRole('dialog', { name: /Application from Margaret Hamilton/ });
    await dialog.getByRole('button', { name: /Approve and send invitation/ }).click();
    const confirm = admin.getByRole('dialog', { name: 'Approve this application?' });
    await expect(confirm).toContainText(applicant.email);
    await confirm.getByRole('button', { name: 'Approve and send invitation', exact: true }).click();
    await completeStepUpIfPrompted(admin);
    await toast(admin, /Application approved/);

    await admin.getByRole('tab', { name: /^Approved/ }).click();
    await expect(admin.getByRole('row', { name: new RegExp(applicant.email) })).toContainText(
      'APPROVED',
    );
    await admin.getByRole('tab', { name: /^Pending/ }).click();
    await expect(admin.getByRole('row', { name: new RegExp(applicant.email) })).toHaveCount(0);
  });
});

test.describe('3 · the applicant accepts the invitation and signs in as an evaluator', () => {
  test('the e-mailed invitation opens the evaluator activation page and creates the account', async () => {
    const mail = await waitForEmail(applicant.email, 'invitation');
    expect(mail.text).toContain('Margaret Hamilton');
    expect(mail.text).toContain('approved your application');

    const person = await newPage();
    await person.goto(
      linkFrom(mail, /https?:\/\/\S*\/evaluator\/accept-invitation\?token=[a-f0-9]+/),
    );
    await expect(person).toHaveURL(/\/evaluator\/accept-invitation$/); // the token is scrubbed from the address bar
    await fillProfile(person, {
      firstName: 'Margaret',
      lastName: 'Hamilton',
      affiliation: applicant.affiliation,
      country: 'United States',
      password: PASSWORD,
    });
    await person.locator('input[type="file"]').setInputFiles(PHOTO);
    await person.getByRole('button', { name: /accept appointment/i }).click();

    await expect(person).toHaveURL(/\/evaluator\/login$/);
    await expect(person.getByRole('status')).toContainText('Invitation accepted successfully');
    await loginAs(person, applicant.email, PASSWORD, /\/evaluator$/, 'evaluator');
    await expect(
      person.getByRole('heading', { level: 1, name: /Welcome,.*Hamilton/ }),
    ).toBeVisible();
  });

  test('the same credentials are refused on the author and administrator pages, and the link cannot be reused', async () => {
    for (const portal of ['author', 'admin'] as const) {
      const stranger = await newPage();
      await stranger.goto(`/${portal}/login`);
      await stranger.getByLabel('Email address').fill(applicant.email);
      await stranger.getByLabel(/^Password/).fill(PASSWORD);
      await stranger
        .getByRole('main')
        .getByRole('button', { name: 'Sign in', exact: true })
        .click();
      await expect(stranger.getByRole('alert')).toHaveText('Invalid email or password.');
    }
    const mail = await waitForEmail(applicant.email, 'invitation');
    const replay = await newPage();
    await replay.goto(
      linkFrom(mail, /https?:\/\/\S*\/evaluator\/accept-invitation\?token=[a-f0-9]+/),
    );
    await fillProfile(replay, {
      firstName: 'Mallory',
      lastName: 'Replay',
      affiliation: 'Evil',
      country: 'Nowhere',
      password: PASSWORD,
    });
    await replay.locator('input[type="file"]').setInputFiles(PHOTO);
    await replay.getByRole('button', { name: /accept appointment/i }).click();
    await expect(replay.getByRole('alert')).toBeVisible();
    await expect(replay).not.toHaveURL(/\/evaluator\/login/);
  });

  test('the administrator now sees the invitation as accepted', async () => {
    await openApplication(admin, /^Approved/, 'Margaret Hamilton', 'View');
    const dialog = admin.getByRole('dialog', { name: /Application from Margaret Hamilton/ });
    await expect(dialog).toContainText('Invitation accepted');
    await expect(dialog).toContainText('Strong flight-software record');
    await expect(dialog.getByRole('button', { name: /Approve|Reject/ })).toHaveCount(0); // a decision is final
  });
});

test.describe('4 · rejection is polite, private and final', () => {
  test('requires an internal reason, asks for confirmation, then e-mails a decline that never contains the notes', async () => {
    await submitApplication(api, {
      email: declined.email,
      first: declined.first,
      last: declined.last,
    });
    await openApplication(admin, /^Pending/, 'Dana Declined', 'Review');
    const dialog = admin.getByRole('dialog', { name: /Application from Dana Declined/ });

    await dialog.getByRole('button', { name: /^Reject/ }).click();
    await expect(dialog.getByText(/at least 10 characters/)).toBeVisible();
    await dialog.getByLabel('Internal notes').fill(INTERNAL_NOTE);
    await dialog.getByRole('button', { name: /^Reject/ }).click();
    const confirm = admin.getByRole('dialog', { name: 'Reject this application?' });
    await expect(confirm).toContainText('Your internal notes stay private');
    await confirm.getByRole('button', { name: 'Reject and notify' }).click();
    await toast(admin, /Application rejected/);

    const mail = await waitForEmail(declined.email, 'your application');
    expect(mail.text).toMatch(/not able to offer you a place/);
    expect(mail.text + mail.html).not.toContain('INTERNAL-ONLY');
    expect(mail.text).not.toMatch(/token=/);

    await admin.getByRole('tab', { name: /^Rejected/ }).click();
    await expect(admin.getByRole('row', { name: new RegExp(declined.email) })).toContainText(
      'REJECTED',
    );
  });

  test('the declined applicant has no account and cannot reapply during the cool-down (identical answer, nothing sent)', async () => {
    const before = readOutbox().filter((m) => m.to.toLowerCase() === declined.email).length;
    await submitApplication(api, {
      email: declined.email,
      first: declined.first,
      last: declined.last,
    }); // still answers 202
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(readOutbox().filter((m) => m.to.toLowerCase() === declined.email).length).toBe(before);
    const queue = await unwrap<{ counts: { PENDING: number }; items: Array<{ status: string }> }>(
      await api.get(`${API}/admin/evaluator-applications?q=${encodeURIComponent(declined.email)}`, {
        headers: bearer(adminToken),
      }),
      'queue lookup',
    );
    expect(queue.items.map((i) => i.status)).toEqual(['REJECTED']);
  });
});

test.describe('5 · every action is on the audit trail', () => {
  test('the audit log viewer shows the submission, CV download, approval and rejection', async () => {
    await admin.goto('/admin/audit-logs');
    await admin.getByRole('button', { name: 'More filters' }).click();
    for (const [action, label] of [
      ['EVALUATOR_APPLICATION_SUBMITTED', 'Evaluator application submitted'],
      ['EVALUATOR_APPLICATION_CV_DOWNLOADED', 'Evaluator application cv downloaded'],
      ['EVALUATOR_APPLICATION_APPROVED', 'Evaluator application approved'],
      ['EVALUATOR_APPLICATION_REJECTED', 'Evaluator application rejected'],
    ] as const) {
      await admin.getByLabel('Action', { exact: true }).selectOption(action);
      await expect(
        admin
          .getByRole('row')
          .filter({ hasText: new RegExp(label, 'i') })
          .first(),
        action,
      ).toBeVisible();
    }
  });
});
