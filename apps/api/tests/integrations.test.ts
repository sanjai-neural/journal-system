import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from './helpers/db.js';
import { api } from './helpers/factory.js';
import {
  DisabledOrcidAuthProvider,
  DisabledSimilarityCheckProvider,
} from '../src/integrations/disabled-adapters.js';
import { FeatureNotConfiguredError } from '../src/integrations/integration.types.js';
import { featureFlags, resolveIntegrations } from '../src/integrations/integrations.registry.js';

/**
 * ORCID sign-in and similarity checking are optional and OFF: nothing may answer on their behalf (Phase D1).
 * Start-up configuration cases live in config-env.test.ts.
 */
describe('optional integrations are disabled and never fabricate results', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('GET /public/features reports both features off, needs no sign-in, and exposes no configuration', async () => {
    const res = await api().get('/api/v1/public/features');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      orcidSignIn: { enabled: false },
      similarityCheck: { enabled: false },
    });
    expect(res.headers['cache-control']).toContain('max-age');
    expect(JSON.stringify(res.body)).not.toMatch(/secret|client|redirect|key|token/i);
    expect((await api().post('/api/v1/public/features').send({})).status).toBe(404);
  });

  it('the registry hands out the disabled adapters', () => {
    const { orcid, similarity } = resolveIntegrations();
    expect(orcid).toBeInstanceOf(DisabledOrcidAuthProvider);
    expect(similarity).toBeInstanceOf(DisabledSimilarityCheckProvider);
    expect(featureFlags()).toEqual({
      orcidSignIn: { enabled: false },
      similarityCheck: { enabled: false },
    });
  });

  it('every operation of a disabled adapter refuses: there is never a "no result" that could pass for an answer', async () => {
    const orcid = new DisabledOrcidAuthProvider();
    expect(() => orcid.authorizationUrl()).toThrow(FeatureNotConfiguredError);
    await expect(orcid.completeSignIn()).rejects.toMatchObject({
      code: 'FEATURE_NOT_CONFIGURED',
      feature: 'ORCID_SIGN_IN',
    });

    const similarity = new DisabledSimilarityCheckProvider();
    await expect(similarity.submit()).rejects.toBeInstanceOf(FeatureNotConfiguredError);
    await expect(similarity.fetchReport()).rejects.toMatchObject({
      code: 'FEATURE_NOT_CONFIGURED',
      feature: 'SIMILARITY_CHECK',
    });
  });

  it('exposes no ORCID or similarity route, and no similarity figure exists anywhere in the API, DTOs or schema', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const full = path.join(dir, e.name);
        return e.isDirectory() ? walk(full) : [full];
      });

    const allowed = new Set([
      'src/integrations/integration.types.ts',
      'src/integrations/disabled-adapters.ts',
      'src/integrations/integrations.registry.ts',
      'src/config/env.ts',
    ]);
    const mentions = (file: string) => /similarity|plagiar/i.test(fs.readFileSync(file, 'utf8'));

    const apiHits = walk(path.join(root, 'src'))
      .filter((f) => f.endsWith('.ts'))
      .map((f) => path.relative(root, f).split(path.sep).join('/'))
      .filter((rel) => !allowed.has(rel))
      .filter((rel) => mentions(path.join(root, rel)));
    expect(apiHits).toEqual([]);

    // Shared DTOs: only the boolean on/off flag in features.ts may mention it, and no type may declare a figure.
    const shared = walk(path.join(root, '../../packages/shared-types/src')).filter((f) =>
      f.endsWith('.ts'),
    );
    expect(shared.filter(mentions).map((f) => path.basename(f))).toEqual(['features.ts']);
    expect(
      shared.filter((f) => /similarity\w*\??:\s*(number|string)/i.test(fs.readFileSync(f, 'utf8'))),
    ).toEqual([]);
    expect(mentions(path.join(root, 'prisma/schema.prisma'))).toBe(false);

    // the only ORCID endpoint in the product is the evaluator/author profile field; there is no OAuth route
    const routes = walk(path.join(root, 'src'))
      .filter((f) => /routes?\.ts$/.test(f))
      .map((f) => fs.readFileSync(f, 'utf8'))
      .join('\n');
    expect(routes).not.toMatch(/orcid\/(authorize|callback)|oauth|similarity/i);
  });
});
