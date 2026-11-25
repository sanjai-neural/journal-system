import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  EvaluatorProfileCard,
  SLOT_STATUS,
  initialsOf,
} from '../src/components/admin/EvaluatorProfileCard.js';

const PERSON = {
  name: 'Alan Turing',
  salutation: 'Prof.',
  email: 'alan@reviewers-one.org',
  affiliation: 'Bletchley Institute',
  department: 'Cryptanalysis',
  discipline: 'Computer Science',
};

describe('EvaluatorProfileCard', () => {
  afterEach(cleanup);

  it('shows name with salutation, e-mail, affiliation · department and discipline', () => {
    render(<EvaluatorProfileCard person={PERSON} status="ACCEPTED" />);
    expect(screen.getByText('Prof. Alan Turing')).toBeInTheDocument();
    expect(screen.getByText('alan@reviewers-one.org')).toBeInTheDocument();
    expect(screen.getByText('Bletchley Institute · Cryptanalysis')).toBeInTheDocument();
    expect(screen.getByText('Computer Science')).toBeInTheDocument();
    expect(screen.getByText('Accepted')).toBeInTheDocument();
  });

  it('uses an initials avatar that is hidden from assistive technology, and never an image', () => {
    const { container } = render(<EvaluatorProfileCard person={PERSON} />);
    const avatar = screen.getByText('AT');
    expect(avatar).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('img')).toBeNull();
  });

  it('derives initials sensibly', () => {
    expect(initialsOf('Alan Turing')).toBe('AT');
    expect(initialsOf('Claude')).toBe('C');
    expect(initialsOf('Maria da Silva Santos')).toBe('MS');
    expect(initialsOf('  ')).toBe('?');
  });

  it('shows only what exists: nothing is invented for missing fields', () => {
    render(
      <EvaluatorProfileCard
        person={{ name: 'Una Plain', email: 'una@plain.org' }}
        status="INVITED"
      />,
    );
    expect(screen.getByText('Una Plain')).toBeInTheDocument();
    expect(screen.queryByText(/Computer Science|University|Institute/)).not.toBeInTheDocument();
    expect(screen.getByText('Invited')).toBeInTheDocument();
  });

  it('labels every assignment status in words', () => {
    expect(Object.fromEntries(Object.entries(SLOT_STATUS).map(([k, v]) => [k, v.label]))).toEqual({
      INVITED: 'Invited',
      ACCEPTED: 'Accepted',
      IN_PROGRESS: 'Reviewing',
      SUBMITTED: 'Submitted',
      DECLINED: 'Declined',
      CANCELLED: 'Removed',
    });
  });

  it('replaces the status with a busy message while a change is being saved', () => {
    const { container } = render(
      <EvaluatorProfileCard person={PERSON} status="INVITED" pendingText="Sending invitation…" />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Sending invitation…');
    expect(screen.queryByText('Invited')).not.toBeInTheDocument();
    expect(container.firstChild).toHaveAttribute('aria-busy', 'true');
  });
});
