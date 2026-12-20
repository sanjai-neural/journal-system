import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Seo } from '../src/components/layout/Seo.js';
import { homeFor, loginPathFor, loginPathForUrl } from '../src/utils/portals.js';

describe('portal URL helpers', () => {
  it('maps each role to its own home and sign-in page', () => {
    expect(homeFor('AUTHOR')).toBe('/author');
    expect(homeFor('EVALUATOR')).toBe('/evaluator');
    expect(homeFor('ADMIN')).toBe('/admin');
    expect(loginPathFor('AUTHOR')).toBe('/author/login');
    expect(loginPathFor('EVALUATOR')).toBe('/evaluator/login');
    expect(loginPathFor('ADMIN')).toBe('/admin/login');
  });

  it.each([
    ['/admin', '/admin/login'],
    ['/admin/papers/123', '/admin/login'],
    ['/evaluator', '/evaluator/login'],
    ['/evaluator/assignments/9', '/evaluator/login'],
    ['/author', '/author/login'],
    ['/author/papers/new', '/author/login'],
    ['/notifications', '/login'],
    ['/administrator-handbook', '/login'], // a different path that merely starts with "/admin"
    ['/authority', '/login'],
  ])('sends %s to %s', (url, expected) => {
    expect(loginPathForUrl(url)).toBe(expected);
  });
});

describe('Seo', () => {
  afterEach(() => {
    cleanup();
    document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
    document.title = '';
  });

  it('sets the document title and restores it on unmount', () => {
    document.title = 'Before';
    const { unmount } = render(<Seo title="Author sign in" />);
    expect(document.title).toBe('Author sign in · Journal of Advanced Academic Research');
    unmount();
    expect(document.title).toBe('Before');
  });

  it('adds a noindex robots tag only when asked, and removes it again on unmount', () => {
    const plain = render(<Seo title="Public" />);
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
    plain.unmount();

    const hidden = render(<Seo title="Admin" noindex />);
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex, nofollow',
    );
    hidden.unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('puts back a robots tag that already existed instead of deleting it', () => {
    const existing = document.createElement('meta');
    existing.name = 'robots';
    existing.content = 'index, follow';
    document.head.appendChild(existing);

    const { unmount } = render(<Seo title="Admin" noindex />);
    expect(existing.content).toBe('noindex, nofollow');
    unmount();
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'index, follow',
    );
  });
});
