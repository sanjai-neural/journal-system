import { useSyncExternalStore } from 'react';

/**
 * True while the CSS media query matches. Used to render ONE of two layouts (never both, so there are no hidden
 * duplicate controls). Where `matchMedia` does not exist (tests), `fallback` is used.
 */
export function useMediaQuery(query: string, fallback = true): boolean {
  const supported = typeof window !== 'undefined' && typeof window.matchMedia === 'function';
  return useSyncExternalStore(
    (onChange) => {
      if (!supported) return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => (supported ? window.matchMedia(query).matches : fallback),
    () => fallback,
  );
}
