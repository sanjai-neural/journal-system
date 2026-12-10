import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';

export interface SearchOption {
  value: string;
  /** Primary text (the thing people search for), e.g. a name. */
  label: string;
  /** Secondary line, e.g. e-mail and discipline. */
  detail?: string;
  /** Extra words the search should match. */
  searchText?: string;
  disabled?: boolean;
  /** Why this option cannot be chosen. Shown in the list and read out with the option. */
  disabledReason?: string;
  /** A remark on an option that can still be chosen (for example "needs a reason"). */
  note?: string;
}

interface SearchListProps {
  /** Accessible name of the search field (and of the list). */
  label: string;
  placeholder: string;
  options: SearchOption[];
  onSelect: (value: string) => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyText?: string;
}

const matches = (option: SearchOption, query: string): boolean => {
  const term = query.trim().toLowerCase();
  if (!term) return true;
  return [option.label, option.detail ?? '', option.searchText ?? '']
    .join(' ')
    .toLowerCase()
    .includes(term);
};

/**
 * A search field with its list always visible below it (the WAI-ARIA combobox pattern, expanded), meant to sit inside a
 * popover: type to filter, Up/Down/Home/End to move, Enter to choose. Options that cannot be chosen stay visible with
 * the reason and are skipped by the keyboard. Escape belongs to the surrounding popover.
 */
export const SearchList: React.FC<SearchListProps> = ({
  label,
  placeholder,
  options,
  onSelect,
  loading = false,
  error = null,
  onRetry,
  emptyText = 'No matches.',
}) => {
  const uid = useId();
  const listId = `${uid}-list`;
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const visible = useMemo(() => options.filter((o) => matches(o, query)), [options, query]);
  const showList = visible.length > 0 && !loading && !error;

  const firstEnabled = useCallback(
    (from: number, step: 1 | -1): number => {
      for (let i = from; i >= 0 && i < visible.length; i += step) {
        if (!visible[i].disabled) return i;
      }
      return -1;
    },
    [visible],
  );

  // Keep the highlighted option valid as the list is filtered.
  useEffect(() => {
    setActive((current) => {
      if (current >= 0 && current < visible.length && !visible[current].disabled) return current;
      return firstEnabled(0, 1);
    });
  }, [visible, firstEnabled]);

  useEffect(() => {
    if (!showList || active < 0) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, showList, listId]);

  const choose = (option: SearchOption) => {
    if (!option.disabled) onSelect(option.value);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const move = (index: number) => {
      event.preventDefault();
      if (index >= 0) setActive(index);
    };
    switch (event.key) {
      case 'ArrowDown':
        move(firstEnabled(active + 1, 1));
        break;
      case 'ArrowUp':
        move(firstEnabled(active - 1, -1));
        break;
      case 'Home':
        move(firstEnabled(0, 1));
        break;
      case 'End':
        move(firstEnabled(visible.length - 1, -1));
        break;
      case 'Enter':
        event.preventDefault();
        if (showList && active >= 0 && visible[active]) choose(visible[active]);
        break;
      default:
        break;
    }
  };

  const status = loading
    ? 'Loading evaluators'
    : error
      ? error
      : `${visible.filter((o) => !o.disabled).length} of ${visible.length} options can be chosen`;

  return (
    <div>
      <div className="border-b border-slate-100 p-2">
        <input
          type="text"
          role="combobox"
          aria-label={label}
          aria-expanded={showList}
          aria-haspopup="listbox"
          aria-autocomplete="list"
          aria-controls={showList ? listId : undefined}
          aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          data-autofocus
          placeholder={placeholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          className="block w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-accent-600 focus:outline-none focus:ring-2 focus:ring-accent-600"
        />
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {status}
      </span>
      {loading ? <p className="px-3 py-3 text-sm text-slate-600">Loading evaluators…</p> : null}
      {error ? (
        <div className="px-3 py-3 text-sm text-danger-800">
          <p>{error}</p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="mt-1 font-semibold text-accent-700 underline"
            >
              Try again
            </button>
          ) : null}
        </div>
      ) : null}
      {!loading && !error && visible.length === 0 ? (
        <p className="px-3 py-3 text-sm text-slate-600">{emptyText}</p>
      ) : null}
      {showList ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={`${label} options`}
          className="max-h-64 overflow-y-auto py-1"
        >
          {visible.map((option, index) => (
            <li
              key={option.value}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active && !option.disabled}
              aria-disabled={option.disabled ? true : undefined}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => !option.disabled && setActive(index)}
              onClick={() => choose(option)}
              className={`px-3 py-1.5 text-sm ${
                option.disabled
                  ? 'cursor-not-allowed text-slate-600'
                  : 'cursor-pointer text-slate-900'
              } ${index === active && !option.disabled ? 'bg-accent-50' : ''}`}
            >
              <span className={`block truncate ${option.disabled ? '' : 'font-semibold'}`}>
                {option.label}
              </span>
              {option.detail ? (
                <span className="block break-words text-xs text-slate-600">{option.detail}</span>
              ) : null}
              {option.disabled && option.disabledReason ? (
                <span className="block text-xs font-medium text-danger-800">
                  {option.disabledReason}
                </span>
              ) : null}
              {!option.disabled && option.note ? (
                <span className="block text-xs font-medium text-warning-800">{option.note}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};
