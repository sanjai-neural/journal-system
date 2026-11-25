import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Popover, alignHorizontally } from '../src/components/ui/Popover.js';

const Harness: React.FC<{ role?: 'dialog' | 'menu' }> = ({ role = 'dialog' }) => {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" onClick={(e) => setAnchor(e.currentTarget)}>
        Open
      </button>
      <button type="button">Elsewhere</button>
      <Popover
        anchor={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
        label="Example popover"
        role={role}
      >
        <button type="button" role={role === 'menu' ? 'menuitem' : undefined}>
          First
        </button>
        <button type="button" role={role === 'menu' ? 'menuitem' : undefined}>
          Second
        </button>
      </Popover>
    </>
  );
};
const trigger = () => screen.getByRole('button', { name: 'Open' });

describe('Popover', () => {
  afterEach(cleanup);

  it('is closed until opened, then is named, outside the page flow, and takes focus', () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(trigger());
    const dialog = screen.getByRole('dialog', { name: 'Example popover' });
    expect(dialog.parentElement).toBe(document.body); // a portal: a scrolling table cannot clip it
    expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
  });

  it('closes on Escape and gives focus back to what opened it', () => {
    render(<Harness />);
    fireEvent.click(trigger());
    fireEvent.keyDown(screen.getByRole('button', { name: 'First' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger()).toHaveFocus();
  });

  it('closes on a click elsewhere, but not on a click inside it', () => {
    render(<Harness />);
    fireEvent.click(trigger());
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Second' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes when Tab would leave it, returning focus to the trigger', () => {
    render(<Harness />);
    fireEvent.click(trigger());
    const last = screen.getByRole('button', { name: 'Second' });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger()).toHaveFocus();
  });

  it('as a menu, moves between items with Up, Down, Home and End', () => {
    render(<Harness role="menu" />);
    fireEvent.click(trigger());
    const [first, second] = screen.getAllByRole('menuitem');
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: 'ArrowDown' });
    expect(first).toHaveFocus(); // wraps
    fireEvent.keyDown(first, { key: 'ArrowUp' });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: 'Home' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'End' });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: 'Escape' });
    expect(trigger()).toHaveFocus();
  });
});

describe('where a popover opens horizontally', () => {
  const trigger = (left: number, width = 24) => ({ left, right: left + width });

  it('lines up with the left edge of its trigger whenever that fits', () => {
    expect(alignHorizontally(trigger(100), 208, 1280)).toEqual({ left: 100, align: 'start' });
    // exactly enough room, keeping the 8 px margin
    expect(alignHorizontally(trigger(1064), 208, 1280)).toEqual({ left: 1064, align: 'start' });
    // it does not centre or right-align just because the trigger is near the right side
    expect(alignHorizontally(trigger(900), 352, 1280)).toEqual({ left: 900, align: 'start' });
  });

  it('lines up with the right edge instead when it would leave the window on the right', () => {
    expect(alignHorizontally(trigger(1065), 208, 1280)).toEqual({ left: 881, align: 'end' });
    expect(alignHorizontally(trigger(340), 208, 390)).toEqual({ left: 156, align: 'end' });
  });

  it('shifts only as far as needed when neither edge can line up', () => {
    // a wide panel on a phone: too wide to start at the trigger, too wide to end at it
    expect(alignHorizontally(trigger(70, 190), 352, 390)).toEqual({ left: 30, align: 'shift' });
    // a trigger partly scrolled out on the left
    expect(alignHorizontally(trigger(-30, 20), 208, 390)).toEqual({ left: 8, align: 'shift' });
  });

  it('is always inside the window, wherever the trigger is', () => {
    for (const viewport of [390, 1280]) {
      for (const panel of [208, 340, 352, viewport - 16]) {
        for (let left = -50; left <= viewport + 50; left += 7) {
          const placed = alignHorizontally(trigger(left), panel, viewport);
          expect(placed.left).toBeGreaterThanOrEqual(8);
          expect(placed.left + panel).toBeLessThanOrEqual(viewport - 8);
        }
      }
    }
  });
});

describe('the placement is visible on the panel', () => {
  afterEach(cleanup);

  it('says which edge it lined up with and which side it opened on', () => {
    render(<Harness role="menu" />);
    fireEvent.click(trigger());
    const menu = screen.getByRole('menu');
    expect(menu).toHaveAttribute('data-side', 'bottom');
    expect(menu).toHaveAttribute('data-align');
  });
});
