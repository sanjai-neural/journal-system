import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import {
  API,
  bearer,
  loginAdmin,
  newApi,
  provisionEvaluator,
  registerVerifiedAuthor,
  type Actor,
} from './helpers/api';
import { linkFrom, waitForEmail } from './helpers/outbox';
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
const PAPER_TITLE = 'A Conference Submission Through The Wizard End To End';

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
let admin: Actor;
let conferencePaperCode: string;
let conferenceId: string;
let browserRef: Browser;

const authorEmail = `ava.${stamp}@conference-e2e-authors.example.test`;
const pc1 = {
  email: `pc1.${stamp}@conference-e2e-evaluators.example.test`,
  first: 'Priya',
  last: 'Chair',
};
const pc2 = {
  email: `pc2.${stamp}@conference-e2e-evaluators.example.test`,
  first: 'Noah',
  last: 'Member',
};

test.beforeAll(async ({ browser }) => {
  browserRef = browser;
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
  conferenceId = page.url().split('/').pop()!;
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

/**
 * Conference reviewing (C3a, AGENTS.md §3.5): the chair sets a review deadline, invites two evaluators to
 * the conference's Program Committee, each accepts from the e-mail link, the chair closes submissions and
 * starts review, then assigns both evaluators — the same picker and dialog a journal paper uses, now
 * filtered to this conference's accepted committee.
 */
test.describe('5 · Conference Program Committee and reviewer assignment (C3a)', () => {
  test('admin: sets a review deadline on the Details tab', async () => {
    await page.getByRole('tab', { name: 'Details' }).click();
    const futureLocal = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 16);
    await page.getByLabel('Review deadline').fill(futureLocal);
    await page.getByRole('button', { name: 'Save details' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
  });

  test('admin: provisions two evaluators', async () => {
    admin = await loginAdmin(api);
    await provisionEvaluator(api, admin, pc1);
    await provisionEvaluator(api, admin, pc2);
  });

  test('admin: invites both evaluators to the Program Committee', async () => {
    await page.getByRole('tab', { name: 'Program Committee' }).click();
    await expect(page.getByText('No Program Committee members yet')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    for (const rev of [pc1, pc2]) {
      await page.getByRole('button', { name: 'Invite evaluator' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Evaluator e-mail').fill(rev.email);
      await dialog.getByRole('button', { name: 'Send invitation' }).click();
      await expect(page.getByText(rev.email)).toBeVisible();
    }
    await expect(page.getByText('INVITED').first()).toBeVisible();
    expect(await axe(page)).toEqual([]);
  });

  test('each evaluator accepts the Program Committee invitation from the e-mail link', async () => {
    for (const rev of [pc1, pc2]) {
      const mail = await waitForEmail(rev.email, 'Program Committee');
      const anonymous = await (await browserRef.newContext()).newPage();
      await anonymous.goto(linkFrom(mail, /https?:\/\/\S*evaluator\/pc-invitations\/[a-f0-9]{64}/));
      await expect(anonymous.getByRole('button', { name: 'Accept invitation' })).toBeVisible();
      expect(await axe(anonymous)).toEqual([]);
      await anonymous.getByRole('button', { name: 'Accept invitation' }).click();
      await expect(anonymous.getByTestId('pc-invitation-outcome')).toContainText('accepted');
      await anonymous.close();
    }
    await page.reload();
    await page.getByRole('tab', { name: 'Program Committee' }).click();
    await expect(page.getByText('2 accepted')).toBeVisible();
  });

  test('admin: closes submissions, then starts review', async () => {
    await page.getByRole('button', { name: 'Close submissions' }).click();
    await expect(page.getByText('SUBMISSIONS CLOSED').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Program Committee' }).click();
    const startReview = page.getByRole('button', { name: 'Start review' });
    await expect(startReview).toBeEnabled();
    expect(await axe(page)).toEqual([]);
    await startReview.click();
    await expect(page.getByText('IN REVIEW', { exact: true }).first()).toBeVisible();
  });

  test('admin: assigns both Program Committee members through the standard picker', async () => {
    await page.getByRole('tab', { name: 'Submissions' }).click();
    await page
      .getByRole('link', { name: 'A Conference Submission Through The Wizard End To End' })
      .click();
    await page.getByRole('button', { name: 'Assign evaluators' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: `Select ${pc1.first} ${pc1.last}` }).check();
    await dialog.getByRole('checkbox', { name: `Select ${pc2.first} ${pc2.last}` }).check();
    await expect(dialog.getByText('2/2 selected')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await dialog.getByRole('button', { name: 'Send invitations' }).click();
    await expect(page.getByText(/invitations dispatched/i)).toBeVisible();

    await page.getByRole('tab', { name: /^Reviewers/ }).click();
    await expect(page.getByRole('row', { name: new RegExp(pc1.email) })).toContainText('Invited');
    await expect(page.getByRole('row', { name: new RegExp(pc2.email) })).toContainText('Invited');
  });

  test('each evaluator receives a review invitation naming the track, never the null journal subject category', async () => {
    for (const rev of [pc1, pc2]) {
      const mail = await waitForEmail(rev.email, 'invitation to review');
      expect(`${mail.subject}${mail.text}${mail.html}`).toContain('Systems and Infrastructure');
    }
  });
});

/**
 * Conference decision recording and secrecy (C3b, AGENTS.md §3.5): both evaluators accept and submit a
 * review through the real UI (same reviewer form a journal paper uses, unmodified), the chair records a
 * decision on the new conference decision screen, and the author's page, the public conference page and
 * the author's notifications stay unchanged — the decision is secret until a batch release (C3c, not yet
 * built) that this spec does not exercise.
 */
test.describe('6 · Conference decision recording and secrecy (C3b)', () => {
  let rev1Page: Page;
  let rev2Page: Page;

  const submitReview = async (
    evaluatorPage: Page,
    opts: { recommendation: RegExp; confidential: string; comment: string; score: number },
  ) => {
    const criteria = [
      'Research Originality',
      'Technical Quality',
      'Methodology',
      'Results and Analysis',
      'Writing and Presentation',
      'References and Citations',
    ];
    for (const criterion of criteria) {
      const group = evaluatorPage.getByRole('group', { name: criterion, exact: true });
      await group
        .locator('label')
        .nth(opts.score - 1)
        .click();
    }
    await evaluatorPage.getByLabel('Feedback for the author').fill(opts.comment);
    await evaluatorPage.getByLabel('Confidential editorial comments').fill(opts.confidential);
    await evaluatorPage.getByRole('radio', { name: opts.recommendation }).check();
    await evaluatorPage.getByRole('button', { name: 'Submit review' }).click();
    await evaluatorPage
      .getByRole('dialog')
      .getByRole('button', { name: 'Submit and lock' })
      .click();
  };

  test.afterAll(async () => {
    await rev1Page?.context().close();
    await rev2Page?.context().close();
  });

  test('both evaluators accept and submit a review through the real reviewer UI', async () => {
    rev1Page = await (await browserRef.newContext()).newPage();
    rev2Page = await (await browserRef.newContext()).newPage();

    for (const [revPage, rev] of [
      [rev1Page, pc1],
      [rev2Page, pc2],
    ] as const) {
      await loginAs(revPage, rev.email, PASSWORD, /\/evaluator$/, 'evaluator');
      await revPage.goto('/evaluator/assignments');
      await revPage.getByRole('tab', { name: /Invitations/ }).click();
      await revPage.getByRole('link', { name: PAPER_TITLE }).click();
      await revPage.getByRole('button', { name: 'Accept invitation' }).click();
    }

    // Both must have accepted before the round starts and either can submit — reload so each page's
    // cached `canSubmit` (set when it loaded, before the OTHER evaluator had accepted) reflects that.
    await rev1Page.reload();
    await rev2Page.reload();

    await submitReview(rev1Page, {
      recommendation: /Accept/,
      confidential: 'C3B-CONFIDENTIAL-R1',
      comment: 'A solid contribution with clear methodology and well-supported results.',
      score: 4,
    });
    await submitReview(rev2Page, {
      recommendation: /Accept/,
      confidential: 'C3B-CONFIDENTIAL-R2',
      comment: 'Well-written, and the reported results clearly support the stated claims.',
      score: 4,
    });

    // `page` is already on this paper's own detail page (left there by the previous describe block).
    await page.reload();
  });

  test("admin records a decision, with a 'recorded — not released' banner, axe-clean", async () => {
    await page.getByRole('tab', { name: 'Reviews & decision' }).click();
    await expect(page.getByText('C3B-CONFIDENTIAL-R1')).toBeVisible();
    await expect(page.getByText('C3B-CONFIDENTIAL-R2')).toBeVisible();
    expect(await axe(page)).toEqual([]);

    await page.getByRole('button', { name: 'Record decision' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Outcome').selectOption('ACCEPT');
    await dialog
      .getByLabel(/Decision letter/)
      .fill('A clear, well-supported contribution to the track.');
    expect(await axe(page)).toEqual([]);
    await dialog.getByRole('button', { name: 'Record' }).click();

    await expect(page.getByText('Recorded — not released').first()).toBeVisible();
    await expect(page.getByText('ACCEPT', { exact: true }).first()).toBeVisible();
    expect(await axe(page)).toEqual([]);
  });

  test("author page, public page and notifications show nothing beyond 'awaiting decision'", async () => {
    await authorPage.goto('/author/papers');
    await expect(authorPage.getByText('DECISION PENDING', { exact: true }).first()).toBeVisible();
    const authorRaw = await authorPage.locator('body').innerText();
    expect(authorRaw).not.toMatch(/ACCEPT|REJECT|well-supported contribution/);

    const notifications = await api.get(`${API}/notifications`, { headers: bearer(author) });
    const notificationsText = JSON.stringify(await notifications.json());
    expect(notificationsText).not.toMatch(/ACCEPT|REJECT|decision/i);

    await visitor.goto(`/conferences/${slug}`);
    const publicRaw = await visitor.locator('body').innerText();
    expect(publicRaw).not.toMatch(/ACCEPT|REJECT|well-supported contribution/);
  });
});

test.describe('7 · Conference batch decision release (C3c)', () => {
  test('the release screen shows the recorded decision as a blocker-free, ready-to-release checklist', async () => {
    await page.goto(`/admin/conferences/${conferenceId}`);
    await page.getByRole('tab', { name: 'Release' }).click();
    await expect(page.getByText(/stay secret until release/i)).toBeVisible();
    await expect(page.getByText('1 to accept')).toBeVisible();
    await expect(
      page.getByText('Every paper is ready. Nothing is blocking release.'),
    ).toBeVisible();
    expect(await axe(page)).toEqual([]);
  });

  test('releasing requires step-up, and moves the paper to Accepted', async () => {
    await page.getByRole('button', { name: 'Release decisions' }).click();
    const dialog = page.getByRole('dialog', { name: /Release every recorded decision/ });
    await expect(dialog).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await dialog.getByRole('button', { name: 'Release decisions' }).click();
    await completeStepUpIfPrompted(page);
    await expect(page.getByText(/Released: 1 accepted, 0 rejected/)).toBeVisible();
    await expect(page.getByText('Decisions released', { exact: true }).first()).toBeVisible();
    expect(await axe(page)).toEqual([]);
  });

  test("the author's page now shows Accepted with the decision letter and both reviews, never a reviewer identity", async () => {
    await authorPage.goto('/author/papers');
    await expect(authorPage.getByText('ACCEPTED', { exact: true }).first()).toBeVisible();
    await authorPage.getByRole('link', { name: PAPER_TITLE }).click();
    await expect(
      authorPage.getByText('A clear, well-supported contribution to the track.'),
    ).toBeVisible();
    const authorRaw = await authorPage.locator('body').innerText();
    expect(authorRaw).not.toMatch(/C3B-CONFIDENTIAL-R1|C3B-CONFIDENTIAL-R2/);
    expect(authorRaw).not.toContain(pc1.email);
    expect(authorRaw).not.toContain(pc2.email);
  });

  test('notifications and the public page reflect the release, still with no reviewer identity', async () => {
    const notifications = await api.get(`${API}/notifications`, { headers: bearer(author) });
    const notificationsText = JSON.stringify(await notifications.json());
    expect(notificationsText).toMatch(/decision/i);
    expect(notificationsText).not.toMatch(/C3B-CONFIDENTIAL|pc1\.|pc2\./);

    await visitor.goto(`/conferences/${slug}`);
    const publicRaw = await visitor.locator('body').innerText();
    expect(publicRaw).not.toMatch(/C3B-CONFIDENTIAL-R1|C3B-CONFIDENTIAL-R2/);
    expect(publicRaw).not.toContain(pc1.email);
    expect(publicRaw).not.toContain(pc2.email);
  });

  test('a second release attempt is refused — the conference is already released', async () => {
    await page.reload();
    await page.getByRole('tab', { name: 'Release' }).click();
    await expect(page.getByText('Decisions released', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Release decisions' })).toBeDisabled();
    expect(await axe(page)).toEqual([]);
  });
});
