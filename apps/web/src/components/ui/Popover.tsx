import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type PopoverCloseReason = 'escape' | 'outside' | 'tab';

interface PopoverProps {
  /** The element the popover hangs from; focus returns to it when the popover is dismissed with the keyboard. */
  anchor: HTMLElement | null;
  open: boolean;
  onClose: (reason: PopoverCloseReason) => void;
  /** Accessible name of the popover. */
  label: string;
  role?: 'dialog' | 'menu';
  width?: number;
  children: React.ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
const GAP = 4;
const EDGE = 8;

/**
 * How the panel sits against its trigger: `start` = left edges line up (the default), `end` = right edges line up,
 * `shift` = neither fits, so it is only moved as far as needed to stay inside the window.
 */
export type PopoverAlign = 'start' | 'end' | 'shift';

/** Horizontal placement with window collision handling: left-aligned unless there is no room for that. */
export function alignHorizontally(
  trigger: { left: number; right: number },
  panelWidth: number,
  viewportWidth: number,
): { left: number; align: PopoverAlign } {
  const lowest = EDGE;
  const highest = viewportWidth - EDGE - panelWidth;
  if (trigger.left >= lowest && trigger.left <= highest) {
    return { left: trigger.left, align: 'start' };
  }
  const flipped = trigger.right - panelWidth;
  if (flipped >= lowest && flipped <= highest) return { left: flipped, align: 'end' };
  return { left: Math.max(lowest, Math.min(trigger.left, highest)), align: 'shift' };
}

interface Place {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  align: PopoverAlign;
  side: 'top' | 'bottom';
}

/**
 * A small non-modal popover rendered in a portal (so tables cannot clip it). It opens with its left edge on the left
 * edge of its anchor and stays inside the window: it lines up on the right, or shifts, only when there is no room, and
 * flips above its anchor when there is no room below. It takes focus when it opens, and closes on Escape, on a click outside, or when
 * Tab would leave it (focus then returns to the anchor). With role="menu", Up/Down/Home/End move between the items.
 */
export const Popover: React.FC<PopoverProps> = ({
  anchor,
  open,
  onClose,
  label,
  role = 'dialog',
  width = 320,
  children,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  const [place, setPlace] = useState<Place | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    if (!open || !anchor) {
      setPlace(null);
      focused.current = false;
      return undefined;
    }
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      // the width without a vertical scrollbar, so the panel never hides behind it
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth || 1024;
      const viewportHeight = window.innerHeight || 768;
      const panelWidth = Math.min(width, viewportWidth - EDGE * 2);
      const height = panelRef.current?.scrollHeight ?? 0;
      const below = viewportHeight - rect.bottom - GAP - EDGE;
      const above = rect.top - GAP - EDGE;
      const flip = height > below && above > below;
      const maxHeight = Math.max(160, flip ? above : below);
      const top = flip
        ? Math.max(EDGE, rect.top - GAP - Math.min(height, maxHeight))
        : rect.bottom + GAP;
      const { left, align } = alignHorizontally(rect, panelWidth, viewportWidth);
      const side = flip ? 'top' : 'bottom';
      setPlace((current) =>
        current &&
        current.top === top &&
        current.left === left &&
        current.width === panelWidth &&
        current.maxHeight === maxHeight &&
        current.align === align &&
        current.side === side
          ? current
          : { top, left, width: panelWidth, maxHeight, align, side },
      );
    };
    position();
    // measure again once the content is in the page, and follow scrolling and resizing
    const frame = window.requestAnimationFrame(position);
    const observer =
      typeof ResizeObserver !== 'undefined' && panelRef.current
        ? new ResizeObserver(position)
        : null;
    if (panelRef.current) observer?.observe(panelRef.current);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open, anchor, width]);

  // Take focus once per opening.
  useEffect(() => {
    if (!open || !place || focused.current) return;
    const panel = panelRef.current;
    if (!panel) return;
    focused.current = true;
    const target =
      panel.querySelector<HTMLElement>('[data-autofocus]') ??
      panel.querySelector<HTMLElement>(FOCUSABLE) ??
      panel;
    target.focus();
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || anchor?.contains(target)) return;
      closeRef.current('outside');
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, anchor]);

  if (!open || !anchor) return null;

  const dismiss = (reason: PopoverCloseReason) => {
    anchor.focus();
    onClose(reason);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss('escape');
      return;
    }
    const panel = panelRef.current;
    if (!panel) return;
    if (role === 'menu') {
      const items = [...panel.querySelectorAll<HTMLElement>('[role="menuitem"]')];
      const index = items.indexOf(document.activeElement as HTMLElement);
      const next: Record<string, number> = {
        ArrowDown: (index + 1) % items.length,
        ArrowUp: (index - 1 + items.length) % items.length,
        Home: 0,
        End: items.length - 1,
      };
      if (event.key in next && items.length > 0) {
        event.preventDefault();
        items[next[event.key]].focus();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        dismiss('tab');
      }
      return;
    }
    if (event.key === 'Tab') {
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const edge = event.shiftKey ? items[0] : items[items.length - 1];
      if (
        items.length === 0 ||
        document.activeElement === edge ||
        document.activeElement === panel
      ) {
        event.preventDefault();
        dismiss('tab');
      }
    }
  };

  return createPortal(
    <div
      ref={panelRef}
      role={role}
      aria-label={label}
      data-align={place?.align}
      data-side={place?.side}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={{
        position: 'fixed',
        top: place?.top ?? 0,
        left: place?.left ?? 0,
        width: place?.width ?? width,
        maxHeight: place?.maxHeight,
        visibility: place ? 'visible' : 'hidden',
      }}
      className="z-40 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl focus:outline-none"
    >
      {children}
    </div>,
    document.body,
  );
};
