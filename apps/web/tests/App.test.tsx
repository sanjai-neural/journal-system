import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from '../src/App.js';

// jsdom does not implement scrolling; the shell scrolls to the top on navigation
window.scrollTo = () => undefined;

describe('Frontend React Application', () => {
  it('renders application shell and journal title', () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>,
    );

    expect(
      screen.getAllByText(/Journal of Advanced Academic Research/i).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Submit a manuscript/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /sign in/i })).toBeDefined();
    expect(screen.getByRole('link', { name: /skip to main content/i })).toBeDefined();
    expect(screen.getByRole('heading', { level: 1 })).toBeDefined();
  });
});
