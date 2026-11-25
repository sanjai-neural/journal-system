import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface ComboboxOption {
  value: string;
  /** Primary text (the thing people search for), e.g. a name. */
  label: string;
  /** Secondary line, e.g. e-mail and affiliation. */
  detail?: string;
  /** Extra words the search should match. */
  searchText?: string;
  disabled?: boolean;
  /** Why this option cannot be chosen. Shown in the list and read out with the option. */
  disabledReason?: string;
  /** A remark on an option that can still be chosen (for example "needs a reason"). */
  note?: string;
}

interface ComboboxProps {
  /** Visible label text, e.g. "Evaluator 1". */
  label: string;
  /** Accessible name; it must start with the visible label text. */
  ariaLabel?: string;
  placeholder: string;
  options: ComboboxOption[];
  value: string | null;
  /** Text to show for `value` while it is not (yet) among the options. */
  valueLabel?: string;
  onChange: (value: string) => void;
  /** Called every time the list opens (used to load the options lazily). */
  onOpen?: () => void;
  disabled?: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyText?: string;
  /** id of text that explains the field (read out after its name), e.g. why it is disabled. */
  describedBy?: string;
  className?: string;
}

interface Position {
  top: number;
  left: number;
  width: number;
}

const matches = (option: ComboboxOption, query: string): boolean => {
  const term = query.trim().toLowerCase();
  if (!term) return true;
  return [option.label, option.detail ?? '', option.searchText ?? '']
    .join(' ')
    .toLowerCase()
    .includes(term);
};

/**
 * A searchable single-select following the WAI-ARIA combobox pattern: type to filter, Up/Down/Home/End to move, Enter
 * to choose, Escape to close. Options that cannot be chosen stay visible with the reason and are skipped by the
 * keyboard. The list is rendered in a portal so a scrolling table cannot clip it.
 */
export const Combobox: React.FC<ComboboxProps> = ({
  label,
  ariaLabel,
  placeholder,
  options,
  value,
  valueLabel,
  onChange,
  onOpen,
  disabled = false,
  loading = false,
  error = null,
  onRetry,
  emptyText = 'No matches.',
  describedBy,
  className = '',
}) => {
  const uid = useId();
  const inputId = `${uid}-input`;
  const listId = `${uid}-list`;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [position, setPosition] = useState<Position | null>(null);

  const selected = options.find((o) => o.value === value);
  const shownValue = open ? query : (selected?.label ?? valueLabel ?? '');
  const visible = useMemo(() => options.filter((o) => matches(o, query)), [options, query]);
  const showList = open && visible.length > 0 && !loading && !error;

  const firstEnabled = useCallback(
    (from: number, step: 1 | -1): number => {
      for (let i = from; i >= 0 && i < visible.length; i += step) {
        if (!visible[i].disabled) return i;
      }
      return -1;
    },
    [visible],
  );

  const openList = () => {
    if (disabled) return;
    if (!open) {
      setQuery('');
      setOpen(true);
      onOpen?.();
    }
  };
  const closeList = () => {
    setOpen(false);
    setQuery('');
    setActive(-1);
  };
  const choose = (option: ComboboxOption) => {
    if (option.disabled) return;
    closeList();
    if (option.value !== value) onChange(option.value);
    inputRef.current?.focus();
  };

  // Keep the highlighted option valid as the list is filtered.
  useEffect(() => {
    if (!open) return;
    setActive((current) => {
      if (current >= 0 && current < visible.length && !visible[current].disabled) return current;
      return firstEnabled(0, 1);
    });
  }, [open, visible, firstEnabled]);

  // Place the list under the input, and follow it while the page or the table scrolls.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const rect = inputRef.current?.getBoundingClientRect();
      if (rect) setPosition({ top: rect.bottom + 4, left: rect.left, width: rect.width });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  // Click or tap outside closes the list.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (wrapperRef.current?.contains(target) || popupRef.current?.contains(target)) return;
      closeList();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Scroll the highlighted option into view.
  useEffect(() => {
    if (!showList || active < 0) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, showList, listId]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) openList();
        else setActive((c) => (firstEnabled(c + 1, 1) >= 0 ? firstEnabled(c + 1, 1) : c));
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (!open) openList();
        else setActive((c) => (firstEnabled(c - 1, -1) >= 0 ? firstEnabled(c - 1, -1) : c));
        break;
      case 'Home':
        if (open) {
          event.preventDefault();
          setActive(firstEnabled(0, 1));
        }
        break;
      case 'End':
        if (open) {
          event.preventDefault();
          setActive(firstEnabled(visible.length - 1, -1));
        }
        break;
      case 'Enter':
        if (open) {
          event.preventDefault();
          if (active >= 0 && visible[active]) choose(visible[active]);
        } else {
          event.preventDefault();
          openList();
        }
        break;
      case 'Escape':
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          closeList();
        }
        break;
      case 'Tab':
        if (open) closeList();
        break;
      default:
        break;
    }
  };

  const status = loading
    ? 'Loading evaluators'
    : error
      ? error
      : open
        ? `${visible.filter((o) => !o.disabled).length} of ${visible.length} options can be chosen`
        : '';

  return (
    <div ref={wrapperRef} className={`relative ${className}`}>
      <label htmlFor={inputId} className="mb-1 block text-xs font-semibold text-slate-700">
        {label}
      </label>
      <div className="relative">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-label={ariaLabel ?? label}
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-autocomplete="list"
          aria-describedby={describedBy}
          aria-controls={showList ? listId : undefined}
          aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          disabled={disabled}
          placeholder={placeholder}
          value={shownValue}
          onChange={(e) => {
            if (!open) {
              setOpen(true);
              onOpen?.();
            }
            setQuery(e.target.value);
          }}
          onClick={() => (open ? closeList() : openList())}
          onKeyDown={onKeyDown}
          className="block w-full rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-9 text-sm text-slate-900 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-600"
        />
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
        />
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {status}
      </span>

      {open && position
        ? createPortal(
            <div
              ref={popupRef}
              style={{
                position: 'fixed',
                top: position.top,
                left: position.left,
                width: Math.max(position.width, 288),
              }}
              className="z-50 max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
            >
              {loading ? (
                <p className="px-3 py-2 text-sm text-slate-600">Loading evaluators…</p>
              ) : null}
              {error ? (
                <div className="px-3 py-2 text-sm text-rose-800">
                  <p>{error}</p>
                  {onRetry ? (
                    <button
                      type="button"
                      onClick={onRetry}
                      className="mt-1 font-semibold text-indigo-700 underline"
                    >
                      Try again
                    </button>
                  ) : null}
                </div>
              ) : null}
              {!loading && !error && visible.length === 0 ? (
                <p className="px-3 py-2 text-sm text-slate-600">{emptyText}</p>
              ) : null}
              {showList ? (
                <ul id={listId} role="listbox" aria-label={`${ariaLabel ?? label} options`}>
                  {visible.map((option, index) => {
                    const isSelected = option.value === value;
                    return (
                      <li
                        key={option.value}
                        id={`${listId}-${index}`}
                        role="option"
                        aria-selected={isSelected}
                        aria-disabled={option.disabled ? true : undefined}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => !option.disabled && setActive(index)}
                        onClick={() => choose(option)}
                        className={`flex gap-2 px-3 py-2 text-sm ${
                          option.disabled
                            ? 'cursor-not-allowed text-slate-600'
                            : 'cursor-pointer text-slate-900'
                        } ${index === active && !option.disabled ? 'bg-indigo-50' : ''}`}
                      >
                        <span className="mt-0.5 w-4 flex-shrink-0">
                          {isSelected ? (
                            <Check aria-hidden="true" className="h-4 w-4 text-indigo-700" />
                          ) : null}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate ${option.disabled ? '' : 'font-semibold'}`}
                          >
                            {option.label}
                          </span>
                          {option.detail ? (
                            <span className="block truncate text-xs text-slate-600">
                              {option.detail}
                            </span>
                          ) : null}
                          {option.disabled && option.disabledReason ? (
                            <span className="block text-xs font-medium text-rose-800">
                              {option.disabledReason}
                            </span>
                          ) : null}
                          {!option.disabled && option.note ? (
                            <span className="block text-xs font-medium text-amber-800">
                              {option.note}
                            </span>
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
};
