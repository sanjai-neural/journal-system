import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server.js';
import { AppShell } from './components/layout/AppShell.js';
import { ToastProvider } from './components/ui/Toast.js';
import { AuthProvider } from './context/AuthContext.js';
import { HomePage } from './pages/HomePage.js';

/**
 * The homepage as a signed-out visitor first sees it, rendered at build time (scripts/prerender-home.mjs) so it paints
 * before the JavaScript arrives and can be read by crawlers that run none. Same components as the app, so the two
 * cannot drift apart. The browser then renders the app over it as usual.
 */
export const renderHome = (): string =>
  renderToString(
    <StaticRouter location="/">
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <AuthProvider>
            <AppShell>
              <HomePage />
            </AppShell>
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>
    </StaticRouter>,
  );
