import fs from 'node:fs';
import { UserRole } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/client.js';
import { FileStorageService } from '../src/modules/papers/file-storage.service.js';
import {
  acceptInvitation,
  api,
  createUser,
  outbox,
  TEST_PASSWORD,
  TINY_PNG,
  tokenFromEmail,
  type TestUser,
} from './helpers/factory.js';
import { resetDatabase } from './helpers/db.js';
import { stepUpAdmin } from './helpers/two-factor.js';

// the smallest files whose structure can be followed: a header and a scan (JPEG), one image chunk (WebP)
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2, 0x11, 0xff, 0xd9]);
const WEBP = Buffer.from('RIFF\x12\0\0\0WEBPVP8L\x05\0\0\0\x2f\0\0\0\0\0', 'latin1');
const GIF = Buffer.from('GIF89a\x01\0\x01\0\0\0\0;', 'latin1');
const OVERSIZE = Buffer.concat([TINY_PNG, Buffer.alloc(2 * 1024 * 1024)]);

const PHOTO = '/api/v1/evaluator/profile/photo';
const storedKey = async (userId: string) =>
  (await prisma.evaluatorExpertise.findUniqueOrThrow({ where: { userId } })).photoFileKey;
const exists = (key: string) => fs.existsSync(FileStorageService.getAbsolutePath(key));

describe('reviewer profile photo', () => {
  let admin: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    await stepUpAdmin(admin);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function invite(email: string): Promise<Record<string, string>> {
    const res = await api()
      .post('/api/v1/auth/evaluators/invite')
      .set('Authorization', admin.auth)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email, discipline: 'Physics' });
    expect(res.status).toBe(201);
    const token = tokenFromEmail(outbox.to(email)[0], /token=([a-f0-9]{64})/);
    return {
      token,
      password: TEST_PASSWORD,
      firstName: 'Ada',
      lastName: 'Byron',
      affiliation: 'Analytical Society',
      country: 'United Kingdom',
    };
  }

  const upload = (user: TestUser, photo: Buffer, name = 'me.png') =>
    api()
      .put(PHOTO)
      .set('Authorization', user.auth)
      .set('X-Requested-With', 'XMLHttpRequest')
      .attach('photo', photo, name);

  it('refuses registration without a usable photo and leaves the invitation open', async () => {
    const fields = await invite('nophoto@panel.example.test');

    const missing = await acceptInvitation(fields, null);
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('PHOTO_REQUIRED');

    const json = await api().post('/api/v1/auth/evaluators/accept').send(fields);
    expect(json.status).toBe(400);

    // named .png, but the content decides
    const gif = await acceptInvitation(fields, GIF);
    expect(gif.status).toBe(400);
    expect(gif.body.error.code).toBe('INVALID_FILE_TYPE');

    const big = await acceptInvitation(fields, OVERSIZE);
    expect(big.body.error.code).toBe('FILE_TOO_LARGE');

    expect(await prisma.user.count({ where: { email: 'nophoto@panel.example.test' } })).toBe(0);
    expect((await acceptInvitation(fields)).status).toBe(201);
  });

  it.each([
    ['png', TINY_PNG, 'image/png'],
    ['jpg', JPG, 'image/jpeg'],
    ['webp', WEBP, 'image/webp'],
  ])('registers with a %s photo, stored privately and served back', async (ext, bytes, mime) => {
    const email = `${ext}@panel.example.test`;
    const fields = await invite(email);
    const res = await acceptInvitation({ ...fields, orcid: '0000-0002-1825-0097' }, bytes);
    expect(res.status).toBe(201);

    const user = await prisma.user.findUniqueOrThrow({
      where: { email },
      include: { authorProfile: true },
    });
    expect(user.authorProfile?.orcid).toBe('0000-0002-1825-0097');
    const key = (await storedKey(user.id))!;
    expect(key).toMatch(new RegExp(`^reviewer-photos/[0-9a-f-]{36}\\.${ext}$`));
    expect(exists(key)).toBe(true);

    const login = await api()
      .post('/api/v1/auth/login')
      .send({ portal: 'EVALUATOR', email, password: TEST_PASSWORD });
    const auth = `Bearer ${login.body.data.accessToken}`;
    const photo = await api().get(PHOTO).set('Authorization', auth);
    expect(photo.status).toBe(200);
    expect(photo.headers['content-type']).toBe(mime);
    expect(photo.headers['cache-control']).toBe('private, no-store');
    expect(Buffer.from(photo.body).equals(bytes)).toBe(true);

    const profile = await api().get('/api/v1/evaluator/profile').set('Authorization', auth);
    expect(profile.body.data.hasPhoto).toBe(true);
    expect(JSON.stringify([profile.body, res.body, login.body])).not.toContain('reviewer-photos');
  });

  it('lets an account created before photos add one, then replace it', async () => {
    const reviewer = await createUser({ role: UserRole.EVALUATOR });
    const before = await api().get('/api/v1/evaluator/profile').set('Authorization', reviewer.auth);
    expect(before.body.data.hasPhoto).toBe(false);
    expect((await api().get(PHOTO).set('Authorization', reviewer.auth)).status).toBe(404);

    const first = await upload(reviewer, TINY_PNG);
    expect(first.status).toBe(200);
    expect(first.body.data.hasPhoto).toBe(true);
    const oldKey = (await storedKey(reviewer.id))!;

    expect((await upload(reviewer, GIF)).body.error.code).toBe('INVALID_FILE_TYPE');
    expect((await upload(reviewer, OVERSIZE)).body.error.code).toBe('FILE_TOO_LARGE');
    expect(await storedKey(reviewer.id)).toBe(oldKey);

    expect((await upload(reviewer, JPG, 'me.jpg')).status).toBe(200);
    expect(await storedKey(reviewer.id)).not.toBe(oldKey);
    expect(exists(oldKey)).toBe(false);
    expect(
      await prisma.auditLog.count({
        where: { action: 'EVALUATOR_PHOTO_UPDATED', entityId: reviewer.id },
      }),
    ).toBe(2);
  });

  it('stores the photo without the data hidden in it, and refuses a damaged one', async () => {
    const reviewer = await createUser({ role: UserRole.EVALUATOR });
    const withComment = Buffer.concat([
      JPG.subarray(0, 2),
      Buffer.from('\xff\xfe\0\x0aGPS-HOME', 'latin1'),
      JPG.subarray(2),
    ]);
    expect((await upload(reviewer, withComment, 'me.jpg')).status).toBe(200);
    const stored = fs.readFileSync(
      FileStorageService.getAbsolutePath((await storedKey(reviewer.id))!),
    );
    expect(stored.equals(JPG)).toBe(true);

    const damaged = await upload(reviewer, JPG.subarray(0, 5), 'me.jpg');
    expect(damaged.body.error.code).toBe('INVALID_FILE_TYPE');
  });

  it('shows the photo to the admin and to nobody else (double-blind)', async () => {
    const reviewer = await createUser({ role: UserRole.EVALUATOR });
    const peer = await createUser({ role: UserRole.EVALUATOR });
    const author = await createUser({ role: UserRole.AUTHOR });
    await upload(reviewer, TINY_PNG);
    const url = `/api/v1/admin/evaluators/${reviewer.id}/photo`;

    const seen = await api().get(url).set('Authorization', admin.auth);
    expect(seen.status).toBe(200);
    expect(seen.headers['content-type']).toBe('image/png');

    for (const who of [author, peer, reviewer]) {
      expect((await api().get(url).set('Authorization', who.auth)).status).toBe(403);
    }
    expect((await api().get(url)).status).toBe(401);
    expect((await api().get(PHOTO).set('Authorization', author.auth)).status).toBe(403);
    // a peer's own route only ever serves the peer's own photo
    expect((await api().get(PHOTO).set('Authorization', peer.auth)).status).toBe(404);

    const directory = await api()
      .get('/api/v1/admin/evaluators?pageSize=50')
      .set('Authorization', admin.auth);
    const rows = directory.body.data as { userId: string; hasPhoto: boolean }[];
    expect(rows.find((r) => r.userId === reviewer.id)?.hasPhoto).toBe(true);
    expect(rows.find((r) => r.userId === peer.id)?.hasPhoto).toBe(false);
    expect(JSON.stringify(directory.body)).not.toContain('reviewer-photos');
  });
});
