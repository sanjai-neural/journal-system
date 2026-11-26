import type { StageCountsDTO, SubmissionStage } from '@journal/shared-types';

/** The four pages of the admin Submissions area. One component draws all of them from these entries. */
export type SubmissionPageId = 'new' | 'reviewing' | 'review-submitted' | 'all';

export type ColumnId =
  | 'id'
  | 'title'
  | 'submitter'
  | 'evaluators'
  | 'status'
  | 'submitted'
  | 'progress'
  | 'due'
  | 'recommendations'
  | 'score'
  | 'agreement'
  | 'decide';

export interface SubmissionPageConfig {
  id: SubmissionPageId;
  path: string;
  /** Menu label, also the page heading. */
  title: string;
  subtitle: string;
  /** Which total the menu badge shows. */
  countKey: keyof StageCountsDTO;
  /** The fixed stage of a workflow page; "All papers" has none and lets the editor pick one. */
  stage?: SubmissionStage;
  columns: ColumnId[];
  /** Search and subject are on every page; these are the extra filters of "All papers". */
  advancedFilters: boolean;
  /** Mark revised manuscripts waiting for re-review. */
  revisionTag: boolean;
  /** The last column also says when the paper last changed. */
  showUpdated: boolean;
  empty: { title: string; description: string };
}

const STANDARD: ColumnId[] = ['id', 'title', 'submitter', 'evaluators', 'status', 'submitted'];

export const SUBMISSION_PAGES: Record<SubmissionPageId, SubmissionPageConfig> = {
  new: {
    id: 'new',
    path: '/admin/papers',
    title: 'New submissions',
    subtitle:
      'Screen and assign. A paper moves to Reviewing by itself once both evaluators have accepted.',
    countKey: 'new',
    stage: 'new',
    columns: STANDARD,
    advancedFilters: false,
    revisionTag: true,
    showUpdated: false,
    empty: {
      title: 'No papers are waiting for assignment',
      description:
        'New submissions and submitted revisions stay here until both evaluators have accepted.',
    },
  },
  reviewing: {
    id: 'reviewing',
    path: '/admin/papers/reviewing',
    title: 'Reviewing',
    subtitle: 'Both evaluators accepted. Follow their progress and remind them when needed.',
    countKey: 'reviewing',
    stage: 'reviewing',
    columns: ['id', 'title', 'evaluators', 'progress', 'due'],
    advancedFilters: false,
    revisionTag: false,
    showUpdated: false,
    empty: {
      title: 'No papers are being reviewed',
      description:
        'A paper appears here as soon as both evaluators have accepted their invitations.',
    },
  },
  'review-submitted': {
    id: 'review-submitted',
    path: '/admin/papers/review-submitted',
    title: 'Review submitted',
    subtitle:
      'Both reviews are in. Recommendations publish nothing: only your decision moves a paper on.',
    countKey: 'reviewSubmitted',
    stage: 'review-submitted',
    columns: ['id', 'title', 'recommendations', 'score', 'agreement', 'decide'],
    advancedFilters: false,
    revisionTag: false,
    showUpdated: false,
    empty: {
      title: 'No papers are waiting for your decision',
      description: 'A paper appears here once both reviews have been submitted.',
    },
  },
  all: {
    id: 'all',
    path: '/admin/papers/all',
    title: 'All papers',
    subtitle: 'Every submission at every stage. Drafts are never shown to editors.',
    countKey: 'all',
    columns: STANDARD,
    advancedFilters: true,
    revisionTag: false,
    showUpdated: true,
    empty: {
      title: 'No submissions yet',
      description: 'New submissions appear here as soon as authors submit them.',
    },
  },
};

/** Menu order. */
export const SUBMISSION_PAGE_LIST: SubmissionPageConfig[] = [
  SUBMISSION_PAGES.new,
  SUBMISSION_PAGES.reviewing,
  SUBMISSION_PAGES['review-submitted'],
  SUBMISSION_PAGES.all,
];
