import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { ApplicationStatus, UserRole } from '@prisma/client';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { emailService } from '../src/services/email/email.service.js';
import {
  NoopFileScanner,
  setFileScanner,
} from '../src/services/file-scanner/file-scanner.service.js';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  TEST_PASSWORD,
  createUser,
  outbox,
  type TestUser,
  acceptInvitation,
  TINY_PNG,
} from './helpers/factory.js';
import { fakeExecutable, sampleDocx, samplePdf } from './helpers/files.js';
import { stepUpAdmin } from './helpers/two-factor.js';

/**
 * Public evaluator applications: apply → admin reviews → approve (normal invitation) or reject (polite e-mail).
 * An application is never an account: evaluators stay invite-only.
 *
 * `trust proxy` is enabled for this file so each scenario can present its own client IP.
 */
const URL = '/api/v1/public/evaluator-applications';
const ADMIN_URL = '/api/v1/admin/evaluator-applications';
const APPLICATIONS_DIR = path.join(process.env.UPLOAD_BASE_DIR as string, 'applications');

let ipCounter = 0;
const freshIp = () => `10.30.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
let emailCounter = 0;
const freshEmail = () =>
  `applicant${++emailCounter}.${Date.now().toString(36)}@applicants.example.test`;
const storedFiles = () =>
  fs.existsSync(APPLICATIONS_DIR) ? fs.readdirSync(APPLICATIONS_DIR).length : 0;

interface ApplyOptions {
  fields?: Record<string, string | undefined>;
  cv?: Buffer | null;
  cvName?: string;
  photo?: Buffer | null;
  ip?: string;
}

async function apply(options: ApplyOptions = {}) {
  const fields: Record<string, string | undefined> = {
    firstName: 'Grace',
    lastName: 'Hopper',
    email: freshEmail(),
    affiliation: 'Naval Research Institute',
    discipline: 'Computer Science',
    keywords: 'compilers, programming languages',
    orcid: '',
    conflictDeclaration: 'true',
    ...options.fields,
  };
  let req = request(app)
    .post(URL)
    .set('X-Forwarded-For', options.ip ?? freshIp());
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) req = req.field(key, value);
  }
  if (options.cv !== null) {
    req = req.attach(
      'cv',
      options.cv ?? (await samplePdf('curriculum vitae')),
      options.cvName ?? 'cv.pdf',
    );
  }
  if (options.photo !== null) {
    req = req.attach('photo', options.photo ?? TINY_PNG, 'photo.png');
  }
  return req;
}

const stable = (body: { timestamp?: string }) => {
  const { timestamp: _timestamp, ...rest } = body;
  return rest;
};

async function seed(
  status: ApplicationStatus,
  over: Partial<{ email: string; reviewedAt: Date | null }> = {},
) {
  const decided = status !== ApplicationStatus.PENDING;
  return prisma.evaluatorApplication.create({
    data: {
      firstName: 'Seeded',
      lastName: 'Applicant',
      email: over.email ?? freshEmail(),
      affiliation: 'Seed University',
      discipline: 'Physics',
      keywords: ['optics'],
      cvFileKey: 'applications/none/cv-seed.pdf',
      cvFileName: 'cv.pdf',
      cvFileSizeBytes: 10,
      cvChecksum: 'a'.repeat(64),
      conflictDeclaration: true,
      status,
      reviewedAt: decided ? (over.reviewedAt ?? new Date()) : null,
    },
  });
}

describe('public evaluator applications', () => {
  let admin: TestUser;
  let author: TestUser;
  let evaluator: TestUser;

  beforeAll(async () => {
    app.set('trust proxy', 1);
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    evaluator = await createUser({ role: UserRole.EVALUATOR });
    await stepUpAdmin(admin);
  });

  beforeEach(() => outbox.clear());

  afterEach(() => {
    vi.restoreAllMocks();
    setFileScanner(new NoopFileScanner());
  });

  afterAll(async () => {
    app.set('trust proxy', false);
    await prisma.$disconnect();
  });

  // ---------------------------------------------------------------------------------------------
  describe('submitting an application', () => {
    it('requires a real photo, keeps it beside the CV and shows it to an admin only', async () => {
      const email = freshEmail();
      const before = storedFiles();
      const none = await apply({ fields: { email }, photo: null });
      expect([none.status, none.body.error.code]).toEqual([400, 'PHOTO_REQUIRED']);
      const fake = await apply({ fields: { email }, photo: await samplePdf('not a picture') });
      expect([fake.status, fake.body.error.code]).toEqual([400, 'INVALID_FILE_TYPE']);
      expect(storedFiles()).toBe(before);
      expect(await prisma.evaluatorApplication.count({ where: { email } })).toBe(0);

      expect((await apply({ fields: { email } })).status).toBe(202);
      const stored = await prisma.evaluatorApplication.findFirstOrThrow({ where: { email } });
      expect(stored.photoFileKey).toMatch(/^applications\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.png$/);

      const photoUrl = `${ADMIN_URL}/${stored.id}/photo`;
      const admin = await createUser({ role: UserRole.ADMIN });
      const seen = await request(app).get(photoUrl).set('Authorization', admin.auth);
      expect([seen.status, seen.headers['content-type']]).toEqual([200, 'image/png']);
      const author = await createUser({ role: UserRole.AUTHOR });
      expect((await request(app).get(photoUrl).set('Authorization', author.auth)).status).toBe(403);
      expect((await request(app).get(photoUrl)).status).toBe(401);
    });

    it('stores the application, the CV (privately) and an audit entry, confirms by e-mail and creates NO account', async () => {
      const email = freshEmail();
      const filesBefore = storedFiles();
      const res = await apply({
        fields: {
          email: email.toUpperCase(),
          keywords: 'Compilers; compilers , Languages\nDebugging',
          orcid: '0000-0002-1825-0097',
        },
        ip: freshIp(),
      });

      expect(res.status).toBe(202);
      expect(res.body.success).toBe(true);
      expect(res.body.data.message).toMatch(/received/i);

      const stored = await prisma.evaluatorApplication.findFirstOrThrow({ where: { email } });
      expect(stored.status).toBe(ApplicationStatus.PENDING);
      expect(stored.keywords).toEqual(['Compilers', 'Languages', 'Debugging']); // trimmed, split, de-duplicated
      expect(stored.orcid).toBe('0000-0002-1825-0097');
      expect(stored.conflictDeclaration).toBe(true);
      expect(stored.reviewedAt).toBeNull();

      // the CV is in private storage under a server-generated key, never the client's file name
      expect(stored.cvFileKey).toMatch(/^applications\/[0-9a-f-]{36}\/cv-[0-9a-f-]{36}\.pdf$/);
      expect(
        fs.existsSync(path.join(process.env.UPLOAD_BASE_DIR as string, stored.cvFileKey)),
      ).toBe(true);
      expect(storedFiles()).toBe(filesBefore + 1);

      // evaluators stay invite-only: applying creates no account and no invitation
      expect(await prisma.user.count({ where: { email } })).toBe(0);
      expect(await prisma.invitationToken.count({ where: { email } })).toBe(0);

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'EVALUATOR_APPLICATION_SUBMITTED', entityId: stored.id },
      });
      expect(audit.userRole).toBe('ANONYMOUS');
      expect(audit.ipAddress).toMatch(/^10\.30\./);
      expect(JSON.stringify(audit.details)).not.toContain(email);

      await vi.waitFor(() => expect(outbox.to(email)).toHaveLength(1));
      const mail = outbox.to(email)[0];
      expect(mail.subject).toMatch(/received your application/i);
      expect(mail.text).toContain('Grace');
      expect(mail.text).not.toMatch(/token=/); // a confirmation is not an invitation
    });

    it('accepts a DOCX CV and a blank ORCID (stored as none)', async () => {
      const email = freshEmail();
      const res = await apply({
        fields: { email, orcid: '' },
        cv: await sampleDocx('cv'),
        cvName: 'résumé.docx',
      });
      expect(res.status).toBe(202);
      const stored = await prisma.evaluatorApplication.findFirstOrThrow({ where: { email } });
      expect(stored.orcid).toBeNull();
      expect(stored.cvFileKey.endsWith('.docx')).toBe(true);
    });

    describe('validation', () => {
      it.each([
        ['a missing CV', { cv: null }, 'CV_REQUIRED'],
        [
          'a missing declaration of no conflicts',
          { fields: { conflictDeclaration: undefined } },
          'VALIDATION_ERROR',
        ],
        [
          'a declaration that is not confirmed',
          { fields: { conflictDeclaration: 'false' } },
          'VALIDATION_ERROR',
        ],
        ['an invalid e-mail address', { fields: { email: 'not-an-email' } }, 'VALIDATION_ERROR'],
        ['no keywords', { fields: { keywords: ' , ; ' } }, 'VALIDATION_ERROR'],
        [
          'more than ten keywords',
          { fields: { keywords: 'a1,b2,c3,d4,e5,f6,g7,h8,i9,j10,k11' } },
          'VALIDATION_ERROR',
        ],
        ['a malformed ORCID', { fields: { orcid: '1234' } }, 'VALIDATION_ERROR'],
        ['an unknown form field', { fields: { role: 'EVALUATOR' } }, 'VALIDATION_ERROR'],
      ] as const)('rejects %s with 400 and stores nothing', async (_label, options, code) => {
        const rows = await prisma.evaluatorApplication.count();
        const files = storedFiles();
        const res = await apply(options as ApplyOptions);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe(code);
        expect(await prisma.evaluatorApplication.count()).toBe(rows);
        expect(storedFiles()).toBe(files);
      });

      it('strips markup from free-text fields (stored-XSS defence)', async () => {
        const email = freshEmail();
        await apply({
          fields: {
            email,
            affiliation: 'Uni <script>alert(1)</script> of Tests',
            discipline: '<b>Biology</b>',
          },
        });
        const stored = await prisma.evaluatorApplication.findFirstOrThrow({ where: { email } });
        expect(stored.affiliation).not.toMatch(/<\/?[a-z]/i);
        expect(stored.discipline).toBe('Biology');
      });
    });

    describe('CV file rules', () => {
      it('refuses an executable renamed to .pdf (magic-byte check)', async () => {
        const res = await apply({ cv: fakeExecutable(), cvName: 'cv.pdf' });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
      });

      it('refuses a file that is not a PDF or DOCX at all', async () => {
        const res = await apply({ cv: Buffer.from('plain text cv'), cvName: 'cv.txt' });
        expect(res.status).toBe(400);
      });

      it('refuses a CV over 5 MB with 413 and leaves nothing behind', async () => {
        const rows = await prisma.evaluatorApplication.count();
        const files = storedFiles();
        const big = Buffer.concat([
          Buffer.from('%PDF-1.4\n'),
          Buffer.alloc(5 * 1024 * 1024 + 4096),
        ]);
        const res = await apply({ cv: big });
        expect(res.status).toBe(413);
        expect(res.body.error.code).toBe('FILE_TOO_LARGE');
        expect(await prisma.evaluatorApplication.count()).toBe(rows);
        expect(storedFiles()).toBe(files);
      });

      it('fails closed when the malware scanner flags the CV or is unreachable', async () => {
        const rows = await prisma.evaluatorApplication.count();
        setFileScanner({
          name: 'infected',
          scan: async () => ({ clean: false, signature: 'Eicar-Test' }),
        });
        const infected = await apply();
        expect(infected.status).toBe(422);
        expect(infected.body.error.code).toBe('MALWARE_DETECTED');

        setFileScanner({
          name: 'down',
          scan: async () => {
            throw new Error('ECONNREFUSED');
          },
        });
        expect((await apply()).status).toBe(503);
        expect(await prisma.evaluatorApplication.count()).toBe(rows);
      });
    });

    describe('abuse limits', () => {
      it('allows 3 submissions per address per hour (valid or not) and then answers 429', async () => {
        const ip = freshIp();
        expect((await apply({ ip })).status).toBe(202);
        expect((await apply({ ip, fields: { email: 'invalid' } })).status).toBe(400); // failures count too
        expect((await apply({ ip })).status).toBe(202);
        const blocked = await apply({ ip });
        expect(blocked.status).toBe(429);
        expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
        // another address is unaffected
        expect((await apply()).status).toBe(202);
      });

      it('allows only one open application per e-mail address, answering exactly like a first application', async () => {
        const email = freshEmail();
        const first = await apply({ fields: { email } });
        const second = await apply({ fields: { email } });
        expect(second.status).toBe(first.status);
        expect(stable(second.body)).toEqual(stable(first.body));
        expect(await prisma.evaluatorApplication.count({ where: { email } })).toBe(1);
        await vi.waitFor(() => expect(outbox.to(email)).toHaveLength(1)); // and only one confirmation e-mail
      });

      it('exactly one of two simultaneous submissions for the same address is stored (and its CV kept)', async () => {
        const email = freshEmail();
        const files = storedFiles();
        const [a, b] = await Promise.all([
          apply({ fields: { email } }),
          apply({ fields: { email } }),
        ]);
        expect([a.status, b.status]).toEqual([202, 202]);
        expect(await prisma.evaluatorApplication.count({ where: { email } })).toBe(1);
        expect(storedFiles()).toBe(files + 1); // the loser's CV was cleaned up
      });

      it('quietly ignores submissions that fill the hidden honeypot field', async () => {
        const email = freshEmail();
        const files = storedFiles();
        const res = await apply({ fields: { email, website: 'https://spam.example' } });
        expect(res.status).toBe(202);
        expect(await prisma.evaluatorApplication.count({ where: { email } })).toBe(0);
        expect(storedFiles()).toBe(files);
        expect(outbox.to(email)).toHaveLength(0);
      });

      it('stops accepting when the open queue reaches its ceiling (503), without confirming or denying any address', async () => {
        const before = env.MAX_PENDING_APPLICATIONS;
        const open = await prisma.evaluatorApplication.count({
          where: { status: ApplicationStatus.PENDING },
        });
        (env as { MAX_PENDING_APPLICATIONS: number }).MAX_PENDING_APPLICATIONS = open;
        try {
          const res = await apply();
          expect(res.status).toBe(503);
          expect(res.body.error.code).toBe('APPLICATIONS_CLOSED');
          // even a known address gets the same refusal, so the ceiling cannot be used to probe
          const known = await seed(ApplicationStatus.PENDING);
          const knownRes = await apply({ fields: { email: known.email } });
          expect(knownRes.status).toBe(503);
        } finally {
          (env as { MAX_PENDING_APPLICATIONS: number }).MAX_PENDING_APPLICATIONS = before;
        }
      });
    });

    describe('no enumeration of accounts or applications', () => {
      it('answers a valid submission identically whether the address is new, has an account, is pending or was rejected', async () => {
        const pending = await seed(ApplicationStatus.PENDING);
        const rejected = await seed(ApplicationStatus.REJECTED);
        const approved = await seed(ApplicationStatus.APPROVED);
        const rows = await prisma.evaluatorApplication.count();
        const files = storedFiles();

        const responses = await Promise.all([
          apply(), // brand new
          apply({ fields: { email: author.email } }), // existing author account
          apply({ fields: { email: evaluator.email } }), // existing evaluator account
          apply({ fields: { email: admin.email } }), // existing administrator account
          apply({ fields: { email: pending.email } }),
          apply({ fields: { email: rejected.email } }), // rejected moments ago
          apply({ fields: { email: approved.email } }),
        ]);
        for (const res of responses) expect(res.status).toBe(202);
        const [fresh, ...known] = responses;
        for (const res of known) expect(stable(res.body)).toEqual(stable(fresh.body));

        // only the brand-new address produced a row and a file; nothing was sent to any known address
        expect(await prisma.evaluatorApplication.count()).toBe(rows + 1);
        expect(storedFiles()).toBe(files + 1);
        await new Promise((r) => setTimeout(r, 50));
        for (const email of [
          author.email,
          evaluator.email,
          admin.email,
          pending.email,
          rejected.email,
          approved.email,
        ]) {
          expect(outbox.to(email)).toHaveLength(0);
        }
      });

      it('answers a BROKEN submission identically for known and unknown addresses (no oracle through errors)', async () => {
        const known = await seed(ApplicationStatus.PENDING);
        for (const broken of [
          { cv: fakeExecutable() },
          { cv: Buffer.from('nope'), cvName: 'cv.txt' },
        ] as const) {
          const unknownRes = await apply({ ...broken });
          const knownRes = await apply({ ...broken, fields: { email: known.email } });
          expect(knownRes.status).toBe(unknownRes.status);
          expect(stable(knownRes.body)).toEqual(stable(unknownRes.body));
        }
        setFileScanner({
          name: 'infected',
          scan: async () => ({ clean: false, signature: 'Eicar-Test' }),
        });
        const unknownInfected = await apply();
        const knownInfected = await apply({ fields: { email: known.email } });
        expect(knownInfected.status).toBe(unknownInfected.status);
        expect(stable(knownInfected.body)).toEqual(stable(unknownInfected.body));
      });

      it('lets a rejected applicant apply again only after the 90-day cool-down', async () => {
        const recent = await seed(ApplicationStatus.REJECTED, {
          reviewedAt: new Date(Date.now() - 80 * 864e5),
        });
        const old = await seed(ApplicationStatus.REJECTED, {
          reviewedAt: new Date(Date.now() - 100 * 864e5),
        });
        await apply({ fields: { email: recent.email } });
        await apply({ fields: { email: old.email } });
        expect(await prisma.evaluatorApplication.count({ where: { email: recent.email } })).toBe(1);
        expect(await prisma.evaluatorApplication.count({ where: { email: old.email } })).toBe(2);
      });
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('database guarantees (defence in depth behind the API)', () => {
    const base = {
      firstName: 'Db',
      lastName: 'Test',
      affiliation: 'DB University',
      discipline: 'Math',
      keywords: ['algebra'],
      cvFileKey: 'applications/none/cv.pdf',
      cvFileName: 'cv.pdf',
      cvFileSizeBytes: 1,
      cvChecksum: 'b'.repeat(64),
      conflictDeclaration: true,
    };

    it('rejects an upper-case e-mail, no keywords, an unconfirmed declaration and a malformed ORCID', async () => {
      const create = (data: Record<string, unknown>) =>
        prisma.evaluatorApplication.create({ data: { ...base, email: freshEmail(), ...data } });
      await expect(create({ email: 'UPPER@CASE.TEST' })).rejects.toThrow();
      await expect(create({ keywords: [] })).rejects.toThrow();
      await expect(create({ conflictDeclaration: false })).rejects.toThrow();
      await expect(create({ orcid: 'nope' })).rejects.toThrow();
      await expect(create({ status: ApplicationStatus.APPROVED })).rejects.toThrow(); // decided without reviewedAt
    });

    it('allows only one PENDING application per address at the index level', async () => {
      const email = freshEmail();
      await prisma.evaluatorApplication.create({ data: { ...base, email } });
      await expect(
        prisma.evaluatorApplication.create({ data: { ...base, email } }),
      ).rejects.toThrow();
    });

    it('makes a decision final: the verdict and the notes can no longer change', async () => {
      const decided = await seed(ApplicationStatus.REJECTED);
      await expect(
        prisma.evaluatorApplication.update({
          where: { id: decided.id },
          data: { status: ApplicationStatus.PENDING, reviewedAt: null },
        }),
      ).rejects.toThrow(/immutable/);
      await expect(
        prisma.evaluatorApplication.update({
          where: { id: decided.id },
          data: { reviewerNotes: 'rewriting history' },
        }),
      ).rejects.toThrow(/immutable/);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('the admin queue', () => {
    let first: Awaited<ReturnType<typeof seed>>;
    let second: Awaited<ReturnType<typeof seed>>;

    beforeAll(async () => {
      first = await seed(ApplicationStatus.PENDING);
      await new Promise((resolve) => setTimeout(resolve, 10)); // distinct creation times
      second = await seed(ApplicationStatus.PENDING);
    });

    it('is closed to anonymous callers, authors and evaluators on every endpoint', async () => {
      const calls = [
        () => request(app).get(ADMIN_URL),
        () => request(app).get(`${ADMIN_URL}/${first.id}`),
        () => request(app).get(`${ADMIN_URL}/${first.id}/cv`),
        () => request(app).post(`${ADMIN_URL}/${first.id}/approve`).send({}),
        () =>
          request(app)
            .post(`${ADMIN_URL}/${first.id}/reject`)
            .send({ notes: 'not suitable at all' }),
      ];
      for (const call of calls) {
        expect((await call().set('X-Requested-With', 'XMLHttpRequest')).status).toBe(401);
        expect(
          (await call().set('Authorization', author.auth).set('X-Requested-With', 'XMLHttpRequest'))
            .status,
        ).toBe(403);
        expect(
          (
            await call()
              .set('Authorization', evaluator.auth)
              .set('X-Requested-With', 'XMLHttpRequest')
          ).status,
        ).toBe(403);
      }
      expect(
        (await prisma.evaluatorApplication.findUniqueOrThrow({ where: { id: first.id } })).status,
      ).toBe(ApplicationStatus.PENDING);
    });

    it('lists with counts, filters, search and pagination — and never exposes storage keys or IP addresses', async () => {
      const res = await request(app)
        .get(`${ADMIN_URL}?status=PENDING&pageSize=1`)
        .set('Authorization', admin.auth);
      expect(res.status).toBe(200);
      expect(res.body.data.items).toHaveLength(1);
      expect(res.body.meta).toMatchObject({ page: 1, pageSize: 1 });
      expect(res.body.data.counts.PENDING).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(res.body)).not.toMatch(
        /cvFileKey|applications\/|submittedFromIp|reviewerNotes/,
      );

      // the open queue is first-in-first-out
      const fifo = await request(app)
        .get(`${ADMIN_URL}?status=PENDING&pageSize=100`)
        .set('Authorization', admin.auth);
      const ids = fifo.body.data.items.map((i: { id: string }) => i.id);
      expect(ids.indexOf(first.id)).toBeLessThan(ids.indexOf(second.id));

      const search = await request(app)
        .get(`${ADMIN_URL}?q=${encodeURIComponent(first.email)}`)
        .set('Authorization', admin.auth);
      expect(search.body.data.items.map((i: { id: string }) => i.id)).toContain(first.id);

      expect(
        (await request(app).get(`${ADMIN_URL}?status=BOGUS`).set('Authorization', admin.auth))
          .status,
      ).toBe(400);
      expect(
        (await request(app).get(`${ADMIN_URL}/not-a-uuid`).set('Authorization', admin.auth)).status,
      ).toBe(400);
    });

    it('shows the full detail (declaration, internal notes) to admins only', async () => {
      const res = await request(app)
        .get(`${ADMIN_URL}/${first.id}`)
        .set('Authorization', admin.auth);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        id: first.id,
        conflictDeclaration: true,
        cvFileName: 'cv.pdf',
        reviewerNotes: null,
        reviewedBy: null,
        invitation: null,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/cvFileKey|applications\//);
      expect(
        (
          await request(app)
            .get(`${ADMIN_URL}/00000000-0000-4000-8000-000000000000`)
            .set('Authorization', admin.auth)
        ).status,
      ).toBe(404);
    });

    it('streams the CV only to administrators, as an attachment, and audits every download', async () => {
      const email = freshEmail();
      const cv = await samplePdf('downloadable cv');
      await apply({ fields: { email }, cv });
      const stored = await prisma.evaluatorApplication.findFirstOrThrow({ where: { email } });

      const res = await request(app)
        .get(`${ADMIN_URL}/${stored.id}/cv`)
        .set('Authorization', admin.auth)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="application-Hopper-[0-9a-f]{8}\.pdf"$/,
      );
      expect(res.headers['cache-control']).toContain('no-store');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect((res.body as Buffer).equals(cv)).toBe(true);

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'EVALUATOR_APPLICATION_CV_DOWNLOADED', entityId: stored.id },
      });
      expect(audit).toMatchObject({ userId: admin.id, userRole: 'ADMIN' });
      expect(
        (await request(app).get(`${ADMIN_URL}/${stored.id}/cv`).set('Authorization', author.auth))
          .status,
      ).toBe(403);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('approval creates the normal invitation (and nothing else)', () => {
    async function applicant() {
      const email = freshEmail();
      await apply({
        fields: {
          email,
          firstName: 'Margaret',
          lastName: 'Hamilton',
          discipline: 'Software Engineering',
        },
      });
      const stored = await prisma.evaluatorApplication.findFirstOrThrow({ where: { email } });
      await vi.waitFor(() => expect(outbox.to(email)).toHaveLength(1));
      outbox.clear();
      return stored;
    }
    const approve = (id: string, body: Record<string, unknown> = {}) =>
      request(app)
        .post(`${ADMIN_URL}/${id}/approve`)
        .set('Authorization', admin.auth)
        .set('X-Requested-With', 'XMLHttpRequest')
        .send(body);
    const reject = (id: string, body: Record<string, unknown>) =>
      request(app)
        .post(`${ADMIN_URL}/${id}/reject`)
        .set('Authorization', admin.auth)
        .set('X-Requested-With', 'XMLHttpRequest')
        .send(body);

    it('creates a hashed single-use invitation, e-mails the applicant, records the decision and audits it', async () => {
      const stored = await applicant();
      const res = await approve(stored.id, { notes: 'Strong publication record in the field.' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('APPROVED');
      expect(res.body.data.invitation).toMatchObject({ status: 'PENDING', usedAt: null });
      expect(res.body.data.reviewedBy).toBeTruthy();
      expect(res.body.data.reviewerNotes).toBe('Strong publication record in the field.');

      const updated = await prisma.evaluatorApplication.findUniqueOrThrow({
        where: { id: stored.id },
        include: { invitation: true },
      });
      expect(updated).toMatchObject({ status: 'APPROVED', reviewedById: admin.id });
      expect(updated.reviewedAt).toBeInstanceOf(Date);
      expect(updated.invitation).toMatchObject({
        email: stored.email,
        discipline: 'Software Engineering',
        purpose: 'EVALUATOR_REGISTRATION', // the account invitation (not a per-paper review invitation)
        usedAt: null,
      });
      expect(updated.invitation?.tokenHash).toMatch(/^[0-9a-f]{64}$/); // only a hash is stored

      // the applicant receives the invitation: personal greeting, link on the dedicated evaluator page, raw token only in the mail
      const [mail] = outbox.to(stored.email);
      expect(mail.text).toContain('Margaret Hamilton');
      expect(mail.text).toMatch(/\/evaluator\/accept-invitation\?token=[0-9a-f]{64}/);
      expect(mail.text).toContain('approved your application');
      expect(JSON.stringify(res.body)).not.toMatch(/token=/);
      expect(await prisma.user.count({ where: { email: stored.email } })).toBe(0); // still no account

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'EVALUATOR_APPLICATION_APPROVED', entityId: stored.id },
      });
      expect(audit).toMatchObject({ userId: admin.id, userRole: 'ADMIN' });
      expect(audit.details).toMatchObject({ invitationId: updated.invitationId, hasNotes: true });
    });

    it('completes the journey: the applicant accepts the invitation, becomes an EVALUATOR, signs in on the evaluator portal only', async () => {
      const stored = await applicant();
      expect((await approve(stored.id)).status).toBe(200);
      const token = /accept-invitation\?token=([0-9a-f]{64})/.exec(
        outbox.to(stored.email)[0].text,
      )![1];

      const accepted = await acceptInvitation(
        {
          token,
          password: TEST_PASSWORD,
          firstName: 'Margaret',
          lastName: 'Hamilton',
          affiliation: 'Draper Laboratory',
          country: 'United States',
        },
        TINY_PNG,
        freshIp(),
      );
      expect(accepted.status).toBe(201);
      expect(accepted.body.data.user.role).toBe('EVALUATOR');

      const asEvaluator = await request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', freshIp())
        .send({ portal: 'EVALUATOR', email: stored.email, password: TEST_PASSWORD });
      expect(asEvaluator.status).toBe(200);
      const asAuthor = await request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', freshIp())
        .send({ portal: 'AUTHOR', email: stored.email, password: TEST_PASSWORD });
      expect(asAuthor.status).toBe(401);

      // the invitation is single-use, and the queue now shows it as accepted
      const replay = await acceptInvitation(
        {
          token,
          password: TEST_PASSWORD,
          firstName: 'M',
          lastName: 'H',
          affiliation: 'Somewhere',
          country: 'Nowhere',
        },
        TINY_PNG,
        freshIp(),
      );
      expect(replay.status).toBe(400);
      const detail = await request(app)
        .get(`${ADMIN_URL}/${stored.id}`)
        .set('Authorization', admin.auth);
      expect(detail.body.data.invitation.status).toBe('ACCEPTED');
    });

    it('is a one-way decision: approving or rejecting again answers 409', async () => {
      const stored = await applicant();
      expect((await approve(stored.id)).status).toBe(200);
      for (const again of [
        await approve(stored.id),
        await reject(stored.id, { notes: 'changed my mind later' }),
      ]) {
        expect(again.status).toBe(409);
        expect(again.body.error.code).toBe('APPLICATION_ALREADY_DECIDED');
      }
    });

    it('lets exactly one of two simultaneous approvals win — one invitation, one e-mail', async () => {
      const stored = await applicant();
      const results = await Promise.all([approve(stored.id), approve(stored.id)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await prisma.invitationToken.count({ where: { email: stored.email } })).toBe(1);
      expect(outbox.to(stored.email)).toHaveLength(1);
    });

    it('stays PENDING when the invitation cannot be created because an account appeared meanwhile', async () => {
      const stored = await applicant();
      await createUser({ role: UserRole.AUTHOR, email: stored.email });
      const res = await approve(stored.id);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EMAIL_ALREADY_REGISTERED_AS_AUTHOR');
      expect(
        (await prisma.evaluatorApplication.findUniqueOrThrow({ where: { id: stored.id } })).status,
      ).toBe(ApplicationStatus.PENDING);
    });

    it('stays PENDING, leaves no usable token and audits the failure when the invitation e-mail cannot be delivered', async () => {
      const stored = await applicant();
      vi.spyOn(emailService, 'sendEvaluatorInvitationEmail').mockResolvedValueOnce({
        success: false,
        error: 'SMTP down',
      });
      const res = await approve(stored.id);
      expect(res.status).toBe(502);

      const after = await prisma.evaluatorApplication.findUniqueOrThrow({
        where: { id: stored.id },
      });
      expect(after).toMatchObject({
        status: ApplicationStatus.PENDING,
        invitationId: null,
        reviewedAt: null,
      });
      const tokens = await prisma.invitationToken.findMany({ where: { email: stored.email } });
      expect(tokens.every((t) => t.expiresAt.getTime() <= Date.now())).toBe(true);

      // …and the admin can simply try again
      expect((await approve(stored.id)).status).toBe(200);
    });

    it('rejection: requires an internal reason, records the decision, sends a polite e-mail that never contains the notes, and is audited', async () => {
      const stored = await applicant();
      expect((await reject(stored.id, {})).status).toBe(400);
      expect((await reject(stored.id, { notes: 'short' })).status).toBe(400);

      const secret = 'Insufficient publications in the stated discipline; SECRET-INTERNAL-NOTE';
      const res = await reject(stored.id, { notes: secret });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('REJECTED');
      expect(res.body.data.invitation).toBeNull();

      const [mail] = outbox.to(stored.email);
      expect(mail.subject).toMatch(/your application/i);
      expect(mail.text).toContain('Margaret');
      expect(mail.text).toMatch(/not able to offer you a place/i);
      expect(mail.text + mail.html).not.toContain('SECRET-INTERNAL-NOTE');
      expect(mail.text).not.toMatch(/token=/);
      expect(await prisma.invitationToken.count({ where: { email: stored.email } })).toBe(0);
      expect(await prisma.user.count({ where: { email: stored.email } })).toBe(0);

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'EVALUATOR_APPLICATION_REJECTED', entityId: stored.id },
      });
      expect(audit).toMatchObject({ userId: admin.id, userRole: 'ADMIN' });
      expect(JSON.stringify(audit.details)).not.toContain('SECRET-INTERNAL-NOTE');
    });

    it('keeps the rejection even when the polite e-mail cannot be sent, and audits that failure', async () => {
      const stored = await applicant();
      vi.spyOn(emailService, 'sendMail').mockResolvedValueOnce({
        success: false,
        error: 'mailbox unavailable',
      });
      const res = await reject(stored.id, { notes: 'Does not meet the eligibility criteria.' });
      expect(res.status).toBe(200);
      expect(
        (await prisma.evaluatorApplication.findUniqueOrThrow({ where: { id: stored.id } })).status,
      ).toBe(ApplicationStatus.REJECTED);
      const failure = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'EVALUATOR_APPLICATION_EMAIL_FAILED', entityId: stored.id },
      });
      expect(failure.details).toMatchObject({ kind: 'DECLINED' });
    });

    it('leaves a full audit trail for the whole life of an application', async () => {
      const stored = await applicant();
      await request(app).get(`${ADMIN_URL}/${stored.id}/cv`).set('Authorization', admin.auth);
      await approve(stored.id);
      const actions = (
        await prisma.auditLog.findMany({
          where: { entityType: 'EvaluatorApplication', entityId: stored.id },
          orderBy: { createdAt: 'asc' },
        })
      ).map((a) => a.action);
      expect(actions).toEqual([
        'EVALUATOR_APPLICATION_SUBMITTED',
        'EVALUATOR_APPLICATION_CV_DOWNLOADED',
        'EVALUATOR_APPLICATION_APPROVED',
      ]);
    });

    it('does not weaken invite-only registration: evaluators still cannot self-register', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .set('X-Forwarded-For', freshIp())
        .send({
          email: freshEmail(),
          password: TEST_PASSWORD,
          firstName: 'Sneaky',
          lastName: 'Evaluator',
          affiliation: 'Somewhere',
          country: 'Nowhere',
          role: 'EVALUATOR',
        });
      expect(res.status).toBe(400);
    });
  });
});
