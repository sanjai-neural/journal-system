import { expect, test } from '@playwright/test';

test.describe('the production build, served by node apps/api/dist/server.js', () => {
  test('home page loads under the strict CSP: no CSP violations, no external requests', async ({
    page,
  }) => {
    // A CSP violation is reported as a console error whose text names the policy (Chrome: "Refused to
    // execute..."/"Refused to load..." + "Content Security Policy"). An ordinary 401 from an anonymous
    // visitor's own session check is also logged as a console error by the browser but is not a CSP
    // violation, so only CSP-shaped messages are asserted on here — a real, narrow check, not "no errors
    // of any kind" (which the app's normal anonymous-visitor behaviour would already fail).
    const cspErrors: string[] = [];
    const externalRequests: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /content security policy|refused to/i.test(msg.text())) {
        cspErrors.push(msg.text());
      }
    });
    page.on('request', (req) => {
      const host = new URL(req.url()).hostname;
      if (host !== 'localhost' && host !== '127.0.0.1') externalRequests.push(req.url());
    });

    const response = await page.goto('/');
    expect(response?.status()).toBe(200);
    await expect(page.locator('h1').first()).toBeVisible();

    expect(cspErrors, `CSP violations:\n${cspErrors.join('\n')}`).toEqual([]);
    expect(externalRequests, `external requests:\n${externalRequests.join('\n')}`).toEqual([]);
  });

  test('a client-side route with no server page still gets the SPA shell (200), not a 404', async ({
    page,
  }) => {
    const response = await page.goto('/author/papers');
    expect(response?.status()).toBe(200);
    await expect(page.locator('#root')).toBeAttached();
  });

  test("Razorpay's code can run on the payment page and nowhere else", async ({ page }) => {
    await page.route('https://checkout.razorpay.com/**', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: '' }),
    );
    const runsOn = async (address: string) => {
      await page.goto(address);
      await page.locator('#root').waitFor({ state: 'attached' });
      return page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const script = document.createElement('script');
            script.src = 'https://checkout.razorpay.com/v1/checkout.js';
            script.onload = () => resolve(true);
            script.onerror = () => resolve(false);
            document.head.append(script);
          }),
      );
    };
    expect(await runsOn('/author/papers/any/pay')).toBe(true);
    expect(await runsOn('/author/papers/any')).toBe(false);
    expect(await runsOn('/')).toBe(false);
  });

  test('an unknown /api/* path still returns the JSON 404, never the SPA shell', async ({
    request,
  }) => {
    const res = await request.get('/api/v1/does-not-exist');
    expect(res.status()).toBe(404);
    const body = await res.json();
    expect(body).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
  });

  test('index.html is never cached; a hashed asset is cached immutably', async ({ request }) => {
    const home = await request.get('/');
    expect(home.headers()['cache-control']).toBe('no-store');

    const html = await home.text();
    const match = html.match(/\/assets\/[\w.-]+\.(?:js|css)/);
    expect(match, 'expected a hashed /assets/... reference in the built index.html').not.toBeNull();

    const asset = await request.get(match![0]);
    expect(asset.status()).toBe(200);
    expect(asset.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  test('the homepage can be read without JavaScript', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/peer review/i);
    await expect(page.getByRole('link', { name: 'Browse the archive' }).first()).toBeVisible();
    await context.close();
  });

  test('an address that is no page gets a 404 status and the "Page not found" page', async ({
    page,
  }) => {
    const response = await page.goto('/no-such-page');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  });
});
