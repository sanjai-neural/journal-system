import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { PublicArticleSummaryDTO } from '@journal/shared-types';
import { ArticleCards } from '../src/components/archive/ArticleCards.js';

const article = (patch: Partial<PublicArticleSummaryDTO> = {}): PublicArticleSummaryDTO => ({
  id: 'a1',
  title: 'A study',
  abstract: 'An abstract.',
  authors: [],
  keywords: [],
  subjectCategory: 'Computer Science',
  doi: null,
  volume: null,
  issue: null,
  articleNumber: null,
  startPage: null,
  endPage: null,
  publishedAt: '2026-05-01T00:00:00.000Z',
  isRetracted: false,
  isOnlineFirst: true,
  issueId: null,
  ...patch,
});

const show = (patch: Partial<PublicArticleSummaryDTO> = {}) =>
  render(
    <MemoryRouter>
      <ArticleCards articles={[article(patch)]} />
    </MemoryRouter>,
  );

describe('ArticleCards', () => {
  afterEach(cleanup);

  it('says "Online First" once, and keeps the pages of an article that has them', () => {
    show();
    expect(screen.getAllByText(/Online First/)).toHaveLength(1);
    cleanup();
    show({ startPage: 4, endPage: 9 });
    expect(screen.getAllByText(/Online First/)).toHaveLength(1);
    expect(screen.getByText('pp. 4–9')).toBeInTheDocument();
  });

  it('gives volume, issue and pages for an article in a released issue', () => {
    show({ isOnlineFirst: false, issueId: 'i1', volume: 2, issue: 3, startPage: 1, endPage: 8 });
    expect(screen.getByText('Vol. 2, Issue 3, pp. 1–8')).toBeInTheDocument();
    expect(screen.queryByText(/Online First/)).not.toBeInTheDocument();
  });
});
