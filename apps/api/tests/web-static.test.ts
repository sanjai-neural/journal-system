import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { WEB_APP_SECTIONS } from '../src/web-static.middleware.js';

/**
 * Single-process deploy (docs/HOSTINGER_DEPLOY.md): in production, with a build present, this same server
 * serves the built frontend — hashed assets cached immutably, index.html never cached, a client-side route
 * falls back to the SPA shell, and an unknown /api/* path still gets the JSON 404 (never the SPA shell).
 */
describe('serving the built web app from the API (production only)', () => {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-web-dist-'));
  const originalNodeEnv = env.NODE_ENV;
  const originalDistDirEnv = process.env.WEB_DIST_DIR;

  beforeAll(() => {
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>shell</title>');
    fs.writeFileSync(
      path.join(distDir, 'home.html'),
      '<!doctype html><html><head><title>home</title></head><body><h1>Rendered home</h1></body></html>',
    );
    fs.mkdirSync(path.join(distDir, 'assets'));
    fs.writeFileSync(path.join(distDir, 'assets', 'index-abc123.js'), 'console.log(1);');
    process.env.WEB_DIST_DIR = distDir;
  });

  afterAll(() => {
    fs.rmSync(distDir, { recursive: true, force: true });
    process.env.WEB_DIST_DIR = originalDistDirEnv;
  });

  afterEach(() => {
    (env as { NODE_ENV: string }).NODE_ENV = originalNodeEnv;
  });

  it('is OFF outside production: an unknown GET still gets the JSON 404, not the SPA shell', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'test';
    const res = await request(createApp()).get('/some/client/route');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
  });

  it('serves index.html for an unknown client-side route, with no-store', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    const res = await request(createApp()).get('/author/papers');
    expect(res.status).toBe(200);
    expect(res.text).toContain('shell');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('allows Razorpay on the payment page only', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    const app = createApp();
    const pay = await request(app).get('/author/papers/p1/pay');
    expect(pay.status).toBe(200);
    expect(pay.headers['cache-control']).toBe('no-store');
    expect(pay.headers['content-security-policy']).toContain(
      "script-src 'self' https://*.razorpay.com",
    );
    expect(pay.headers['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
    for (const page of ['/', '/author/papers/p1', '/admin/payments', '/journals']) {
      const res = await request(app).get(page);
      expect(res.headers['content-security-policy']).not.toContain('razorpay');
    }
  });

  it('serves a hashed asset with a long immutable cache', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    const res = await request(createApp()).get('/assets/index-abc123.js');
    expect(res.status).toBe(200);
    expect(res.text).toContain('console.log(1)');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('still returns the JSON 404 for an unknown /api/* path, never the SPA shell', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    const res = await request(createApp()).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
    expect(res.text).not.toContain('shell');
  });

  it('requires the build to actually exist: production with no dist still falls through to the JSON 404', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    const missing = path.join(os.tmpdir(), `journal-web-dist-missing-${Date.now()}`);
    process.env.WEB_DIST_DIR = missing;
    try {
      const res = await request(createApp()).get('/author/papers');
      expect(res.status).toBe(404);
    } finally {
      process.env.WEB_DIST_DIR = distDir;
    }
  });

  it('serves the pre-rendered homepage with its canonical address, valid JSON-LD and Link header', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    const res = await request(createApp()).get('/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<h1>Rendered home</h1>');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.link).toContain('</llms.txt>');
    expect(res.headers.vary).toMatch(/Accept(,|$)/);
    expect(res.text).toContain(`<link rel="canonical" href="${env.FRONTEND_URL}/" />`);
    const json = res.text.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)?.[1];
    const types = (JSON.parse(json!) as { '@graph': Array<{ '@type': string }> })['@graph'].map(
      (node) => node['@type'],
    );
    expect(types).toEqual(['Organization', 'WebSite', 'Periodical']);
  });

  it('answers an address that is no page with a 404 status, still showing the app', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    const res = await request(createApp()).get('/no-such-page');
    expect(res.status).toBe(404);
    expect(res.text).toContain('shell');
  });

  it('answers a chunk from an earlier release with a plain 404, never an HTML page', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    const res = await request(createApp()).get('/assets/ArchivePage-old.js');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toContain('text/plain');
  });

  it('knows every page of the web app, so none of them is answered with a 404 status', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../web/src/App.tsx'), 'utf8');
    const paths = [...source.matchAll(/(?:path="|\[\s*')(\/[^"']*)["']/g)].map((m) => m[1]!);
    expect(paths.length).toBeGreaterThan(40);
    const sections = new Set(paths.map((p) => p.split('/')[1]!));
    expect([...sections].sort()).toEqual([...WEB_APP_SECTIONS].sort());
  });
});
