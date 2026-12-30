import fs from 'node:fs';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import { linkFrom, waitForEmail } from './helpers/outbox';
import {
  PASSWORD,
  completeStepUpIfPrompted,
  ensureJournalSubjectCategory,
  fillProfile,
  fixture,
  loginAs,
  PHOTO,
} from './helpers/ui';

/**
 * The complete scholarly lifecycle, exactly as the five kinds of user experience it:
 * Admin invites evaluators → Author registers & submits → Admin screens & assigns → Evaluators review
 * (double-blind) → Admin decides → Author revises → Admin accepts → Admin publishes → public reads.
 */
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const TITLE = `Fault Tolerant Consensus For Asynchronous Networks ${stamp}`;
const ABSTRACT =
  'We present a leader-based consensus protocol that remains safe under asynchrony and live under partial synchrony, with a new proof technique for view changes.';
const DOI = `10.5555/e2e.${stamp}`;

const author = {
  email: `ada.${stamp}@lovelace-institute.example.test`,
  first: 'Ada',
  last: 'Lovelace',
  affiliation: 'Analytical Engine Institute',
  country: 'United Kingdom',
};
const rev1 = {
  email: `alan.${stamp}@turing-college.example.test`,
  first: 'Alan',
  last: 'Turing',
  affiliation: 'Turing College',
  country: 'United Kingdom',
};
const rev2 = {
  email: `claude.${stamp}@shannon-labs.example.test`,
  first: 'Claude',
  last: 'Shannon',
  affiliation: 'Shannon Labs',
  country: 'United States',
};

const CONFIDENTIAL_1 = `CONFIDENTIAL-NOTE-ONE-${stamp}`;
const CONFIDENTIAL_2 = `CONFIDENTIAL-NOTE-TWO-${stamp}`;

let browserRef: Browser;
let admin: Page;
let authorPage: Page;
let r1: Page;
let r2: Page;
let publicPage: Page;
const contexts: BrowserContext[] = [];
let paperUrl = '';
let assignmentUrls: { r1?: string; r2?: string } = {};

declare global {
  interface Window {
    shownMessages?: Array<{ role: string | null; text: string }>;
  }
}

async function newActor(): Promise<Page> {
  const context = await browserRef.newContext({ acceptDownloads: true });
  contexts.push(context);
  // Toasts disappear after 5 seconds, which a slow browser can miss: note each one the moment it is shown.
  await context.addInitScript(() => {
    const shown: NonNullable<Window['shownMessages']> = (window.shownMessages = []);
    new MutationObserver((changes) => {
      for (const node of changes.flatMap((change) => [...change.addedNodes])) {
        if (
          node instanceof HTMLElement &&
          node.matches('[role="status"], [role="alert"]') &&
          node.checkVisibility()
        )
          shown.push({ role: node.getAttribute('role'), text: node.innerText });
      }
    }).observe(document, { childList: true, subtree: true });
  });
  return context.newPage();
}

/** Waits until a message with this role and text has been shown since the page was loaded. */
async function messageShown(page: Page, role: string, text: string | RegExp): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.shownMessages))
    .toContainEqual({ role, text: expect.stringMatching(text) });
}

async function toastText(page: Page, text: string | RegExp): Promise<void> {
  await messageShown(page, 'status', text);
}

/** Error toasts are announced as alerts (assertive live region), successes as status. */
async function errorToastText(page: Page, text: string | RegExp): Promise<void> {
  await messageShown(page, 'alert', text);
}

async function readDownload(
  page: Page,
  trigger: () => Promise<void>,
): Promise<{ name: string; bytes: Buffer }> {
  const [download] = await Promise.all([page.waitForEvent('download'), trigger()]);
  const filePath = await download.path();
  return { name: download.suggestedFilename(), bytes: fs.readFileSync(filePath!) };
}

async function submitReview(
  page: Page,
  opts: { recommendation: RegExp; confidential: string; comment: string; score: number },
): Promise<void> {
  const criteria = [
    'Research Originality',
    'Technical Quality',
    'Methodology',
    'Results and Analysis',
    'Writing and Presentation',
    'References and Citations',
  ];
  for (const criterion of criteria) {
    const group = page.getByRole('group', { name: criterion, exact: true });
    await group
      .locator('label')
      .nth(opts.score - 1)
      .click();
  }
  await page.getByLabel('Feedback for the author').fill(opts.comment);
  await page.getByLabel('Confidential editorial comments').fill(opts.confidential);
  await page.getByRole('radio', { name: opts.recommendation }).check();
  await page.getByRole('button', { name: 'Submit review' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Submit and lock' }).click();
  await toastText(page, /Review submitted and locked/);
}

test.beforeAll(async ({ browser }) => {
  browserRef = browser;
  [admin, authorPage, r1, r2, publicPage] = await Promise.all([
    newActor(),
    newActor(),
    newActor(),
    newActor(),
    newActor(),
  ]);
});

test.afterAll(async () => {
  await Promise.all(contexts.map((c) => c.close()));
});

test.describe('1 · Editorial office builds the reviewer pool', () => {
  test('admin invites two evaluators by e-mail', async () => {
    await loginAs(admin, E2E.adminEmail, E2E.adminPassword, /\/admin$/);
    await ensureJournalSubjectCategory(admin);
    await admin.goto('/admin/evaluators');
    for (const [rev, discipline] of [
      [rev1, 'Computer Science'],
      [rev2, 'Information Theory'],
    ] as const) {
      await admin.getByRole('button', { name: 'Invite reviewer' }).click();
      const dialog = admin.getByRole('dialog');
      await dialog.getByLabel('Academic e-mail address').fill(rev.email);
      await dialog.getByLabel('Discipline (optional)').fill(discipline);
      await dialog.getByRole('button', { name: 'Send invitation' }).click();
      await completeStepUpIfPrompted(admin);
      await toastText(admin, `Invitation sent to ${rev.email}`);
      await expect(dialog).toBeHidden();
    }
    await admin.getByRole('tab', { name: 'Account invitations' }).click();
    await expect(admin.getByRole('row', { name: new RegExp(rev1.email) })).toContainText('Pending');
    await expect(admin.getByRole('row', { name: new RegExp(rev2.email) })).toContainText('Pending');
  });

  test('each evaluator activates their account from the secure e-mail link', async () => {
    for (const [page, rev] of [
      [r1, rev1],
      [r2, rev2],
    ] as const) {
      const mail = await waitForEmail(rev.email, 'invitation');
      await page.goto(linkFrom(mail, /https?:\/\/\S*accept-invitation\?token=[a-f0-9]+/));
      await fillProfile(page, {
        firstName: rev.first,
        lastName: rev.last,
        affiliation: rev.affiliation,
        country: rev.country,
        password: PASSWORD,
      });
      await page.locator('input[type="file"]').setInputFiles(PHOTO);
      await page.getByRole('button', { name: /accept appointment/i }).click();
      await expect(page).toHaveURL(/\/login/);
      await loginAs(page, rev.email, PASSWORD, /\/evaluator$/);
      await expect(
        page.getByRole('heading', { name: new RegExp(`Welcome, .*${rev.last}`) }),
      ).toBeVisible();
    }
  });

  test('the invitation link is single-use', async () => {
    const mail = await waitForEmail(rev1.email, 'invitation');
    const replay = await (await browserRef.newContext()).newPage();
    await replay.goto(linkFrom(mail, /https?:\/\/\S*accept-invitation\?token=[a-f0-9]+/));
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
    await expect(replay).not.toHaveURL(/\/login/);
    await replay.context().close();
  });
});

test.describe('2 · Author registers, verifies and submits', () => {
  test('registers publicly and verifies the e-mail address', async () => {
    await authorPage.goto('/register');
    await fillProfile(authorPage, {
      firstName: author.first,
      lastName: author.last,
      email: author.email,
      affiliation: author.affiliation,
      country: author.country,
      password: PASSWORD,
    });
    await authorPage.getByRole('button', { name: 'Create Author Account' }).click();
    await expect(authorPage).toHaveURL(/\/author$/);

    const mail = await waitForEmail(author.email, 'verif');
    await authorPage.goto(linkFrom(mail, /https?:\/\/\S*verify-email\?token=[a-f0-9]+/));
    await expect(authorPage.getByText('Email Verified Successfully')).toBeVisible();

    // the verified state is reflected without signing in again
    await authorPage.goto('/author');
    await expect(authorPage).toHaveURL(/\/author$/);
    await expect(authorPage.getByText(/institutional email verification pending/i)).toHaveCount(0);
  });

  test('walks the submission wizard: details, co-author, files, validation, submit', async () => {
    await authorPage.goto('/author/submit/journal');

    // Step 1 — paper position (journal + subject area; no volume/issue preference)
    const journalSelect = authorPage.getByLabel('Journal *');
    await expect.poll(() => journalSelect.locator('option').count()).toBeGreaterThan(1); // the default journal has loaded (any name — e2e seeds its own)
    await journalSelect.selectOption({ index: 1 });
    const categorySelect = authorPage.getByLabel('Subject Area *');
    await expect(categorySelect).toContainText('Computer Science');
    await categorySelect.selectOption({ label: 'Computer Science' });
    await authorPage.getByRole('button', { name: 'Continue' }).click();

    // Step 2 — details
    await authorPage.getByPlaceholder(/Advances in Quantum Error Correction/).fill(TITLE);
    await authorPage.getByPlaceholder(/Provide a comprehensive summary/).fill(ABSTRACT);
    await authorPage.getByPlaceholder('Type a keyword and press Add...').fill('consensus');
    await authorPage.getByRole('button', { name: /^add$/i }).click();
    await authorPage.getByRole('button', { name: 'Create Draft & Continue' }).click();

    // Step 3 — authors and files together (corresponding author = Ada)
    await authorPage.getByRole('button', { name: 'Add Author' }).click();
    const modal = authorPage.locator('form').filter({ hasText: 'Email Address' });
    const text = modal.locator('input[type="text"]');
    await text.nth(0).fill(author.first);
    await text.nth(1).fill(author.last);
    await modal.locator('input[type="email"]').fill(author.email);
    await text.nth(2).fill(author.affiliation);
    await text.nth(3).fill(author.country);
    await modal.locator('button[type="submit"]').click();
    await expect(authorPage.getByText(`${author.first} ${author.last}`).first()).toBeVisible();

    await authorPage.locator('#manuscript-file-picker').setInputFiles(fixture('manuscript.pdf'));
    await authorPage
      .locator('#blinded-manuscript-file-picker')
      .setInputFiles(fixture('manuscript-blinded.pdf'));
    await authorPage.getByRole('checkbox', { name: /confirm.*blinded/i }).check();
    await authorPage.getByRole('button', { name: 'Upload & Save Version' }).click();
    await authorPage.getByRole('button', { name: 'Continue to Final Review' }).click();

    // Step 4 — validation checklist, then submit
    await authorPage.getByRole('button', { name: 'Confirm & Submit Manuscript' }).click();
    await expect(
      authorPage.getByRole('heading', { name: 'Manuscript Successfully Submitted!' }),
    ).toBeVisible();
    await expect(authorPage.getByText(/Paper Code: JRN-\d{4}-\d{4}/)).toBeVisible();
    await authorPage.getByRole('button', { name: 'View Submission' }).click();
    await expect(authorPage).toHaveURL(/\/author\/papers\/[0-9a-f-]{36}$/);
    paperUrl = new URL(authorPage.url()).pathname;
    await expect(authorPage.getByRole('heading', { name: TITLE })).toBeVisible();
    await expect(authorPage.getByText('SUBMITTED', { exact: true }).first()).toBeVisible();
    await waitForEmail(author.email, 'submission received');
  });

  test('the author can download their own manuscript through the authenticated download button', async () => {
    await authorPage.goto(paperUrl);
    const file = await readDownload(authorPage, () =>
      authorPage.getByRole('button', { name: 'Manuscript', exact: true }).first().click(),
    );
    expect(file.name).toMatch(/^JRN-\d{4}-\d{4}-v1\.pdf$/);
    expect(file.bytes.subarray(0, 4).toString()).toBe('%PDF');
  });
});

test.describe('3 · Editorial screening and reviewer assignment', () => {
  test('admin sees the new submission, screens it and assigns two evaluators', async () => {
    await admin.goto('/admin/papers');
    await admin.getByRole('link', { name: TITLE }).click();
    await expect(admin.getByRole('heading', { name: TITLE })).toBeVisible();
    // editors see author identities (evaluators never do)
    await expect(admin.getByText(`${author.first} ${author.last}`).first()).toBeVisible();

    await admin.getByRole('button', { name: 'Desk screening' }).click();
    await admin.getByRole('dialog').getByRole('button', { name: 'Send to review' }).click();
    await toastText(admin, /sent to reviewer assignment/i);

    await admin.getByRole('button', { name: 'Assign reviewers' }).first().click();
    const dialog = admin.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: `Select ${rev1.first} ${rev1.last}` }).check();
    await dialog.getByRole('checkbox', { name: `Select ${rev2.first} ${rev2.last}` }).check();
    await expect(dialog.getByText('2/2 selected')).toBeVisible();
    await dialog.getByRole('button', { name: 'Send invitations' }).click();
    await toastText(admin, /invitations dispatched/i);

    await admin.getByRole('tab', { name: /^Reviewers/ }).click();
    await expect(admin.getByRole('row', { name: new RegExp(rev1.email) })).toContainText('Invited');
    await expect(admin.getByRole('row', { name: new RegExp(rev2.email) })).toContainText('Invited');
  });

  test('evaluators receive blinded invitations — the author’s identity is never disclosed', async () => {
    for (const rev of [rev1, rev2]) {
      const mail = await waitForEmail(rev.email, 'invitation to review');
      const everything = `${mail.subject}${mail.text}${mail.html}`;
      expect(everything).toContain(TITLE);
      expect(everything).not.toMatch(/Ada|Lovelace|Analytical Engine|lovelace-institute/);
    }
  });
});

test.describe('4 · Double-blind peer review', () => {
  test('evaluator 1 accepts straight from the e-mail link (token flow, no sign-in required)', async () => {
    const mail = await waitForEmail(rev1.email, 'invitation to review');
    const anonymous = await (await browserRef.newContext()).newPage();
    await anonymous.goto(linkFrom(mail, /https?:\/\/\S*evaluator\/invitations\/[a-f0-9]{64}/));
    await expect(anonymous.getByRole('heading', { name: TITLE })).toBeVisible();
    await expect(
      anonymous.getByText(/Author names and affiliations are never shown/),
    ).toBeVisible();
    await expect(anonymous.getByText(/Lovelace/)).toHaveCount(0);
    await anonymous.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(anonymous.getByTestId('invitation-outcome')).toHaveText(/invitation accepted/i);
    await anonymous.context().close();
  });

  test('evaluator 2 accepts inside the portal and the review round starts', async () => {
    await r2.goto('/evaluator/assignments');
    await r2.getByRole('tab', { name: /Invitations/ }).click();
    await r2.getByRole('link', { name: TITLE }).click();
    assignmentUrls.r2 = new URL(r2.url()).pathname;
    await r2.getByRole('button', { name: 'Accept invitation' }).click();
    await toastText(r2, /review round has started/i);
    await expect(r2.getByText('Accepted', { exact: true }).first()).toBeVisible();

    // the admin's paper moved to UNDER REVIEW automatically
    await admin.goto(paperUrl.replace('/author/papers/', '/admin/papers/'));
    await expect(admin.getByText('UNDER REVIEW', { exact: true }).first()).toBeVisible();
  });

  test('evaluators read only the anonymised file and see no author information', async () => {
    await r1.goto('/evaluator/assignments');
    await r1.getByRole('link', { name: TITLE }).click();
    assignmentUrls.r1 = new URL(r1.url()).pathname;
    await expect(r1.getByText(/Lovelace|Analytical Engine|lovelace-institute/)).toHaveCount(0);

    const file = await readDownload(r1, () =>
      r1.getByRole('button', { name: /download anonymised manuscript/i }).click(),
    );
    expect(file.name).toMatch(/-blinded\.pdf$/);
    expect(file.bytes.subarray(0, 4).toString()).toBe('%PDF');
    expect(file.bytes.toString('latin1')).not.toContain('Ada Lovelace');
  });

  test('keyboard focus in the review form is never hidden behind the sticky action bar', async () => {
    await r1.goto(assignmentUrls.r1!);
    await r1.locator('input[name="score-RESEARCH_ORIGINALITY"]').first().focus();
    const hidden: string[] = [];
    let stops = 0;
    for (; stops < 30; stops += 1) {
      const stop = await r1.evaluate(async () => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const focused = document.activeElement!;
        const bar = document.querySelector('form .sticky')!;
        const box = (focused.closest('label') ?? focused).getBoundingClientRect();
        return {
          name: focused.getAttribute('name') ?? focused.getAttribute('aria-label') ?? focused.id,
          reachedBar: bar.contains(focused),
          covered: box.top >= bar.getBoundingClientRect().top, // entirely (WCAG 2.4.11)
        };
      });
      if (stop.reachedBar) break;
      if (stop.covered) hidden.push(stop.name);
      await r1.keyboard.press('Tab');
    }
    expect(stops).toBeGreaterThan(12); // six scores, their remarks, and the written evaluation
    expect(stops).toBeLessThan(30); // the action bar was reached
    expect(hidden).toEqual([]);
  });

  test('evaluator 1 validates the scorecard, autosaves a draft, then submits and locks', async () => {
    await r1.goto(assignmentUrls.r1!);
    // incomplete submissions are blocked client-side with specific messages
    await r1.getByRole('button', { name: 'Submit review' }).click();
    await expect(r1.getByText('Select a score from 1 to 5.').first()).toBeVisible();
    await expect(r1.getByText('Choose a recommendation.')).toBeVisible();

    // drafts autosave
    await r1.getByLabel('Feedback for the author').fill('Work in progress draft text');
    await expect(r1.getByText(/Draft saved/)).toBeVisible({ timeout: 10_000 });
    await r1.reload();
    await expect(r1.getByLabel('Feedback for the author')).toHaveValue(
      'Work in progress draft text',
    );

    await submitReview(r1, {
      recommendation: /^Accept$/,
      confidential: CONFIDENTIAL_1,
      score: 5,
      comment:
        'Excellent work. The proofs are rigorous, the evaluation is thorough and the exposition is clear throughout the manuscript.',
    });
    await expect(r1.getByText('Your submitted review')).toBeVisible();
    await expect(r1.getByText(/The other reviewer’s review is sealed/)).toBeVisible();
    // the form is gone: a locked review cannot be edited
    await expect(r1.getByRole('button', { name: 'Submit review' })).toHaveCount(0);
  });

  test('evaluator 2 submits; both reviews unseal for each other — anonymously', async () => {
    await r2.goto(assignmentUrls.r2!);
    await expect(r2.getByText(/CONFIDENTIAL-NOTE/)).toHaveCount(0); // nothing of reviewer 1 is visible
    await submitReview(r2, {
      recommendation: /^Major revision$/,
      confidential: CONFIDENTIAL_2,
      score: 3,
      comment:
        'The idea is promising but the evaluation needs additional baselines, ablation studies and a clearer description of the experimental setup.',
    });

    await r2.reload();
    await expect(r2.getByText('Reviewer A’s review')).toBeVisible();
    await expect(r2.getByText(CONFIDENTIAL_1)).toHaveCount(0);
    await expect(r2.getByText(/Alan|Turing/)).toHaveCount(0);

    await r1.reload();
    await expect(r1.getByText('Reviewer B’s review')).toBeVisible();
    await expect(r1.getByText(CONFIDENTIAL_2)).toHaveCount(0);
    await expect(r1.getByText(/Claude|Shannon/)).toHaveCount(0);
  });
});

test.describe('5 · Editorial decision and revision cycle', () => {
  test('admin compares both reviews (with confidential notes) and requests a minor revision', async () => {
    await admin.goto(paperUrl.replace('/author/papers/', '/admin/papers/'));
    await expect(admin.getByText('DECISION PENDING', { exact: true }).first()).toBeVisible();
    await admin.getByRole('tab', { name: 'Reviews & decision' }).click();
    await expect(admin.getByText(`Slot 1 — ${rev1.first} ${rev1.last}`)).toBeVisible();
    await expect(admin.getByText(`Slot 2 — ${rev2.first} ${rev2.last}`)).toBeVisible();
    await expect(admin.getByText(CONFIDENTIAL_1)).toBeVisible();
    await expect(admin.getByText(CONFIDENTIAL_2)).toBeVisible();
    await expect(admin.getByText('Recommends: Accept')).toBeVisible();
    await expect(admin.getByText('Recommends: Major revision')).toBeVisible();

    await admin.getByRole('button', { name: 'Render decision' }).first().click();
    const dialog = admin.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Minor revision/ }).check();
    await dialog
      .getByLabel('Decision letter to the author')
      .fill(
        'Dear Dr. Lovelace, thank you for your submission. We invite a minor revision addressing the reviewers’ comments on the evaluation section.',
      );
    await dialog.getByRole('button', { name: 'Send decision' }).click();
    await toastText(admin, /decision recorded/i);
    await expect(admin.getByText('REVISION REQUIRED', { exact: true }).first()).toBeVisible();
  });

  test('author reads anonymised feedback — no reviewer identities, recommendations or confidential notes', async () => {
    await authorPage.goto(paperUrl);
    await expect(authorPage.getByText('A revision has been requested')).toBeVisible();
    await expect(authorPage.getByText('Decision: Minor revision')).toBeVisible();
    await expect(authorPage.getByText('Reviewer 1', { exact: true })).toBeVisible();
    await expect(authorPage.getByText('Reviewer 2', { exact: true })).toBeVisible();
    await expect(authorPage.getByText(/Excellent work\. The proofs are rigorous/)).toBeVisible();
    await expect(authorPage.getByText(/additional baselines, ablation studies/)).toBeVisible();
    const page = await authorPage.content();
    for (const secret of [
      CONFIDENTIAL_1,
      CONFIDENTIAL_2,
      'Alan',
      'Turing',
      'Claude',
      'Shannon',
      'turing-college',
      'shannon-labs',
      'Recommends',
    ]) {
      expect(page, `author page must not contain ${secret}`).not.toContain(secret);
    }
  });

  test('author submits an immutable version 2 with a response letter', async () => {
    await authorPage.getByRole('link', { name: 'Submit revision' }).click();
    await expect(authorPage).toHaveURL(/\/revision$/);

    // incomplete form → inline validation
    await authorPage.getByRole('button', { name: 'Submit revision' }).click();
    await expect(authorPage.getByText('The revised manuscript is required.')).toBeVisible();

    const files = authorPage.locator('input[type="file"]');
    await files.nth(0).setInputFiles(fixture('revised.pdf'));
    await files.nth(1).setInputFiles(fixture('revised-blinded.pdf'));
    await files.nth(2).setInputFiles(fixture('response-letter.pdf'));
    await authorPage
      .getByLabel('What did you change?')
      .fill(
        'We added three baselines, an ablation study and rewrote Section 4 following the reviewers’ detailed comments.',
      );
    await authorPage.getByRole('checkbox', { name: /confirm.*blinded/i }).check();
    await authorPage.getByRole('button', { name: 'Submit revision' }).click();

    await expect(authorPage).toHaveURL(new RegExp(`${paperUrl}$`));
    await expect(authorPage.getByText('REVISION SUBMITTED', { exact: true }).first()).toBeVisible();
    // immutability: v2 is added to the history and v1 is still there, untouched
    await expect(authorPage.getByText('Version 2', { exact: true }).first()).toBeVisible();
    await expect(authorPage.getByText('Version 1', { exact: true }).first()).toBeVisible();
    await expect(
      authorPage.getByRole('button', { name: 'Response letter', exact: true }),
    ).toBeVisible();
    await waitForEmail(author.email, 'revision received');
  });

  test('admin accepts the revision without a second review round', async () => {
    await admin.goto(paperUrl.replace('/author/papers/', '/admin/papers/'));
    await expect(admin.getByText('REVISION SUBMITTED', { exact: true }).first()).toBeVisible();
    await admin.getByRole('tab', { name: 'Reviews & decision' }).click();
    await admin.getByRole('button', { name: 'Decide without re-review' }).click();
    await toastText(admin, /editor-only decision round started/i);
    await expect(admin.getByText('DECISION PENDING', { exact: true }).first()).toBeVisible();

    await admin.getByRole('button', { name: 'Render decision' }).first().click();
    const dialog = admin.getByRole('dialog');
    await dialog.getByRole('radio', { name: /^Accept/ }).check();
    await dialog
      .getByLabel('Decision letter to the author')
      .fill(
        'Dear Dr. Lovelace, the revised manuscript satisfactorily addresses all comments and is accepted for publication.',
      );
    await dialog.getByRole('button', { name: 'Send decision' }).click();
    await expect(admin.getByText('ACCEPTED', { exact: true }).first()).toBeVisible();
  });
});

test.describe('6 · Production, publication and the public archive', () => {
  test('admin moves the accepted paper to production and publishes the camera-ready PDF', async () => {
    await admin.goto(paperUrl.replace('/author/papers/', '/admin/papers/'));
    await admin.getByRole('link', { name: 'Move to production' }).click();
    const dialog = admin.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Move to production' })).toBeVisible();
    await dialog.getByLabel('DOI (optional)').fill('not-a-doi');
    await expect(dialog.getByText(/DOI must look like/)).toBeVisible();
    await dialog.getByLabel('DOI (optional)').fill(DOI);
    // volumes and issues are chosen from a list now, never typed; left alone, the article is not in an issue
    await expect(dialog.getByRole('combobox', { name: 'Issue' })).toHaveValue('');
    await expect(dialog.getByLabel('Volume')).toHaveCount(0);
    await dialog.getByLabel('Article number').fill('A1');
    await dialog.getByLabel('Start page').fill('1');
    await dialog.getByLabel('End page').fill('14');
    await dialog.getByRole('button', { name: 'Move to production' }).click();
    await toastText(admin, /moved to production/i);

    const row = admin.getByRole('row', { name: new RegExp(TITLE) });
    await expect(row).toContainText('IN PRODUCTION');
    await row.getByRole('button', { name: 'Publish' }).click();
    const publishDialog = admin.getByRole('dialog');
    await publishDialog.locator('input[type="file"]').setInputFiles(fixture('not-a-pdf.pdf'));
    await publishDialog.getByRole('button', { name: 'Publish article' }).click();
    await completeStepUpIfPrompted(admin);
    await errorToastText(admin, /Invalid|signature|PDF/i);
    await publishDialog.locator('input[type="file"]').setInputFiles(fixture('camera-ready.pdf'));
    await publishDialog.getByRole('button', { name: 'Publish article' }).click();
    await completeStepUpIfPrompted(admin);
    await toastText(admin, /published to the open-access archive/i);

    await admin.getByRole('tab', { name: 'Publications' }).click();
    await expect(admin.getByRole('row', { name: new RegExp(TITLE) })).toContainText('PUBLISHED');
  });

  test('anyone can find, read, cite and download the article without signing in', async () => {
    await publicPage.goto('/archive');
    await publicPage.getByLabel('Search articles').fill('Fault Tolerant Consensus');
    await publicPage.getByRole('button', { name: 'Search' }).click();
    const card = publicPage.getByRole('article').filter({ hasText: TITLE });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Ada Lovelace');
    await expect(card).not.toContainText(author.email);
    await card.getByRole('link', { name: TITLE }).click();

    await expect(publicPage.getByRole('heading', { name: TITLE })).toBeVisible();
    await expect(publicPage.getByText('Analytical Engine Institute')).toBeVisible();
    await expect(publicPage.getByRole('link', { name: new RegExp(DOI) })).toBeVisible();

    const pdf = await readDownload(publicPage, () =>
      publicPage.getByRole('link', { name: 'Download PDF' }).click(),
    );
    expect(pdf.bytes.subarray(0, 4).toString()).toBe('%PDF');
    // the public file is exactly the camera-ready PDF the editor published (not a manuscript version)
    expect(pdf.bytes.equals(fs.readFileSync(fixture('camera-ready.pdf')))).toBe(true);

    await expect(publicPage.getByRole('tabpanel')).toContainText('Lovelace, A. (');
    await expect(publicPage.getByRole('tabpanel')).toContainText(`https://doi.org/${DOI}`);
    await publicPage.getByRole('tab', { name: 'BibTeX' }).click();
    await expect(publicPage.getByRole('tabpanel')).toContainText('@article{lovelace');
    await expect(publicPage.getByRole('tabpanel')).toContainText(`doi = {${DOI}}`);
  });

  test('the author is notified of publication and the admin audit log recorded the journey', async () => {
    await authorPage.goto('/author');
    await expect(authorPage.getByTestId('unread-badge')).toBeVisible();
    await authorPage.getByRole('button', { name: /Notifications, \d+ unread/ }).click();
    await expect(authorPage.getByText('Your article has been published')).toBeVisible();
    await authorPage.getByText('Your article has been published').click();
    await expect(authorPage).toHaveURL(/\/archive\/[0-9a-f-]{36}$/);
    await waitForEmail(author.email, 'published');

    await admin.goto('/admin/audit-logs');
    await admin.getByRole('button', { name: 'More filters' }).click();
    await admin.getByLabel('Action', { exact: true }).selectOption('PUBLICATION_PUBLISHED');
    await expect(
      admin.getByRole('row').filter({ hasText: 'Publication published' }).first(),
    ).toBeVisible();
    await admin.getByLabel('Action', { exact: true }).selectOption('EDITORIAL_DECISION_RENDERED');
    await expect(
      admin.getByRole('row').filter({ hasText: 'Editorial decision rendered' }),
    ).toHaveCount(2);
  });
});
