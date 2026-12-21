import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { PaperStatus, ReviewPath, SubmissionStage } from '@journal/shared-types';
import { useDebouncedFilter } from '../../../hooks/useDebouncedFilter.js';
import { humanize } from '../../../utils/format.js';
import { useJournals } from '../../../hooks/useJournalsAdmin.js';
import { Button, SelectInput, TextInput } from '../../ui/index.js';
import {
  isCalendarDay,
  isFiltering,
  REVIEW_PATH_LABEL,
  REVIEW_PATHS,
  SORT_CHOICES,
  STAGE_LABEL,
  STAGES,
  statusChoices,
  type SubmissionFilters,
} from './filters.js';
import type { SubmissionPageConfig } from './pages.js';

interface Props {
  page: SubmissionPageConfig;
  filters: SubmissionFilters;
  /** `replace` keeps the previous history entry (used while a search is being refined). */
  onChange: (change: Partial<SubmissionFilters>, options?: { replace?: boolean }) => void;
  onClear: () => void;
}

const dayOrEmpty = (value: string) => value === '' || isCalendarDay(value);

/** Search and subject on every page; stage group, status, dates, sort and the declined filter on "All papers". */
export const FilterBar: React.FC<Props> = ({ page, filters, onChange, onClear }) => {
  // refining a search replaces the history entry; starting or clearing one adds an entry Back can undo
  const text = (key: 'search' | 'subjectCategory') => (value: string, previous: string) =>
    onChange({ [key]: value }, { replace: Boolean(previous) && Boolean(value) });
  const [search, setSearch] = useDebouncedFilter(filters.search, text('search'));
  const [subject, setSubject] = useDebouncedFilter(
    filters.subjectCategory,
    text('subjectCategory'),
  );
  const [from, setFrom] = useDebouncedFilter(
    filters.from,
    (value) => onChange({ from: value }),
    dayOrEmpty,
  );
  const [to, setTo] = useDebouncedFilter(
    filters.to,
    (value) => onChange({ to: value }),
    dayOrEmpty,
  );

  const typed = Boolean(search.trim() || subject.trim() || from || to);
  const filtering = isFiltering(filters) || typed;
  const clearButton = filtering ? (
    <Button variant="secondary" className="h-10 whitespace-nowrap" onClick={onClear}>
      Clear filters
    </Button>
  ) : null;

  // "More filters" starts collapsed unless one of its own fields already has a value (e.g. a dashboard
  // queue link landed here with a status preset) — it only ever opens itself, never closes on a change.
  const advancedActive = Boolean(
    filters.stage ||
    filters.status ||
    filters.reviewPath ||
    filters.declined ||
    filters.from ||
    filters.to ||
    filters.journalId,
  );
  const [expanded, setExpanded] = useState(advancedActive);
  useEffect(() => {
    if (advancedActive) setExpanded(true);
  }, [advancedActive]);

  const searchField = (
    <TextInput
      label="Search"
      type="search"
      className="h-10"
      placeholder="Title, manuscript ID, author name or e-mail"
      value={search}
      onChange={(e) => setSearch(e.target.value)}
      aria-label="Search submissions"
    />
  );
  const subjectField = (
    <TextInput
      label="Subject category"
      className="h-10"
      value={subject}
      onChange={(e) => setSubject(e.target.value)}
      placeholder="e.g. Computer Science"
    />
  );

  if (!page.advancedFilters) {
    return (
      <div
        role="search"
        aria-label="Filter submissions"
        className={`grid items-end gap-3 border-b border-slate-200 p-4 ${
          filtering ? 'md:grid-cols-[1fr_1fr_auto]' : 'md:grid-cols-2'
        }`}
      >
        {searchField}
        {subjectField}
        {clearButton}
      </div>
    );
  }

  return (
    <div role="search" aria-label="Filter submissions" className="border-b border-slate-200 p-4">
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_auto]">
        {searchField}
        <Button
          variant="secondary"
          className="h-10 whitespace-nowrap"
          aria-expanded={expanded}
          aria-controls="submission-more-filters"
          icon={
            expanded ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )
          }
          onClick={() => setExpanded((e) => !e)}
        >
          {expanded ? 'Fewer filters' : 'More filters'}
        </Button>
        {clearButton}
      </div>

      {expanded ? (
        <div id="submission-more-filters" className="mt-3 border-t border-slate-100 pt-3">
          <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {subjectField}
            <SelectInput
              label="Stage group"
              className="h-10"
              value={filters.stage}
              onChange={(e) => onChange({ stage: e.target.value as SubmissionStage | '' })}
            >
              <option value="">All stages</option>
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE_LABEL[s]}
                </option>
              ))}
            </SelectInput>
            <SelectInput
              label="Exact status"
              className="h-10"
              value={filters.status}
              onChange={(e) => onChange({ status: e.target.value as PaperStatus | '' })}
            >
              <option value="">Any status</option>
              {statusChoices(filters.stage).map((s) => (
                <option key={s} value={s}>
                  {humanize(s)}
                </option>
              ))}
            </SelectInput>
            <TextInput
              label="Submitted from"
              type="date"
              className="h-10"
              value={from}
              max={to || undefined}
              onChange={(e) => setFrom(e.target.value)}
            />
            <TextInput
              label="Submitted to"
              type="date"
              className="h-10"
              value={to}
              min={from || undefined}
              onChange={(e) => setTo(e.target.value)}
            />
            <SelectInput
              label="Sort by"
              className="h-10"
              value={`${filters.sortBy}:${filters.sortOrder}`}
              onChange={(e) => {
                const choice = SORT_CHOICES.find(
                  (c) => `${c.sortBy}:${c.sortOrder}` === e.target.value,
                );
                if (choice) onChange({ sortBy: choice.sortBy, sortOrder: choice.sortOrder });
              }}
            >
              {SORT_CHOICES.map((c) => (
                <option key={c.label} value={`${c.sortBy}:${c.sortOrder}`}>
                  {c.label}
                </option>
              ))}
            </SelectInput>
          </div>
          {/* its own line, so the two aligned rows of filters above stay as they are */}
          <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-3">
            <SelectInput
              label="Review path"
              containerClassName="w-56"
              className="h-10"
              value={filters.reviewPath}
              onChange={(e) => onChange({ reviewPath: e.target.value as ReviewPath | '' })}
            >
              <option value="">Any path</option>
              {REVIEW_PATHS.map((path) => (
                <option key={path} value={path}>
                  {REVIEW_PATH_LABEL[path]}
                </option>
              ))}
            </SelectInput>
            <label className="flex h-10 w-fit items-center gap-2 text-sm text-slate-800">
              <input
                type="checkbox"
                checked={filters.declined}
                onChange={(e) => onChange({ declined: e.target.checked })}
                className="h-4 w-4 rounded border-slate-400 text-indigo-700 focus:ring-2 focus:ring-indigo-600"
              />
              Evaluator declined / needs replacement
            </label>
            <JournalFilter
              value={filters.journalId}
              onChange={(journalId) => onChange({ journalId })}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
};

/** Multi-journal support (AGENTS.md §3.6, chunk 3): filters the queue to one journal, or every journal. */
const JournalFilter: React.FC<{ value: string; onChange: (journalId: string) => void }> = ({
  value,
  onChange,
}) => {
  const journals = useJournals();
  if (!journals.data || journals.data.length <= 1) return null;
  return (
    <SelectInput
      label="Journal"
      containerClassName="w-56"
      className="h-10"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Every journal</option>
      {journals.data.map((j) => (
        <option key={j.id} value={j.id}>
          {j.name}
        </option>
      ))}
    </SelectInput>
  );
};
