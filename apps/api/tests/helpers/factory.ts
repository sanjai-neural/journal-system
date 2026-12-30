import crypto from 'node:crypto';
import request from 'supertest';
import { UserRole } from '@prisma/client';
import { app } from '../../src/app.js';
import { prisma } from '../../src/db/client.js';
import { PasswordService } from '../../src/modules/auth/password.service.js';
import { TokenService } from '../../src/modules/auth/token.service.js';
import { emailService } from '../../src/services/email/email.service.js';
import type { MemoryEmailAdapter } from '../../src/services/email/adapters/memory.adapter.js';
import { samplePdf } from './files.js';

export const TEST_PASSWORD = 'Str0ng!Passw0rd#2026';
let cachedPasswordHash: string | undefined;

async function passwordHash(): Promise<string> {
  cachedPasswordHash ??= await PasswordService.hashPassword(TEST_PASSWORD);
  return cachedPasswordHash;
}

export interface TestUser {
  id: string;
  email: string;
  role: UserRole;
  firstName: string;
  lastName: string;
  /** `Bearer <jwt>` header value bound to a real, active DB session. */
  auth: string;
}

export interface CreateUserOptions {
  role?: UserRole;
  email?: string;
  firstName?: string;
  lastName?: string;
  affiliation?: string;
  verified?: boolean;
  active?: boolean;
  discipline?: string;
  specializations?: string[];
  maxActiveReviews?: number;
  available?: boolean;
}

let counter = 0;

/** Creates a user directly in the DB (fast) together with a live session and signed access token. */
export async function createUser(options: CreateUserOptions = {}): Promise<TestUser> {
  const role = options.role ?? UserRole.AUTHOR;
  counter += 1;
  const slug = `${role.toLowerCase()}${counter}${crypto.randomBytes(2).toString('hex')}`;
  // Unique domain per user: shared institutional domains are (correctly) treated as conflicts of interest.
  const email = (options.email ?? `${slug}@${slug}.example.test`).toLowerCase();
  const verified = options.verified ?? true;

  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await passwordHash(),
      role,
      isEmailVerified: verified,
      emailVerifiedAt: verified ? new Date() : null,
      isActive: options.active ?? true,
      authorProfile: {
        create: {
          firstName: options.firstName ?? `First${counter}`,
          lastName: options.lastName ?? `Last${counter}`,
          affiliation: options.affiliation ?? `${slug} University`,
          country: 'Testland',
        },
      },
      ...(role === UserRole.EVALUATOR
        ? {
            evaluatorExpertise: {
              create: {
                discipline: options.discipline ?? 'Computer Science',
                specializations: options.specializations ?? ['Algorithms'],
                maxActiveReviews: options.maxActiveReviews ?? 3,
                isAvailable: options.available ?? true,
              },
            },
          }
        : {}),
    },
    include: { authorProfile: true },
  });

  const session = await prisma.userSession.create({
    data: {
      userId: user.id,
      refreshTokenHash: crypto.randomBytes(32).toString('hex'),
      familyId: crypto.randomUUID(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  const token = TokenService.generateAccessToken({
    userId: user.id,
    email: user.email,
    role: user.role,
    sessionId: session.id,
    isEmailVerified: user.isEmailVerified,
  });

  return {
    id: user.id,
    email: user.email,
    role: user.role,
    firstName: user.authorProfile!.firstName,
    lastName: user.authorProfile!.lastName,
    auth: `Bearer ${token}`,
  };
}

export const api = () => request(app);

/** A 1x1 PNG; the server judges photos by content, so this is a real one. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** The multipart invitation acceptance: every field as text, plus the required profile photo (null omits it). */
export function acceptInvitation(
  fields: Record<string, string | string[]>,
  photo: Buffer | null = TINY_PNG,
  ip?: string,
) {
  const req = request(app).post('/api/v1/auth/evaluators/accept');
  if (ip) req.set('X-Forwarded-For', ip);
  for (const [name, value] of Object.entries(fields)) req.field(name, String(value));
  if (photo) req.attach('photo', photo, 'photo.png');
  return req;
}

// ---------------------------------------------------------------------------
// Email outbox (memory adapter is forced in the test environment)
// ---------------------------------------------------------------------------
export const outbox = {
  adapter: () => emailService.getProvider() as MemoryEmailAdapter,
  all: () => outbox.adapter().getSentMessages(),
  last: () => outbox.adapter().getLastMessage(),
  clear: () => outbox.adapter().clear(),
  to: (address: string) => outbox.all().filter((m) => m.to === address.toLowerCase()),
};

// ---------------------------------------------------------------------------
// Paper lifecycle helpers (HTTP-level so the real middleware chain is exercised)
// ---------------------------------------------------------------------------
export interface DraftOptions {
  title?: string;
  abstract?: string;
  subjectCategory?: string;
  keywords?: string[];
  /** Multi-journal support (AGENTS.md §3.6, chunk 4). Omitted: defaults to the default journal. */
  journalId?: string;
  requestedIssueId?: string;
  subjectCategoryId?: string;
}

export async function createDraft(author: TestUser, options: DraftOptions = {}) {
  const res = await api()
    .post('/api/v1/papers')
    .set('Authorization', author.auth)
    .send({
      title: options.title ?? 'A Rigorous Study of Distributed Consensus Protocols',
      abstract:
        options.abstract ??
        'We study the safety and liveness properties of leader-based consensus protocols under partial synchrony and present a new proof technique.',
      // subjectCategoryId (when given) already satisfies the "one of the two" rule on its own.
      ...(options.subjectCategoryId
        ? {}
        : { subjectCategory: options.subjectCategory ?? 'Computer Science' }),
      keywords: options.keywords ?? ['consensus', 'distributed systems'],
      ...(options.journalId ? { journalId: options.journalId } : {}),
      ...(options.requestedIssueId ? { requestedIssueId: options.requestedIssueId } : {}),
      ...(options.subjectCategoryId ? { subjectCategoryId: options.subjectCategoryId } : {}),
    });
  if (res.status !== 201)
    throw new Error(`createDraft failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; paperCode: string };
}

export async function addCoAuthor(
  author: TestUser,
  paperId: string,
  data: Partial<{
    firstName: string;
    lastName: string;
    email: string;
    affiliation: string;
    country: string;
    isCorresponding: boolean;
    authorOrder: number;
  }> = {},
) {
  const res = await api()
    .post(`/api/v1/papers/${paperId}/authors`)
    .set('Authorization', author.auth)
    .send({
      firstName: data.firstName ?? author.firstName,
      lastName: data.lastName ?? author.lastName,
      email: data.email ?? author.email,
      affiliation: data.affiliation ?? 'Test University',
      country: data.country ?? 'Testland',
      isCorresponding: data.isCorresponding ?? true,
      authorOrder: data.authorOrder ?? 1,
    });
  if (res.status !== 201)
    throw new Error(`addCoAuthor failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string };
}

export async function uploadFiles(
  author: TestUser,
  paperId: string,
  files: { manuscript: Buffer; blinded?: Buffer; ext?: 'pdf' | 'docx' },
) {
  const ext = files.ext ?? 'pdf';
  let req = api()
    .post(`/api/v1/papers/${paperId}/files`)
    .set('Authorization', author.auth)
    .attach('manuscript', files.manuscript, `manuscript.${ext}`);
  if (files.blinded) {
    req = req
      .attach('blindedManuscript', files.blinded, `blinded.${ext}`)
      .field('blindedConfirmed', 'true');
  }
  return req;
}

/** Creates a fully valid draft (author roster + original + blinded PDF) and submits it. */
export async function submitPaperViaApi(
  author: TestUser,
  options: DraftOptions & {
    coAuthors?: Array<{ firstName: string; lastName: string; email: string; affiliation?: string }>;
  } = {},
) {
  const draft = await createDraft(author, options);
  await addCoAuthor(author, draft.id, { authorOrder: 1, isCorresponding: true });
  let order = 2;
  for (const co of options.coAuthors ?? []) {
    await addCoAuthor(author, draft.id, {
      ...co,
      isCorresponding: false,
      authorOrder: order++,
    });
  }
  const label = `${draft.paperCode}-${crypto.randomBytes(3).toString('hex')}`;
  const upload = await uploadFiles(author, draft.id, {
    manuscript: await samplePdf(`${label}-original`, { author: 'Dr. Identifiable Author' }),
    blinded: await samplePdf(`${label}-blinded`),
  });
  if (upload.status !== 201)
    throw new Error(`upload failed: ${upload.status} ${JSON.stringify(upload.body)}`);
  const submit = await api()
    .post(`/api/v1/papers/${draft.id}/submit`)
    .set('Authorization', author.auth);
  if (submit.status !== 200)
    throw new Error(`submit failed: ${submit.status} ${JSON.stringify(submit.body)}`);
  return draft;
}

// ---------------------------------------------------------------------------
// Editorial helpers
// ---------------------------------------------------------------------------
export function tokenFromEmail(message: { text: string }, pattern: RegExp): string {
  const match = pattern.exec(message.text);
  if (!match) throw new Error(`No token matching ${pattern} found in email:\n${message.text}`);
  return match[1];
}

export const INVITATION_TOKEN_PATTERN = /\/evaluator\/invitations\/([a-f0-9]{64})/;

/** Admin passes desk screening so the paper awaits reviewer assignment. */
export async function screenPaper(admin: TestUser, paperId: string) {
  const res = await api()
    .post(`/api/v1/admin/papers/${paperId}/desk-screening`)
    .set('Authorization', admin.auth)
    .send({ action: 'PROCEED_TO_REVIEW', decisionNotes: 'In scope and compliant.' });
  if (res.status !== 200)
    throw new Error(`screenPaper failed: ${res.status} ${JSON.stringify(res.body)}`);
}

export async function assignEvaluators(
  admin: TestUser,
  paperId: string,
  evaluators: [TestUser, TestUser],
  extra: Record<string, unknown> = {},
) {
  return api()
    .post(`/api/v1/admin/papers/${paperId}/assignments`)
    .set('Authorization', admin.auth)
    .send({ evaluatorIds: evaluators.map((e) => e.id), ...extra });
}

/** Continues a paper's existing evaluator panel into a new round (evaluator continuity). */
export async function continueWithPanel(
  admin: TestUser,
  paperId: string,
  extra: Record<string, unknown> = {},
) {
  return api()
    .post(`/api/v1/admin/papers/${paperId}/assignments/continue`)
    .set('Authorization', admin.auth)
    .send(extra);
}

/** Evaluator accepts through the authenticated endpoint. */
export async function acceptAssignment(evaluator: TestUser, assignmentId: string) {
  return api()
    .post(`/api/v1/evaluator/assignments/${assignmentId}/respond`)
    .set('Authorization', evaluator.auth)
    .send({ action: 'ACCEPT' });
}
