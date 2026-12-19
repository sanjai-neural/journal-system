import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The API origin used by the dev server proxy can be overridden (e.g. by the Playwright E2E harness).
const apiTarget = process.env.VITE_PROXY_TARGET || 'http://localhost:5001';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api/v1': {
        target: apiTarget,
        changeOrigin: true,
        secure: false,
      },
      // crawler pages, sitemap, feed and robots.txt are served by the API at the site root
      '^/(articles/|sitemap\\.xml$|rss\\.xml$|robots\\.txt$|llms\\.txt$)': {
        target: apiTarget,
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
