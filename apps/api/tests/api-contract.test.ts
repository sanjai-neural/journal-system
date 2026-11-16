import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { accessLabel, policyFor } from './helpers/route-policy.js';
import { listRoutes } from './helpers/routes.js';

/**
 * docs/API_CONTRACT.md must describe the API that actually exists. Every route registered in Express has exactly one
 * table row `| METHOD | /path | Access | … |`, no row describes a route that does not exist, and the stated access level is
 * the one the server enforces (the authorization matrix proves the enforcement).
 */
const CONTRACT = fs.readFileSync(path.resolve(__dirname, '../../../docs/API_CONTRACT.md'), 'utf8');
const ROW = /^\|\s*`(GET|POST|PUT|PATCH|DELETE)`\s*\|\s*`([^`]+)`\s*\|\s*([^|]+?)\s*\|/gm;

const documented = [...CONTRACT.matchAll(ROW)].map((m) => ({
  key: `${m[1]} ${m[2]}`,
  access: m[3],
}));
const routes = listRoutes(app).map((r) => ({
  key: `${r.method} ${r.path.replace(/^\/api\/v1/, '')}`,
  access: accessLabel(policyFor(r) ?? 'PUBLIC'),
}));

describe('docs/API_CONTRACT.md matches the real API', () => {
  it('documents every registered route exactly once', () => {
    const counts = new Map<string, number>();
    for (const row of documented) counts.set(row.key, (counts.get(row.key) ?? 0) + 1);
    const missing = routes.filter((r) => !counts.has(r.key)).map((r) => r.key);
    const duplicated = [...counts].filter(([, n]) => n > 1).map(([key]) => key);
    expect(missing, 'routes that exist but are not documented').toEqual([]);
    expect(duplicated, 'routes documented more than once').toEqual([]);
  });

  it('documents no route that does not exist', () => {
    const real = new Set(routes.map((r) => r.key));
    expect(documented.filter((d) => !real.has(d.key)).map((d) => d.key)).toEqual([]);
  });

  it('states the access level the server enforces', () => {
    const real = new Map(routes.map((r) => [r.key, r.access]));
    const wrong = documented
      .filter((d) => real.has(d.key) && real.get(d.key) !== d.access)
      .map((d) => `${d.key}: documented "${d.access}", enforced "${real.get(d.key)}"`);
    expect(wrong).toEqual([]);
  });

  it('states the route count', () => {
    expect(CONTRACT).toContain(`**Routes:** ${routes.length}`);
  });

  it('is the only API contract: the superseded documents are gone and nothing links to them', () => {
    expect(fs.existsSync(path.resolve(__dirname, '../../../docs/PHASE_4_API_CONTRACT.md'))).toBe(
      false,
    );
    const docsDir = path.resolve(__dirname, '../../../docs');
    const readme = fs.readFileSync(path.resolve(__dirname, '../../../README.md'), 'utf8');
    const linked = [
      readme,
      ...fs
        .readdirSync(docsDir)
        .filter((f) => f.endsWith('.md'))
        .map((f) => fs.readFileSync(path.join(docsDir, f), 'utf8')),
    ].filter((text) => text.includes('PHASE_4_API_CONTRACT'));
    // historical reports may mention the old name in prose; none may LINK to the removed file
    expect(linked.filter((text) => /\]\([^)]*PHASE_4_API_CONTRACT/.test(text))).toEqual([]);
  });
});
