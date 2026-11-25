import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Combobox, type ComboboxOption } from '../src/components/ui/Combobox.js';

const OPTIONS: ComboboxOption[] = [
  { value: 'a', label: 'Alan Turing', detail: 'alan@one.org · Computing Lab · Computer Science' },
  { value: 'b', label: 'Claude Shannon', detail: 'claude@two.org · Information Theory' },
  {
    value: 'c',
    label: 'Edsger Dijkstra',
    detail: 'edsger@three.org',
    disabled: true,
    disabledReason: 'Previously removed from this round',
  },
  {
    value: 'd',
    label: 'Grace Hopper',
    detail: 'grace@four.org',
    note: 'Same affiliation as an author: needs a written reason',
  },
];

const setup = (props: Partial<React.ComponentProps<typeof Combobox>> = {}) => {
  const onChange = vi.fn();
  const onOpen = vi.fn();
  render(
    <Combobox
      label="Evaluator 1"
      ariaLabel="Evaluator 1 for MS-2026-0001"
      placeholder="Select evaluator"
      options={OPTIONS}
      value={null}
      onChange={onChange}
      onOpen={onOpen}
      {...props}
    />,
  );
  return { onChange, onOpen, input: screen.getByRole('combobox') };
};

describe('Combobox', () => {
  afterEach(cleanup);

  it('shows the placeholder and has an accessible name that starts with its visible label', () => {
    const { input } = setup();
    expect(input).toHaveAttribute('placeholder', 'Select evaluator');
    expect(input).toHaveAccessibleName('Evaluator 1 for MS-2026-0001');
    expect(screen.getByText('Evaluator 1')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).not.toHaveAttribute('aria-controls'); // nothing to control while closed
  });

  it('opens on click, lists every option with its reason or note, and reports that it opened', () => {
    const { input, onOpen } = setup();
    fireEvent.click(input);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(input).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('listbox');
    expect(input).toHaveAttribute('aria-controls', list.id);
    expect(within(list).getAllByRole('option')).toHaveLength(4);
    expect(within(list).getByText('Previously removed from this round')).toBeInTheDocument();
    expect(within(list).getByText(/needs a written reason/)).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Edsger Dijkstra/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('filters as you type, across name, e-mail, affiliation and discipline', () => {
    const { input } = setup();
    fireEvent.change(input, { target: { value: 'information' } });
    expect(
      screen
        .getAllByRole('option')
        .map((o) => within(o).getByText(/Shannon|Turing|Hopper|Dijkstra/).textContent),
    ).toEqual(['Claude Shannon']);
    fireEvent.change(input, { target: { value: 'COMPUTING LAB' } });
    expect(screen.getByRole('option', { name: /Alan Turing/ })).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByText('No matches.')).toBeInTheDocument();
  });

  it('chooses with the keyboard, skipping options that cannot be chosen', () => {
    const { input, onChange } = setup();
    fireEvent.keyDown(input, { key: 'ArrowDown' }); // opens, first enabled option is active
    expect(input).toHaveAttribute('aria-activedescendant', expect.stringMatching(/-0$/));
    fireEvent.keyDown(input, { key: 'ArrowDown' }); // Claude
    fireEvent.keyDown(input, { key: 'ArrowDown' }); // skips the disabled Edsger, lands on Grace
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-3$/);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-1$/);
    fireEvent.keyDown(input, { key: 'End' });
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-3$/);
    fireEvent.keyDown(input, { key: 'Home' });
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-0$/);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('a');
    expect(input).toHaveAttribute('aria-expanded', 'false');
  });

  it('never selects a disabled option, by click or by Enter', () => {
    const { input, onChange } = setup();
    fireEvent.click(input);
    fireEvent.click(screen.getByRole('option', { name: /Edsger Dijkstra/ }));
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-expanded', 'true'); // still open
    fireEvent.click(screen.getByRole('option', { name: /Grace Hopper/ }));
    expect(onChange).toHaveBeenCalledWith('d');
  });

  it('closes on Escape without choosing anything, and on Tab', () => {
    const { input, onChange } = setup();
    fireEvent.click(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(input);
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('closes when you click elsewhere', () => {
    const { input } = setup();
    fireEvent.click(input);
    fireEvent.mouseDown(document.body);
    expect(input).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows the chosen option as the value, and marks it selected', () => {
    const { input } = setup({ value: 'b' });
    expect(input).toHaveValue('Claude Shannon');
    fireEvent.click(input);
    expect(screen.getByRole('option', { name: /Claude Shannon/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('uses valueLabel while the options have not loaded yet', () => {
    const { input } = setup({ options: [], value: 'x', valueLabel: 'Ada Lovelace' });
    expect(input).toHaveValue('Ada Lovelace');
  });

  it('is inert when disabled', () => {
    const { input, onOpen } = setup({ disabled: true });
    expect(input).toBeDisabled();
    fireEvent.click(input);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('says it is loading, and offers a retry after an error', () => {
    const retry = vi.fn();
    const { input } = setup({ loading: true, options: [] });
    fireEvent.click(input);
    expect(screen.getByText('Loading evaluators…')).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    cleanup();

    const second = setup({ error: 'Evaluators could not be loaded.', onRetry: retry, options: [] });
    fireEvent.click(second.input);
    expect(screen.getAllByText('Evaluators could not be loaded.').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });
});
