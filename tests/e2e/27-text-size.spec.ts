import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../../playwright.config';
import { newApi, registerVerifiedAuthor } from './helpers/api';
import { loginAs, PASSWORD } from './helpers/ui';

/**
 * Permanent regression gate (docs/ui/REDESIGN_PLAN.md stage 2/8): no finished page renders visible text
 * below 12px at 360/768/1280px (docs/ui/UI_UX_AUDIT.md's headline finding: 27% of signed-in text was below
 * 12px, the smallest 9px). Same representative page set as 26-no-horizontal-overflow.spec.ts. Screen-reader
 * -only text (1px sr-only boxes) is excluded: it is never visibly rendered.
 */
const PAGES = [
  { name: 'home', path: '/' },
  { name: 'archive', path: '/archive' },
  { name: 'guidelines', path: '/guidelines' },
  { name: 'author', path: '/author' },
  { name: 'author-submit-journal', path: '/author/submit/journal' },
  { name: 'admin', path: '/admin' },
  { name: 'admin-users', path: '/admin/users' },
] as const;

const WIDTHS = [360, 768, 1280] as const;

interface TooSmall {
  size: number;
  text: string;
  tag: string;
}

async function tooSmallTextAt(page: Page, width: number): Promise<TooSmall[]> {
  await page.setViewportSize({ width, height: 900 });
  return page.evaluate(() => {
    const found: { size: number; text: string; tag: string }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.textContent && node.textContent.trim().length > 0
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT,
    });
    let node: Node | null;
    // eslint-disable-next-line no-cond-assign
    while ((node = walker.nextNode())) {
      const el = node.parentElement;
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 2 || rect.height <= 2) continue; // sr-only / collapsed, never visibly rendered
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      // an sr-only *ancestor* (width/height clipped to ~1px) still lets this element's own rect
      // report its natural, unclipped size, so walk up to find that clipping before counting it
      let clippedBySrOnlyAncestor = false;
      for (let a = el.parentElement; a; a = a.parentElement) {
        const ar = a.getBoundingClientRect();
        if (ar.width <= 2 || ar.height <= 2) {
          clippedBySrOnlyAncestor = true;
          break;
        }
      }
      if (clippedBySrOnlyAncestor) continue;
      const size = parseFloat(style.fontSize);
      if (size < 12) {
        found.push({ size, text: node.textContent!.trim().slice(0, 40), tag: el.tagName });
      }
    }
    return found;
  });
}

test.describe('no finished page renders text under 12px at 360/768/1280px', () => {
  test('public and signed-in pages', async ({ page }) => {
    const api = await newApi();
    const author = {
      email: 'ui-textsize@ui-screens-authors.example.test',
      first: 'Text',
      last: 'Size',
    };
    await registerVerifiedAuthor(api, author);
    await api.dispose();

    let signedInAs: 'author' | 'admin' | null = null;
    for (const { name, path } of PAGES) {
      if (path.startsWith('/author') && signedInAs !== 'author') {
        if (signedInAs) await page.context().clearCookies();
        await loginAs(page, author.email, PASSWORD, /\/author$/, 'author');
        signedInAs = 'author';
      } else if (path.startsWith('/admin') && signedInAs !== 'admin') {
        if (signedInAs) await page.context().clearCookies();
        await loginAs(page, E2E.adminEmail, E2E.adminPassword, /\/admin$/, 'admin');
        signedInAs = 'admin';
      }
      await page.goto(path);
      await page.waitForLoadState('networkidle'); // the content; and no sign-in renewal left to undo a cleared session
      for (const width of WIDTHS) {
        const tooSmall = await tooSmallTextAt(page, width);
        const key = `${name}@${width}`;
        expect(
          tooSmall,
          `${key}: ${tooSmall.length} element(s) under 12px, e.g. ${JSON.stringify(tooSmall.slice(0, 3))}`,
        ).toEqual([]);
      }
    }
  });
});
