import { useEffect, useRef, useState } from 'react';

/**
 * A text field whose value lives in the address bar. Typing is committed after a pause; when the address changes by
 * itself (Back, Forward, "Clear filters", a shared link) the field follows it.
 */
export function useDebouncedFilter(
  committed: string,
  commit: (value: string, previous: string) => void,
  accept: (value: string) => boolean = () => true,
  delayMs = 350,
): [string, (value: string) => void] {
  const [draft, setDraft] = useState(committed);
  const known = useRef(committed);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => {
    if (committed === known.current) return;
    known.current = committed;
    setDraft(committed);
  }, [committed]);

  useEffect(() => {
    const value = draft.trim();
    if (value === known.current || !accept(value)) return undefined;
    const handle = setTimeout(() => {
      const previous = known.current;
      known.current = value;
      commitRef.current(value, previous);
    }, delayMs);
    return () => clearTimeout(handle);
    // `accept` is a constant rule per field
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, delayMs]);

  return [draft, setDraft];
}
