import {
  PaperStatus,
  SUBMISSION_STAGE_STATUSES,
  type ReviewPath,
  type SubmissionStage,
} from '@journal/shared-types';
import type { AdminPapersParams } from '../../../services/admin.api.js';
import type { SubmissionPageConfig } from './pages.js';

/** Everything the address bar holds. The URL is the only source of truth, so links are shareable and Back works. */
export interface SubmissionFilters {
  search: string;
  subjectCategory: string;
  /** Multi-journal support (AGENTS.md §3.6, chunk 3): which journal, or every journal when empty. */
  journalId: string;
  stage: SubmissionStage | '';
  status: PaperStatus | '';
  reviewPath: ReviewPath | '';
  declined: boolean;
  /** Calendar days, YYYY-MM-DD, in the editor's own time zone. */
  from: string;
  to: string;
  sortBy: SortKey;
  sortOrder: 'asc' | 'desc';
  page: number;
}

export const REVIEW_PATH_LABEL: Record<ReviewPath, string> = {
  PEER_REVIEWED: 'Peer reviewed',
  EDITORIAL_DIRECT: 'Direct (editorial)',
};
export const REVIEW_PATHS = Object.keys(REVIEW_PATH_LABEL) as ReviewPath[];

export const SORT_KEYS = ['paperNumber', 'title', 'status', 'submittedAt', 'updatedAt'] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export interface SortState {
  sortBy: SortKey;
  sortOrder: 'asc' | 'desc';
}
export const DEFAULT_SORT: SortState = { sortBy: 'submittedAt', sortOrder: 'desc' };

export const SORT_CHOICES: Array<SortState & { label: string }> = [
  { sortBy: 'submittedAt', sortOrder: 'desc', label: 'Newest submitted' },
  { sortBy: 'submittedAt', sortOrder: 'asc', label: 'Oldest submitted' },
  { sortBy: 'updatedAt', sortOrder: 'desc', label: 'Recently updated' },
  { sortBy: 'updatedAt', sortOrder: 'asc', label: 'Least recently updated' },
  { sortBy: 'title', sortOrder: 'asc', label: 'Title A to Z' },
  { sortBy: 'title', sortOrder: 'desc', label: 'Title Z to A' },
  { sortBy: 'status', sortOrder: 'asc', label: 'Status, earliest stage first' },
  { sortBy: 'status', sortOrder: 'desc', label: 'Status, latest stage first' },
  { sortBy: 'paperNumber', sortOrder: 'desc', label: 'Paper ID, highest first' },
  { sortBy: 'paperNumber', sortOrder: 'asc', label: 'Paper ID, lowest first' },
];

export const STAGE_LABEL: Record<SubmissionStage, string> = {
  new: 'New',
  reviewing: 'Reviewing',
  'review-submitted': 'Review submitted',
  decided: 'Decided (accepted)',
  revision: 'Revision requested',
  production: 'Production',
  published: 'Published',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn or withdrawal requested',
};
export const STAGES = Object.keys(STAGE_LABEL) as SubmissionStage[];

/** The statuses an editor can pick: those of the chosen stage group, or every one except drafts. */
export const statusChoices = (stage: SubmissionStage | ''): readonly PaperStatus[] =>
  stage
    ? SUBMISSION_STAGE_STATUSES[stage]
    : Object.values(PaperStatus).filter((s) => s !== PaperStatus.DRAFT);

export const isCalendarDay = (value: string): boolean =>
  /^(19|2\d)\d{2}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);

/**
 * Reads the address bar. Anything unknown, malformed or not offered by this page is ignored (never sent to the API,
 * which would refuse it).
 */
export function readFilters(
  params: URLSearchParams,
  page: SubmissionPageConfig,
): SubmissionFilters {
  const text = (key: string, max: number) => (params.get(key) ?? '').trim().slice(0, max);
  const advanced = page.advancedFilters;
  const rawStage = params.get('stage') as SubmissionStage;
  const stage = advanced && STAGES.includes(rawStage) ? rawStage : '';
  const rawStatus = params.get('status') as PaperStatus;
  const status = advanced && statusChoices(stage).includes(rawStatus) ? rawStatus : '';
  const day = (key: string) => {
    const value = params.get(key) ?? '';
    return advanced && isCalendarDay(value) ? value : '';
  };
  const sortKey = params.get('sortBy') as SortKey;
  const sort: SortState = SORT_KEYS.includes(sortKey)
    ? { sortBy: sortKey, sortOrder: params.get('sortOrder') === 'asc' ? 'asc' : 'desc' }
    : DEFAULT_SORT;
  const pageNumber = Number(params.get('page') ?? '1');
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const rawJournalId = params.get('journalId') ?? '';
  return {
    search: text('search', 200),
    subjectCategory: text('subjectCategory', 100),
    journalId: advanced && UUID.test(rawJournalId) ? rawJournalId : '',
    stage,
    status,
    reviewPath:
      advanced && REVIEW_PATHS.includes(params.get('reviewPath') as ReviewPath)
        ? (params.get('reviewPath') as ReviewPath)
        : '',
    declined: advanced && params.get('declined') === 'true',
    from: day('from'),
    to: day('to'),
    ...sort,
    page: Number.isInteger(pageNumber) && pageNumber > 0 ? pageNumber : 1,
  };
}

/** The address for a set of filters. Defaults are left out, so an unfiltered page has a clean URL. */
export function writeFilters(filters: SubmissionFilters): URLSearchParams {
  const params = new URLSearchParams();
  const set = (key: string, value: string) => {
    if (value) params.set(key, value);
  };
  set('search', filters.search);
  set('subjectCategory', filters.subjectCategory);
  set('journalId', filters.journalId);
  set('stage', filters.stage);
  set('status', filters.status);
  set('reviewPath', filters.reviewPath);
  set('declined', filters.declined ? 'true' : '');
  set('from', filters.from);
  set('to', filters.to);
  if (filters.sortBy !== DEFAULT_SORT.sortBy || filters.sortOrder !== DEFAULT_SORT.sortOrder) {
    params.set('sortBy', filters.sortBy);
    params.set('sortOrder', filters.sortOrder);
  }
  if (filters.page > 1) params.set('page', String(filters.page));
  return params;
}

/**
 * A change of filters. Any change but the page number goes back to page 1, and a status outside the newly chosen stage
 * group is dropped.
 */
export function applyChange(
  current: SubmissionFilters,
  change: Partial<SubmissionFilters>,
): SubmissionFilters {
  const next = { ...current, ...change, page: change.page ?? 1 };
  if (next.status && !statusChoices(next.stage).includes(next.status)) next.status = '';
  return next;
}

export const isFiltering = (f: SubmissionFilters): boolean =>
  Boolean(
    f.search ||
    f.subjectCategory ||
    f.journalId ||
    f.stage ||
    f.status ||
    f.reviewPath ||
    f.declined ||
    f.from ||
    f.to,
  );

export const CLEARED: Partial<SubmissionFilters> = {
  search: '',
  subjectCategory: '',
  journalId: '',
  stage: '',
  status: '',
  reviewPath: '',
  declined: false,
  from: '',
  to: '',
};

/** What is asked of GET /admin/papers. A date range runs from the start of the first day to the end of the last one. */
export function toApiParams(
  filters: SubmissionFilters,
  page: SubmissionPageConfig,
  pageSize: number,
): AdminPapersParams {
  const instant = (day: string, time: string) =>
    day ? new Date(`${day}T${time}`).toISOString() : undefined;
  return {
    stage: page.stage ?? (filters.stage || undefined),
    status: filters.status || undefined,
    reviewPath: filters.reviewPath || undefined,
    evaluatorDeclined: filters.declined ? 'true' : undefined,
    search: filters.search || undefined,
    subjectCategory: filters.subjectCategory || undefined,
    journalId: filters.journalId || undefined,
    submittedFrom: instant(filters.from, '00:00:00.000'),
    submittedTo: instant(filters.to, '23:59:59.999'),
    sortBy: filters.sortBy,
    sortOrder: filters.sortOrder,
    page: filters.page,
    pageSize,
  };
}

/** Query parameters only "All papers" understands: an old link carrying one is sent there. */
const ALL_ONLY = ['status', 'stage', 'reviewPath', 'declined', 'from', 'to', 'journalId'];
export function redirectForOldLink(
  params: URLSearchParams,
  page: SubmissionPageConfig,
): string | null {
  if (page.advancedFilters || !ALL_ONLY.some((key) => params.get(key))) return null;
  return `/admin/papers/all?${params.toString()}`;
}
