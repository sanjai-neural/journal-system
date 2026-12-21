import { useEffect, useRef } from 'react';

/**
 * Multi-step wizards (journal/conference submission) swap their step's DOM subtree in place on
 * `currentStep` change, which leaves focus on whatever was last clicked (often lost to <body> once
 * that element unmounts) — a screen-reader user gets no announcement that the step changed. Attach
 * the returned ref to the element wrapping every step's content; on each `currentStep` change, focus
 * moves to that step's own heading, so it's announced and keyboard users land at the top of the new step.
 */
export function useFocusStepHeading(currentStep: number) {
  const regionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const heading = regionRef.current?.querySelector<HTMLElement>('h2');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep]);

  return regionRef;
}
