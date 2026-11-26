import { IssueStatus, PaperStatus, VolumeStatus } from '@prisma/client';
import type { ReleaseBlockerDTO } from '@journal/shared-types';
import { DOI_REGEX } from '../publications/publications.validation.js';
import { describeOverlap, findOverlaps } from './page-ranges.js';

/** Exactly what the gate needs to know about an issue. */
export interface GateSnapshot {
  status: IssueStatus;
  volumeStatus: VolumeStatus;
  articles: Array<{
    publicationId: string;
    paperCode: string;
    paperStatus: PaperStatus;
    /** Why Rule 14 does not allow publishing it, or null. */
    evidenceProblem: string | null;
    /** The camera-ready PDF is recorded AND present in private storage. */
    hasCameraReady: boolean;
    startPage: number | null;
    endPage: number | null;
    articleNumber: string | null;
    doi: string | null;
  }>;
}

const RELEASABLE_PAPER: PaperStatus[] = [PaperStatus.IN_PRODUCTION, PaperStatus.PUBLISHED];

/**
 * THE release gate: every reason an issue cannot be released, all at once (empty = it can). Used by "schedule",
 * "release now" and the scheduler, and shown to editors as the release checklist.
 */
export function releaseBlockers(issue: GateSnapshot): ReleaseBlockerDTO[] {
  const blockers: ReleaseBlockerDTO[] = [];
  const block = (
    code: ReleaseBlockerDTO['code'],
    message: string,
    publicationId: string | null = null,
  ) => blockers.push({ code, message, publicationId });

  if (issue.status !== IssueStatus.OPEN && issue.status !== IssueStatus.SCHEDULED) {
    block(
      'ISSUE_NOT_OPEN',
      `Only an open or scheduled issue can be released (this one is ${issue.status.toLowerCase()}).`,
    );
  }
  if (issue.volumeStatus === VolumeStatus.CLOSED) {
    block('VOLUME_CLOSED', 'The volume is closed.');
  }
  if (issue.articles.length === 0) {
    block('NO_ARTICLES', 'The issue has no articles.');
  }

  const numbers = new Map<string, string>();
  for (const a of issue.articles) {
    const id = a.publicationId;
    if (!RELEASABLE_PAPER.includes(a.paperStatus)) {
      block(
        'PAPER_NOT_IN_PRODUCTION',
        `${a.paperCode} is not in production (status ${a.paperStatus}).`,
        id,
      );
    }
    if (a.evidenceProblem) {
      block(
        'MISSING_PUBLICATION_EVIDENCE',
        `${a.paperCode} cannot be published: ${a.evidenceProblem}.`,
        id,
      );
    }
    if (!a.hasCameraReady) {
      block('MISSING_CAMERA_READY', `${a.paperCode} has no camera-ready PDF.`, id);
    }
    if (a.startPage === null || a.endPage === null) {
      block('MISSING_PAGE_RANGE', `${a.paperCode} has no complete page range.`, id);
    } else if (a.startPage < 1 || a.endPage < a.startPage) {
      block('INVALID_PAGE_RANGE', `${a.paperCode} has an impossible page range.`, id);
    }
    if (a.articleNumber) {
      const key = a.articleNumber.trim().toLowerCase();
      const other = numbers.get(key);
      if (other) {
        block(
          'DUPLICATE_ARTICLE_NUMBER',
          `${a.paperCode} and ${other} both have article number ${a.articleNumber}.`,
          id,
        );
      }
      numbers.set(key, a.paperCode);
    }
    // a DOI stays optional, as everywhere else; one that is present must be a DOI
    if (a.doi && !DOI_REGEX.test(a.doi)) {
      block('INVALID_DOI', `${a.paperCode} has a DOI that is not valid.`, id);
    }
  }

  for (const overlap of findOverlaps(
    issue.articles.map((a) => ({
      publicationId: a.publicationId,
      label: a.paperCode,
      startPage: a.startPage,
      endPage: a.endPage,
    })),
  )) {
    block('OVERLAPPING_PAGES', describeOverlap(overlap), overlap.second.publicationId);
  }
  return blockers;
}
