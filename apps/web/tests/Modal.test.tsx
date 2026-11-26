import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Modal } from '../src/components/ui/Modal.js';

/** A parent that re-renders while the dialog is open and passes a NEW onClose function every time (the common case). */
const Harness: React.FC<{ onClosed?: (count: number) => void }> = ({ onClosed }) => {
  const [open, setOpen] = useState(false);
  const [ticks, setTicks] = useState(0);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <Modal
        open={open}
        title="Dialog"
        onClose={() => {
          onClosed?.(ticks);
          setOpen(false);
        }}
      >
        <input aria-label="Name" />
        <button type="button" onClick={() => setTicks((t) => t + 1)}>
          Re-render the parent
        </button>
      </Modal>
    </>
  );
};

describe('Modal focus', () => {
  afterEach(cleanup);

  it('keeps focus where it is when the parent re-renders with a new onClose', () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open' });
    trigger.focus();
    fireEvent.click(trigger);
    const field = screen.getByLabelText('Name');
    field.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Re-render the parent' }));
    expect(field).toHaveFocus();
  });

  it('gives focus to the field that asks for it, otherwise to the first control', () => {
    const show = (autofocus: boolean) =>
      render(
        <Modal open title="Picker" onClose={() => undefined}>
          <input aria-label="Search" {...(autofocus ? { 'data-autofocus': true } : {})} />
        </Modal>,
      );
    show(true);
    expect(screen.getByLabelText('Search')).toHaveFocus();
    cleanup();
    show(false);
    expect(screen.getByRole('button', { name: 'Close dialog' })).toHaveFocus();
  });

  it('still closes on Escape with the latest onClose, and returns focus to the trigger', () => {
    const closed = vi.fn();
    render(<Harness onClosed={closed} />);
    const trigger = screen.getByRole('button', { name: 'Open' });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Re-render the parent' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(closed).toHaveBeenCalledWith(1); // the newest function, not the one from opening
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
