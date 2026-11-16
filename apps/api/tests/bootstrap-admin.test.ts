import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { createUser } from './helpers/factory.js';

/**
 * Rule 3: administrator accounts exist only because an operator ran the bootstrap CLI with credentials
 * from the environment. These tests run the REAL CLI (`src/scripts/bootstrap-admin.ts`) as a child process
 * against the isolated test database and check its safety rails.
 */
const API_ROOT = path.resolve(__dirname, '..');
const STRONG_PASSWORD = 'Boot!Strap#Passw0rd2026';

function runBootstrap(env: Record<string, string>): { status: number; output: string } {
  const result = spawnSync('npx', ['tsx', 'src/scripts/bootstrap-admin.ts'], {
    cwd: API_ROOT,
    env: { ...process.env, NODE_ENV: 'test', ...env },
    encoding: 'utf8',
    timeout: 60_000,
  });
  return { status: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
}

describe('admin bootstrap CLI (npm run admin:bootstrap)', () => {
  beforeAll(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('refuses to promote or overwrite an existing non-admin account that has the same e-mail', async () => {
    const existing = await createUser({ role: UserRole.AUTHOR, email: 'ops@journal.example.test' });
    const result = runBootstrap({
      BOOTSTRAP_ADMIN_EMAIL: existing.email,
      BOOTSTRAP_ADMIN_PASSWORD: STRONG_PASSWORD,
    });
    expect(result.status).toBe(1);
    expect(result.output).toMatch(/already exists with role "AUTHOR"/);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: existing.id } })).role).toBe(
      UserRole.AUTHOR,
    );
    expect(await prisma.user.count({ where: { role: UserRole.ADMIN } })).toBe(0);
  }, 90_000);

  it('rejects a weak password and an invalid e-mail without touching the database', async () => {
    for (const env of [
      { BOOTSTRAP_ADMIN_EMAIL: 'root@journal.example.test', BOOTSTRAP_ADMIN_PASSWORD: 'short' },
      {
        BOOTSTRAP_ADMIN_EMAIL: 'root@journal.example.test',
        BOOTSTRAP_ADMIN_PASSWORD: 'alllowercaseletters1!',
      },
      { BOOTSTRAP_ADMIN_EMAIL: 'not-an-email', BOOTSTRAP_ADMIN_PASSWORD: STRONG_PASSWORD },
    ]) {
      const result = runBootstrap(env);
      expect(result.status, result.output).toBe(1);
      expect(result.output).toMatch(/Bootstrap validation failed/);
    }
    expect(await prisma.user.count({ where: { role: UserRole.ADMIN } })).toBe(0);
  }, 120_000);

  it('creates a verified, active administrator with an Argon2id hash, an audit entry, and never prints the password', async () => {
    const result = runBootstrap({
      BOOTSTRAP_ADMIN_EMAIL: 'Chief.Editor@Journal.Example.Test',
      BOOTSTRAP_ADMIN_PASSWORD: STRONG_PASSWORD,
      BOOTSTRAP_ADMIN_NAME: 'Chief Editor',
    });
    expect(result.status, result.output).toBe(0);
    expect(result.output).not.toContain(STRONG_PASSWORD);

    const admin = await prisma.user.findUniqueOrThrow({
      where: { email: 'chief.editor@journal.example.test' },
      include: { authorProfile: true },
    });
    expect(admin.role).toBe(UserRole.ADMIN);
    expect(admin.isEmailVerified).toBe(true);
    expect(admin.isActive).toBe(true);
    expect(admin.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(admin.passwordHash).not.toContain(STRONG_PASSWORD);
    expect(admin.authorProfile?.firstName).toBe('Chief');

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'BOOTSTRAP_ADMIN_CREATED', entityId: admin.id },
    });
    expect(JSON.stringify(audit.details)).not.toContain(STRONG_PASSWORD);
  }, 90_000);

  it('is idempotent and safe: a second run creates no additional administrator', async () => {
    const result = runBootstrap({
      BOOTSTRAP_ADMIN_EMAIL: 'second.admin@journal.example.test',
      BOOTSTRAP_ADMIN_PASSWORD: STRONG_PASSWORD,
    });
    expect(result.status, result.output).toBe(0);
    expect(result.output).toMatch(/Bootstrap aborted/);
    expect(await prisma.user.count({ where: { role: UserRole.ADMIN } })).toBe(1);
    expect(
      await prisma.user.findUnique({ where: { email: 'second.admin@journal.example.test' } }),
    ).toBeNull();
  }, 90_000);

  it('cannot be reached through the public API: registering with role ADMIN is refused', async () => {
    const { api } = await import('./helpers/factory.js');
    const res = await api().post('/api/v1/auth/register').send({
      email: 'sneaky@journal.example.test',
      password: STRONG_PASSWORD,
      firstName: 'Sneaky',
      lastName: 'Person',
      affiliation: 'Somewhere',
      country: 'Nowhere',
      role: 'ADMIN',
    });
    expect(res.status).toBe(400);
    expect(await prisma.user.count({ where: { role: UserRole.ADMIN } })).toBe(1);
  });
});
