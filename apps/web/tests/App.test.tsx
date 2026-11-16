import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from '../src/App.js';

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

    expect(screen.getAllByText(/Journal of Advanced Research/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Register as Author/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Log In/i)).toBeDefined();
  });
});
