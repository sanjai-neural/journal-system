import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { SearchList, type SearchOption } from '../src/components/ui/SearchList.js';

const OPTIONS: SearchOption[] = [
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

const setup = (props: Partial<React.ComponentProps<typeof SearchList>> = {}) => {
  const onSelect = vi.fn();
  render(
    <SearchList
      label="Search evaluators for evaluator 1"
      placeholder="Search by name, e-mail or discipline"
      options={OPTIONS}
      onSelect={onSelect}
      {...props}
    />,
  );
  return { onSelect, input: screen.getByRole('combobox') };
};

describe('SearchList (searchable listbox inside a popover)', () => {
  afterEach(cleanup);

  it('is a named, expanded combobox that controls its list and asks to be focused first', () => {
    const { input } = setup();
    expect(input).toHaveAccessibleName('Search evaluators for evaluator 1');
    expect(input).toHaveAttribute('placeholder', 'Search by name, e-mail or discipline');
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(input).toHaveAttribute('aria-controls', screen.getByRole('listbox').id);
    expect(input).toHaveAttribute('data-autofocus');
  });

  it('lists every option with its reason or note', () => {
    setup();
    const list = screen.getByRole('listbox');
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
    const shown = () =>
      screen.getAllByRole('option').map((o) => o.querySelector('span')?.textContent);
    fireEvent.change(input, { target: { value: 'information' } });
    expect(shown()).toEqual(['Claude Shannon']);
    fireEvent.change(input, { target: { value: 'COMPUTING LAB' } });
    expect(shown()).toEqual(['Alan Turing']);
    fireEvent.change(input, { target: { value: 'grace@four' } });
    expect(shown()).toEqual(['Grace Hopper']);
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).not.toHaveAttribute('aria-controls');
    expect(screen.getByText('No matches.')).toBeInTheDocument();
  });

  it('moves with the arrow keys, Home and End, skipping options that cannot be chosen, and Enter chooses', () => {
    const { input, onSelect } = setup();
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-0$/); // first eligible is active
    fireEvent.keyDown(input, { key: 'ArrowDown' }); // Claude
    fireEvent.keyDown(input, { key: 'ArrowDown' }); // skips the disabled Edsger, lands on Grace
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-3$/);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-1$/);
    fireEvent.keyDown(input, { key: 'End' });
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-3$/);
    fireEvent.keyDown(input, { key: 'Home' });
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-0$/);
    expect(screen.getByRole('option', { name: /Alan Turing/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('a');
  });

  it('never selects a disabled option, by click or by Enter', () => {
    const { input, onSelect } = setup({ options: [OPTIONS[2]] });
    fireEvent.click(screen.getByRole('option', { name: /Edsger Dijkstra/ }));
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
    expect(input).not.toHaveAttribute('aria-activedescendant');
  });

  it('chooses with a click', () => {
    const { onSelect } = setup();
    fireEvent.click(screen.getByRole('option', { name: /Grace Hopper/ }));
    expect(onSelect).toHaveBeenCalledWith('d');
  });

  it('says it is loading, and offers a retry after an error', () => {
    setup({ loading: true, options: [] });
    expect(screen.getByText('Loading evaluators…')).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    cleanup();

    const retry = vi.fn();
    setup({ error: 'Evaluators could not be loaded.', onRetry: retry, options: [] });
    expect(screen.getAllByText('Evaluators could not be loaded.').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });
});
