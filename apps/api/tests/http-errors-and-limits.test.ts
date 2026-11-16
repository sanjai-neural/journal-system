import fs from 'node:fs';
import os from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createDraft, createUser, uploadFiles, type TestUser } from './helpers/factory.js';
import { MAX_MANUSCRIPT_BYTES } from '../src/middlewares/file-upload.middleware.js';

/** Files in the OS temp dir that are at least `minBytes` large (where the multipart parser spools uploads). */
function largeTempFiles(minBytes: number): Set<string> {
  const found = new Set<string>();
  for (const name of fs.readdirSync(os.tmpdir())) {
    try {
      const stat = fs.statSync(`${os.tmpdir()}/${name}`);
      if (stat.isFile() && stat.size >= minBytes) found.add(name);
    } catch {
      /* file vanished between readdir and stat */
    }
  }
  return found;
}

describe('request parsing errors and size limits (client mistakes are 4xx, never 500)', () => {
  let author: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    author = await createUser({ role: UserRole.AUTHOR });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('answers malformed JSON with 400 INVALID_JSON', async () => {
    const res = await api()
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('INVALID_JSON');
    // the parser's internal message must not be echoed back
    expect(JSON.stringify(res.body)).not.toMatch(/Unexpected end of JSON/);
  });

  it('answers a JSON body above the configured limit with 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await api()
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(1_300_000) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('answers a document over the 25 MB limit with 413 FILE_TOO_LARGE, stores nothing and leaves no temp file', async () => {
    const draft = await createDraft(author);
    const oversized = Buffer.concat([
      Buffer.from('%PDF-1.4\n'),
      Buffer.alloc(MAX_MANUSCRIPT_BYTES + 1024 * 1024),
    ]);
    const before = largeTempFiles(20 * 1024 * 1024);

    const res = await uploadFiles(author, draft.id, { manuscript: oversized });

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
    expect(await prisma.paperVersion.count({ where: { paperId: draft.id } })).toBe(0);
    const leaked = [...largeTempFiles(20 * 1024 * 1024)].filter((name) => !before.has(name));
    expect(leaked).toEqual([]);
  });

  it('rejects a small invalid file on its content (400), proving the 413 path is specific to size', async () => {
    const draft = await createDraft(author);
    const res = await uploadFiles(author, draft.id, {
      manuscript: Buffer.from('not a pdf at all'),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).not.toBe('FILE_TOO_LARGE');
  });
});
