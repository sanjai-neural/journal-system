import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { loginAdmin, newApi, provisionEvaluator } from './helpers/api';
import { loginAs } from './helpers/ui';

/** Phase D1 — reviewer tools, driven through the real UI against the real API. */
const stamp = Date.now().toString(36);
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
let evaluator: { email: string; password: string };

test.beforeAll(async () => {
  const api = await newApi();
  const admin = await loginAdmin(api);
  evaluator = await provisionEvaluator(api, admin, {
    email: `tools.eval.${stamp}@reviewer-tools.example.test`,
    first: 'Tove',
    last: 'Reviewer',
  });
  await api.dispose();
});

test.describe('evaluator profile and availability', () => {
  test('the evaluator switches availability, saves expertise and a reminder preference, and the page is WCAG AA', async ({
    page,
  }) => {
    await loginAs(page, evaluator.email, evaluator.password, /\/evaluator$/, 'evaluator');
    await page
      .getByRole('navigation', { name: /primary|portal|main/i })
      .getByRole('link', { name: 'Profile & availability' })
      .first()
      .click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Profile & availability' }),
    ).toBeVisible();

    const toggle = page.getByRole('switch');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByText('Not accepting new review invitations')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    await page.getByRole('switch').click();
    await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'true');

    await page.getByLabel('Specializations').fill('Photonics, Quantum Optics, photonics');
    await page.getByLabel('Remind me before a review deadline').selectOption('5');
    await page.getByLabel('ORCID iD').fill('0000-0002-1825-0097');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByText('Profile saved.')).toBeVisible();

    await page.reload();
    await expect(page.getByLabel('Specializations')).toHaveValue('Photonics, Quantum Optics');
    await expect(page.getByLabel('Remind me before a review deadline')).toHaveValue('5');

    await page.getByLabel('ORCID iD').fill('1234');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /orcid/i }).first()).toBeVisible();

    await page.waitForLoadState('networkidle');
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });
});
