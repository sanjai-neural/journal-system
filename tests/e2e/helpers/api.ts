import fs from 'node:fs';
import { request, type APIRequestContext, type APIResponse } from '@playwright/test';
import { E2E } from '../../../playwright.config';
import { waitForEmail } from './outbox';
import { adminCodes } from './totp-admin';
import { PASSWORD, PHOTO, fixture } from './ui';

/**
 * Fast, deterministic provisioning of users and records through the REAL HTTP API of the E2E stack.
 * Specs that are not about the sign-up journey itself use this instead of clicking through forms, so
 * every spec stays self-contained (no dependency on another spec's leftovers) and quick.
 */
export const API = `http://localhost:${E2E.apiPort}/api/v1`;

export interface Actor {
  email: string;
  password: string;
  accessToken: string;
  id: string;
  role: 'AUTHOR' | 'EVALUATOR' | 'ADMIN';
}

export const bearer = (actor: Actor): Record<string, string> => ({
  Authorization: `Bearer ${actor.accessToken}`,
});

export async function newApi(): Promise<APIRequestContext> {
  return request.newContext({ extraHTTPHeaders: { 'X-Requested-With': 'XMLHttpRequest' } });
}

interface Envelope<T> {
  success: boolean;
  data: T;
}

export async function unwrap<T>(res: APIResponse, what: string): Promise<T> {
  const body = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok() || !body?.success) {
    throw new Error(`${what} failed: HTTP ${res.status()} ${JSON.stringify(body)}`);
  }
  return body.data;
}

export async function apiLogin(
  api: APIRequestContext,
  email: string,
  password: string,
  portal: Actor['role'] = 'AUTHOR',
): Promise<Actor> {
  type Session = { accessToken: string; user: { id: string; role: Actor['role'] } };
  let data: Session;
  if (portal === 'ADMIN') {
    // Administrators sign in in two steps: the password earns a challenge, then an authenticator code opens the session.
    const step = await unwrap<{ status: string; challengeToken: string }>(
      await api.post(`${API}/auth/admin/login`, { data: { email, password } }),
      `login ${email}`,
    );
    if (step.status !== 'TWO_FACTOR_REQUIRED')
      throw new Error(`${email} has not enrolled two-factor yet`);
    data = await unwrap<Session>(
      await api.post(`${API}/auth/admin/login/verify`, {
        data: { challengeToken: step.challengeToken, code: await adminCodes() },
      }),
      `verify ${email}`,
    );
  } else {
    data = await unwrap<Session>(
      await api.post(`${API}/auth/login`, { data: { email, password, portal } }),
      `login ${email}`,
    );
  }
  return { email, password, accessToken: data.accessToken, id: data.user.id, role: data.user.role };
}

export const loginAdmin = (api: APIRequestContext): Promise<Actor> =>
  apiLogin(api, E2E.adminEmail, E2E.adminPassword, 'ADMIN');

/**
 * Recent-2FA step-up for an admin `Actor`'s own API session, through the real endpoint. Needed before any
 * direct (non-browser) call to a sensitive route — the browser's own step-up modal only covers requests the
 * page itself makes, never this `APIRequestContext`'s separate session.
 */
export async function stepUpAdmin(api: APIRequestContext, actor: Actor): Promise<void> {
  const res = await api.post(`${API}/auth/admin/step-up`, {
    headers: bearer(actor),
    data: { code: await adminCodes() },
  });
  if (!res.ok()) throw new Error(`stepUpAdmin failed: ${res.status()} ${await res.text()}`);
}

export interface Person {
  email: string;
  first: string;
  last: string;
  affiliation?: string;
  country?: string;
}

function tokenFrom(text: string, route: string): string {
  const token = new RegExp(`${route}\\?token=([a-f0-9]{64})`).exec(text)?.[1];
  if (!token) throw new Error(`No ${route} token in e-mail:\n${text}`);
  return token;
}

/** Registers an author through the public endpoint without verifying the e-mail address. */
export async function registerAuthor(api: APIRequestContext, person: Person): Promise<Actor> {
  await unwrap(
    await api.post(`${API}/auth/register`, {
      data: {
        email: person.email,
        password: PASSWORD,
        firstName: person.first,
        lastName: person.last,
        affiliation: person.affiliation ?? 'Test University',
        country: person.country ?? 'Germany',
      },
    }),
    `register ${person.email}`,
  );
  return apiLogin(api, person.email, PASSWORD);
}

/** Registers an author and completes e-mail verification using the real e-mail link. */
export async function registerVerifiedAuthor(
  api: APIRequestContext,
  person: Person,
): Promise<Actor> {
  await registerAuthor(api, person);
  const mail = await waitForEmail(person.email, 'verif');
  await unwrap(
    await api.post(`${API}/auth/verify-email`, {
      data: { token: tokenFrom(mail.text, 'verify-email') },
    }),
    `verify ${person.email}`,
  );
  return apiLogin(api, person.email, PASSWORD);
}

/** Admin invites an evaluator, who then accepts using the secure e-mail token (invite-only, Rule 2). */
export async function provisionEvaluator(
  api: APIRequestContext,
  admin: Actor,
  person: Person & { discipline?: string },
): Promise<Actor> {
  await stepUpAdmin(api, admin);
  await unwrap(
    await api.post(`${API}/admin/evaluators/invite`, {
      headers: bearer(admin),
      data: { email: person.email, discipline: person.discipline ?? 'Computer Science' },
    }),
    `invite ${person.email}`,
  );
  const mail = await waitForEmail(person.email, 'invitation');
  await unwrap(
    await api.post(`${API}/auth/evaluators/accept`, {
      multipart: {
        token: tokenFrom(mail.text, 'accept-invitation'),
        password: PASSWORD,
        firstName: person.first,
        lastName: person.last,
        affiliation: person.affiliation ?? 'Reviewer Institute',
        country: person.country ?? 'Canada',
        photo: PHOTO,
      },
    }),
    `accept invitation ${person.email}`,
  );
  return apiLogin(api, person.email, PASSWORD, 'EVALUATOR');
}

export async function createDraft(
  api: APIRequestContext,
  author: Actor,
  title: string,
): Promise<{ id: string; title: string }> {
  const paper = await unwrap<{ id: string; title: string }>(
    await api.post(`${API}/papers`, {
      headers: bearer(author),
      data: {
        title,
        abstract:
          'A deliberately private abstract used to verify that other people can never read this draft.',
        subjectCategory: 'Computer Science',
        keywords: ['privacy'],
      },
    }),
    `create draft "${title}"`,
  );
  return { id: paper.id, title: paper.title };
}

/** Submits a public evaluator application through the real endpoint (multipart, CV from the PDF fixture, a tiny PNG photo). */
export async function submitApplication(
  api: APIRequestContext,
  person: Person & { discipline?: string; keywords?: string },
): Promise<void> {
  const res = await api.post(`${API}/public/evaluator-applications`, {
    multipart: {
      firstName: person.first,
      lastName: person.last,
      email: person.email,
      affiliation: person.affiliation ?? 'Applicant University',
      discipline: person.discipline ?? 'Computer Science',
      keywords: person.keywords ?? 'consensus, distributed systems',
      conflictDeclaration: 'true',
      cv: {
        name: 'cv.pdf',
        mimeType: 'application/pdf',
        buffer: fs.readFileSync(fixture('manuscript.pdf')),
      },
      photo: PHOTO,
    },
  });
  if (res.status() !== 202)
    throw new Error(`application failed: HTTP ${res.status()} ${await res.text()}`);
}
