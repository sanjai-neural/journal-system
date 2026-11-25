import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Popover } from '../src/components/ui/Popover.js';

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
