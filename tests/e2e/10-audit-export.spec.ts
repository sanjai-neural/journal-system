import fs from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { E2E } from '../../playwright.config';
import { completeStepUpIfPrompted, loginAs, settleAnimations } from './helpers/ui';

/** Audit-log CSV export in the browser: the real download, the filters on screen, and a hostile value made inert. */
test.describe.configure({ mode: 'serial' });

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const stamp = Date.now().toString(36);
const HOSTILE_ACTION = `=HYPERLINK("http://evil.example/${stamp}","click")`;
const prisma = new PrismaClient({ datasources: { db: { url: E2E.databaseUrl } } });

const axe = async (page: Page) => {
  await settleAnimations(page);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
};

test.beforeAll(async () => {
  await prisma.auditLog.createMany({
    data: [
      {
        userRole: 'ADMIN',
        action: HOSTILE_ACTION,
        entityType: 'Probe',
        entityId: `probe-${stamp}`,
        details: { note: 'Γεώργιος, 張偉, "quoted"' },
      },
      {
        userRole: 'ADMIN',
        action: 'PROBE_ORDINARY',
        entityType: 'Probe',
        entityId: `probe-${stamp}`,
        details: {},
      },
    ],
  });
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

async function exportWith(page: Page, query: string): Promise<{ text: string; name: string }> {
  await page.goto(`/admin/audit-logs${query}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await completeStepUpIfPrompted(page); // the download only fires once this retried request succeeds
  const download = await downloadPromise;
  return {
    text: fs.readFileSync(await download.path(), 'utf8'),
    name: download.suggestedFilename(),
  };
}

test('exports exactly the filtered rows as a spreadsheet-safe UTF-8 CSV, and the page is WCAG AA', async ({
  page,
}) => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  const { text, name } = await exportWith(page, `?entityType=Probe&entityId=probe-${stamp}`);

  expect(name).toMatch(/^audit-log-\d{8}-\d{6}\.csv$/);
  expect(text.charCodeAt(0)).toBe(0xfeff); // byte-order mark: Excel reads it as UTF-8
  const lines = text.slice(1).split('\r\n').filter(Boolean);
  expect(lines[0]).toBe(
    'Entry ID,Timestamp (UTC),Actor e-mail,Actor role,Action,Entity type,Entity ID,IP address,Details (JSON)',
  );
  expect(lines).toHaveLength(3); // header + the two probe rows, nothing else: the on-screen filter was honoured

  // the hostile action is inert: it starts with an apostrophe, and the quotes inside it are escaped
  expect(text).toContain(`'=HYPERLINK(""http://evil.example/${stamp}"",""click"")`);
  expect(lines.some((l) => /,=HYPERLINK/.test(l))).toBe(false);
  expect(text).toContain('Γεώργιος, 張偉'); // Unicode survived

  expect(await axe(page), 'audit log page').toEqual([]);
});

test('the export is itself in the audit log, and a cut-short export would say so', async ({
  page,
}) => {
  await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
  await page.goto('/admin/audit-logs?q=AUDIT_LOG_EXPORTED');
  await expect(page.getByRole('table', { name: /Audit trail entries/ })).toContainText(
    /Audit log exported/i,
  );

  // a failed export reports an error instead of saving a broken file
  await page.route('**/api/v1/admin/audit-logs/export**', (route) =>
    route.fulfill({
      status: 429,
      contentType: 'application/json',
      body: JSON.stringify({
        success: false,
        error: {
          code: 'TOO_MANY_REQUESTS',
          message: 'Too many audit exports. Please try again later.',
        },
      }),
    }),
  );
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /Too many audit exports/ })).toBeVisible();
  await page.unroute('**/api/v1/admin/audit-logs/export**');

  // a truncated export tells the administrator how to get the rest
  await page.route('**/api/v1/admin/audit-logs/export**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/csv; charset=utf-8',
      headers: {
        'content-disposition': 'attachment; filename="audit-log-test.csv"',
        'x-export-truncated': 'true',
        'x-export-rows': '50000',
        'access-control-expose-headers': 'x-export-truncated, x-export-rows',
      },
      body: '﻿Entry ID\r\n',
    }),
  );
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(page.getByText(/limited to the newest 50000 entries/)).toBeVisible();
  expect(await axe(page), 'audit log page with the truncation notice').toEqual([]);
});
