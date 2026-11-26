import { describe, expect, it } from 'vitest';
import { PaperStatus, SUBMISSION_STAGE_STATUSES } from '@journal/shared-types';
import {
  SUBMISSION_PAGES,
  SUBMISSION_PAGE_LIST,
} from '../src/components/admin/submissions/pages.js';
import {
  applyChange,
  DEFAULT_SORT,
  isFiltering,
  readFilters,
  redirectForOldLink,
  SORT_CHOICES,
  SORT_KEYS,
  STAGES,
  statusChoices,
  toApiParams,
  writeFilters,
} from '../src/components/admin/submissions/filters.js';
import { COLUMN_DEFINITIONS } from '../src/components/admin/SubmissionsList.js';
import { PORTAL_NAV } from '../src/components/layout/PortalLayout.js';

const read = (query: string, page = SUBMISSION_PAGES.all) =>
  readFilters(new URLSearchParams(query), page);

describe('the four Submissions pages share one configuration', () => {
  it('are New, Reviewing, Review submitted and All, with New at the old address', () => {
    expect(SUBMISSION_PAGE_LIST.map((p) => [p.path, p.title, p.stage ?? null])).toEqual([
      ['/admin/papers', 'New submissions', 'new'],
      ['/admin/papers/reviewing', 'Reviewing', 'reviewing'],
      ['/admin/papers/review-submitted', 'Review submitted', 'review-submitted'],
      ['/admin/papers/all', 'All papers', null],
    ]);
    expect(SUBMISSION_PAGE_LIST.map((p) => p.countKey)).toEqual([
      'new',
      'reviewing',
      'reviewSubmitted',
      'all',
    ]);
  });

  it('has the menu group built from the same entries', () => {
    const group = PORTAL_NAV.ADMIN.find((item) => item.label === 'Submissions')!;
    expect(group.children!.map((c) => [c.to, c.label, c.end])).toEqual(
      SUBMISSION_PAGE_LIST.map((p) => [p.path, p.title, true]),
    );
  });

  it('gives every page known columns, an ID and a title, and its own empty message', () => {
    for (const page of SUBMISSION_PAGE_LIST) {
      expect(page.columns.slice(0, 2)).toEqual(['id', 'title']);
      for (const column of page.columns) expect(COLUMN_DEFINITIONS[column]).toBeDefined();
    }
    expect(new Set(SUBMISSION_PAGE_LIST.map((p) => p.empty.title)).size).toBe(4);
    expect(SUBMISSION_PAGES.new.empty.title).toBe('No papers are waiting for assignment');
  });

  it('shows on each page what that stage needs', () => {
    expect(SUBMISSION_PAGES.new.columns).toContain('evaluators');
    expect(SUBMISSION_PAGES.reviewing.columns).toEqual([
      'id',
      'title',
      'evaluators',
      'progress',
      'due',
    ]);
    expect(SUBMISSION_PAGES['review-submitted'].columns).toEqual([
      'id',
      'title',
      'recommendations',
      'score',
      'agreement',
      'decide',
    ]);
    // recommendations and scores are on that one page only
    for (const page of SUBMISSION_PAGE_LIST.filter((p) => p.id !== 'review-submitted')) {
      expect(page.columns).not.toContain('recommendations');
      expect(page.columns).not.toContain('score');
    }
    expect(SUBMISSION_PAGE_LIST.filter((p) => p.advancedFilters).map((p) => p.id)).toEqual(['all']);
  });

  it('leaves the title room beside the menu on every page (about 980 px)', () => {
    for (const page of SUBMISSION_PAGE_LIST) {
      const fixed = page.columns
        .map((c) => Number(/\d+/.exec(COLUMN_DEFINITIONS[c].width)?.[0] ?? 0))
        .reduce((a, b) => a + b, 0);
      expect(980 - fixed, page.id).toBeGreaterThanOrEqual(200);
    }
  });

  it('offers a sort choice for every sortable key, in both directions', () => {
    for (const key of SORT_KEYS) {
      expect(
        SORT_CHOICES.filter((c) => c.sortBy === key)
          .map((c) => c.sortOrder)
          .sort(),
      ).toEqual(['asc', 'desc']);
    }
    expect(SORT_CHOICES[0]).toMatchObject(DEFAULT_SORT);
  });
});

describe('filters and the address bar', () => {
  it('gives a clean address for no filters, and newest first', () => {
    const filters = read('');
    expect(filters).toMatchObject({ ...DEFAULT_SORT, page: 1, search: '', declined: false });
    expect(writeFilters(filters).toString()).toBe('');
    expect(isFiltering(filters)).toBe(false);
  });

  it('round-trips every filter, so a copied link shows the same list', () => {
    const query =
      'search=graph&subjectCategory=Physics&stage=new&status=SUBMITTED&declined=true' +
      '&from=2026-01-02&to=2026-03-04&sortBy=title&sortOrder=asc&page=3';
    const filters = read(query);
    expect(filters).toMatchObject({
      search: 'graph',
      subjectCategory: 'Physics',
      stage: 'new',
      status: 'SUBMITTED',
      declined: true,
      from: '2026-01-02',
      to: '2026-03-04',
      sortBy: 'title',
      sortOrder: 'asc',
      page: 3,
    });
    expect(writeFilters(filters).toString()).toBe(query);
    expect(isFiltering(filters)).toBe(true);
  });

  it('ignores junk instead of sending it to the API', () => {
    const filters = read(
      'stage=drafts&status=DRAFT&declined=maybe&from=2026-02-30&to=soon&sortBy=email&page=-2',
    );
    expect(writeFilters(filters).toString()).toBe('');
    expect(read('page=abc').page).toBe(1);
    // a status outside the chosen stage group is dropped
    expect(read('stage=reviewing&status=PUBLISHED').status).toBe('');
    expect(read(`search=${'x'.repeat(500)}`).search).toHaveLength(200);
  });

  it('offers only search and subject on the workflow pages', () => {
    const filters = read(
      'search=a&stage=published&declined=true&from=2026-01-01',
      SUBMISSION_PAGES.reviewing,
    );
    expect(filters).toMatchObject({ search: 'a', stage: '', declined: false, from: '' });
  });

  it('goes back to page 1 on any change but the page, and drops a status the new stage does not hold', () => {
    const start = read('stage=new&status=SUBMITTED&page=4');
    expect(applyChange(start, { page: 5 })).toMatchObject({ page: 5, status: 'SUBMITTED' });
    expect(applyChange(start, { search: 'x' }).page).toBe(1);
    expect(applyChange(start, { stage: 'published' })).toMatchObject({
      stage: 'published',
      status: '',
      page: 1,
    });
  });

  it('offers each stage its statuses, and otherwise every status but draft', () => {
    for (const stage of STAGES) {
      expect(statusChoices(stage)).toEqual(SUBMISSION_STAGE_STATUSES[stage]);
    }
    expect(statusChoices('')).toHaveLength(Object.keys(PaperStatus).length - 1);
    expect(statusChoices('')).not.toContain('DRAFT');
    expect([...STAGES].sort()).toEqual(Object.keys(SUBMISSION_STAGE_STATUSES).sort());
  });

  it('asks the API for the page’s own stage, and for whole local days in a date range', () => {
    expect(
      toApiParams(read('', SUBMISSION_PAGES.reviewing), SUBMISSION_PAGES.reviewing, 15),
    ).toEqual(expect.objectContaining({ stage: 'reviewing', page: 1, pageSize: 15 }));
    // a workflow page's stage cannot be changed from the address bar
    expect(
      toApiParams(read('stage=published', SUBMISSION_PAGES.new), SUBMISSION_PAGES.new, 15).stage,
    ).toBe('new');
    const api = toApiParams(
      read('declined=true&from=2026-03-10&to=2026-03-10'),
      SUBMISSION_PAGES.all,
      15,
    );
    expect(api.stage).toBeUndefined();
    expect(api.evaluatorDeclined).toBe('true');
    expect(api.submittedFrom).toBe(new Date(2026, 2, 10, 0, 0, 0, 0).toISOString());
    expect(api.submittedTo).toBe(new Date(2026, 2, 10, 23, 59, 59, 999).toISOString());
  });

  it('sends old filtered links to All papers with their filters, and leaves new ones alone', () => {
    const to = (query: string, page = SUBMISSION_PAGES.new) =>
      redirectForOldLink(new URLSearchParams(query), page);
    expect(to('status=WITHDRAWAL_REQUESTED')).toBe('/admin/papers/all?status=WITHDRAWAL_REQUESTED');
    expect(to('search=abc&status=UNDER_REVIEW&page=2')).toBe(
      '/admin/papers/all?search=abc&status=UNDER_REVIEW&page=2',
    );
    expect(to('')).toBeNull();
    expect(to('search=abc&sortBy=title')).toBeNull();
    expect(to('status=ACCEPTED', SUBMISSION_PAGES.all)).toBeNull();
  });
});
