import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Navbar } from '../src/components/layout/Navbar.js';

function renderNavbar(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Navbar />
    </MemoryRouter>,
  );
}

// The signed-in header is Topbar.tsx (see Topbar.test.tsx) — AppShell renders Navbar only while signed
// out (stage 4), so this component and its tests are public-only.
describe('Navbar', () => {
  afterEach(() => {
    cleanup();
  });

  it('offers the public nav (Home/Publications/Guidelines/About/Contact) and no administrator entry', () => {
    renderNavbar('/');
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(nav.querySelector('a[href="/archive"]')).not.toBeNull();
    expect(nav.querySelector('a[href="/guidelines"]')).not.toBeNull();
    expect(nav.querySelector('a[href="/about"]')).not.toBeNull();
    expect(nav.querySelector('a[href="/contact"]')).not.toBeNull();
    expect(document.querySelector('a[href^="/admin"]')).toBeNull();
    expect(screen.getByRole('link', { name: 'Submit manuscript' }).getAttribute('href')).toBe(
      '/author/register',
    );
  });

  it('offers a single Login link to the neutral sign-in chooser (no author/evaluator disclosure)', () => {
    renderNavbar('/');
    expect(screen.getByRole('link', { name: 'Login' }).getAttribute('href')).toBe('/login');
    expect(screen.queryByRole('link', { name: 'Author sign in' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Evaluator sign in' })).toBeNull();
    expect(screen.queryByRole('link', { name: /admin|editorial/i })).toBeNull();
  });

  it('has a mobile menu button that reports its state to assistive technology', () => {
    renderNavbar('/');
    const toggle = screen.getByRole('button', { name: 'Open menu' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe('mobile-nav');

    fireEvent.click(toggle);
    const opened = screen.getByRole('button', { name: 'Close menu' });
    expect(opened.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById('mobile-nav')).not.toBeNull();

    fireEvent.keyDown(opened, { key: 'Escape' });
    expect(document.getElementById('mobile-nav')).toBeNull();
  });

  it('shows a bare header on the editorial sign-in page: no navigation, no register or apply links', () => {
    renderNavbar('/admin/login');
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(
      screen.queryByRole('link', { name: /submit manuscript|guidelines|about|archive/i }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /sign in|menu/i })).toBeNull();
    expect(screen.getByRole('link', { name: /Aasans Journal/ })).toBeDefined();
  });
});
