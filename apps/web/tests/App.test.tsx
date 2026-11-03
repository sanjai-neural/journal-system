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

    expect(screen.getByText(/Journal of Advanced Scholarly Publishing/i)).toBeDefined();
    expect(screen.getByText(/Phase 1 • System Foundation/i)).toBeDefined();
  });
});
