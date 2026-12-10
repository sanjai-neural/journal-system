import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App.js';
import { ApiClientError } from './services/api-client.js';
// Self-hosted fonts (docs/ui/DESIGN_TOKENS.md) — no external CDN request, matching the app's CSP.
import '@fontsource/inter/300.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/source-serif-4/300.css';
import '@fontsource/source-serif-4/300-italic.css';
import '@fontsource/source-serif-4/400.css';
import '@fontsource/source-serif-4/600.css';
import '@fontsource/source-serif-4/700.css';
import './index.css';

const MAX_TRANSIENT_RETRIES = 2;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5000,
      refetchOnWindowFocus: false,
      // Client errors (403 forbidden, 404 not found, 422 …) are deterministic: retrying only makes people stare
      // at a loading skeleton. Retry just network failures and server errors.
      retry: (failureCount, error) => {
        if (error instanceof ApiClientError && error.status >= 400 && error.status < 500)
          return false;
        return failureCount < MAX_TRANSIENT_RETRIES;
      },
    },
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
);
