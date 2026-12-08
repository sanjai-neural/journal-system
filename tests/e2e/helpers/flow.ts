import fs from 'node:fs';
import type { APIRequestContext } from '@playwright/test';
import { API, bearer, unwrap, type Actor } from './api';
import { fixture } from './ui';

/**
 * Real peer-review workflow steps over the E2E stack's HTTP API (no UI, no fake data). Specs that are about a
 * later stage (history, certificates, letters, comparisons) use these to reach that stage quickly and honestly.
 */
export const SCORE_CRITERIA = [
  'RESEARCH_ORIGINALITY',
  'TECHNICAL_QUALITY',
  'METHODOLOGY',
  'RESULTS_ANALYSIS',
  'WRITING_PRESENTATION',
  'REFERENCES_CITATIONS',
] as const;

export interface SubmittedPaper {
  id: string;
  paperCode: string;
  title: string;
}

/** Adds the author roster entry and uploads the original and anonymised files, leaving the draft ready to submit. */
export async function completeDraft(
  api: APIRequestContext,
  author: Actor,
  person: { first: string; last: string; email: string },
  paperId: string,
): Promise<void> {
  await unwrap(
    await api.post(`${API}/papers/${paperId}/authors`, {
      headers: bearer(author),
      data: {
        firstName: person.first,
        lastName: person.last,
        email: person.email,
        affiliation: 'Test University',
        country: 'Germany',
        isCorresponding: true,
        authorOrder: 1,
      },
    }),
    'add author',
  );
  await unwrap(
    await api.post(`${API}/papers/${paperId}/files`, {
      headers: bearer(author),
      multipart: {
        manuscript: {
          name: 'manuscript.pdf',
          mimeType: 'application/pdf',
          buffer: fs.readFileSync(fixture('manuscript.pdf')),
        },
        blindedManuscript: {
          name: 'blinded.pdf',
          mimeType: 'application/pdf',
          buffer: fs.readFileSync(fixture('manuscript-blinded.pdf')),
        },
        blindedConfirmed: 'true',
      },
    }),
    'upload manuscript',
  );
}

/** Draft → author roster → original + blinded PDF → submit, as the author. */
export async function submitManuscript(
  api: APIRequestContext,
  author: Actor,
  person: { first: string; last: string; email: string },
  title: string,
  keywords: string[] = ['consensus', 'distributed systems'],
): Promise<SubmittedPaper> {
  const draft = await unwrap<{ id: string; paperCode: string }>(
    await api.post(`${API}/papers`, {
      headers: bearer(author),
      data: {
        title,
        abstract:
          'We study the safety and liveness of leader-based consensus protocols under partial synchrony and give a new proof technique.',
        subjectCategory: 'Computer Science',
        keywords,
      },
    }),
    `create draft "${title}"`,
  );
  await completeDraft(api, author, person, draft.id);
  await unwrap(
    await api.post(`${API}/papers/${draft.id}/submit`, { headers: bearer(author) }),
    'submit paper',
  );
  return { id: draft.id, paperCode: draft.paperCode, title };
}

/** Desk screening: the editor sends the manuscript on to reviewer assignment. */
export async function deskScreen(
  api: APIRequestContext,
  admin: Actor,
  paperId: string,
): Promise<void> {
  await unwrap(
    await api.post(`${API}/admin/papers/${paperId}/desk-screening`, {
      headers: bearer(admin),
      data: { action: 'PROCEED_TO_REVIEW', decisionNotes: 'In scope and compliant.' },
    }),
    'desk screening',
  );
}

/** Desk screening → two evaluators assigned (slots 1 and 2) → both accept. Returns their assignment ids. */
export async function screenAssignAndAccept(
  api: APIRequestContext,
  admin: Actor,
  paperId: string,
  evaluators: [Actor, Actor],
): Promise<[string, string]> {
  await deskScreen(api, admin, paperId);
  const assigned = await unwrap<{ assignments: Array<{ assignmentId: string }> }>(
    await api.post(`${API}/admin/papers/${paperId}/assignments`, {
      headers: bearer(admin),
      data: { evaluatorIds: evaluators.map((e) => e.id) },
    }),
    'assign evaluators',
  );
  const ids = assigned.assignments.map((a) => a.assignmentId) as [string, string];
  for (const [index, evaluator] of evaluators.entries()) {
    await unwrap(
      await api.post(`${API}/evaluator/assignments/${ids[index]}/respond`, {
        headers: bearer(evaluator),
        data: { action: 'ACCEPT' },
      }),
      `accept as evaluator ${index + 1}`,
    );
  }
  return ids;
}

/** Submits and locks a complete review as the evaluator. */
export async function submitReviewViaApi(
  api: APIRequestContext,
  evaluator: Actor,
  assignmentId: string,
  review: {
    recommendation: 'ACCEPT' | 'MINOR_REVISION' | 'MAJOR_REVISION' | 'REJECT';
    commentsForAuthor: string;
    confidentialComments: string;
    score?: number;
  },
): Promise<void> {
  await unwrap(
    await api.post(`${API}/evaluator/assignments/${assignmentId}/review`, {
      headers: bearer(evaluator),
      data: {
        recommendation: review.recommendation,
        scores: SCORE_CRITERIA.map((criterion) => ({
          criterion,
          score: review.score ?? 4,
          remarks: 'Reasonable.',
        })),
        commentsForAuthor: review.commentsForAuthor,
        confidentialComments: review.confidentialComments,
        readyToPublish: true,
      },
    }),
    'submit review',
  );
}

/** The editor renders a decision on a paper whose reviews are complete. */
export async function decideViaApi(
  api: APIRequestContext,
  admin: Actor,
  paperId: string,
  decisionType: 'ACCEPT' | 'MINOR_REVISION' | 'MAJOR_REVISION' | 'REJECT',
  letter = 'Dear author, thank you for your submission. Please address the reviewers’ points in a revised version.',
): Promise<void> {
  await unwrap(
    await api.post(`${API}/admin/papers/${paperId}/decisions`, {
      headers: bearer(admin),
      data: { decisionType, decisionLetter: letter },
    }),
    `decision ${decisionType}`,
  );
}

/** The author submits a revision (new immutable version) with a response letter, from the real fixtures. */
export async function submitRevisionViaApi(
  api: APIRequestContext,
  author: Actor,
  paperId: string,
  changeSummary: string,
): Promise<void> {
  const pdf = (name: string) => ({
    name,
    mimeType: 'application/pdf',
    buffer: fs.readFileSync(fixture(name)),
  });
  await unwrap(
    await api.post(`${API}/papers/${paperId}/revisions`, {
      headers: bearer(author),
      multipart: {
        manuscript: pdf('revised.pdf'),
        blindedManuscript: pdf('revised-blinded.pdf'),
        rebuttalLetter: pdf('response-letter.pdf'),
        changeSummary,
        blindedConfirmed: 'true',
      },
    }),
    'submit revision',
  );
}
