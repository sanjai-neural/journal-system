import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PasswordStrength } from '../src/components/auth/PasswordStrength.js';

describe('PasswordStrength Component (Phase 3F)', () => {
  it('identifies weak passwords failing length and character requirements', () => {
    render(<PasswordStrength password="weak" />);
    expect(screen.getByText(/Security Strength:/i)).toBeDefined();
    expect(screen.getByText('Weak')).toBeDefined();
  });

  it('identifies moderate passwords meeting partial complexity criteria', () => {
    // 12 chars + lowercase + number = 3 criteria
    render(<PasswordStrength password="lowercase1234" />);
    expect(screen.getByText('Moderate')).toBeDefined();
  });

  it('identifies very strong passwords meeting all 5 requirements', () => {
    // 12+ chars, uppercase, lowercase, number, special symbol
    render(<PasswordStrength password="AcademicPassword2026!#" />);
    expect(screen.getByText('Very Strong')).toBeDefined();
  });
});

