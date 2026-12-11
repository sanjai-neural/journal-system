// Synchronous pre-render URL token scrubbing (TC-09). Kept as an external, self-hosted file (not an
// inline <script> in index.html) so the page can run under a strict CSP with no 'unsafe-inline' in
// script-src (docs/HOSTINGER_DEPLOY.md) — Vite copies this verbatim into dist/, unhashed, from public/.
(function () {
  try {
    var token = null;
    // Check hash fragment first (#token=...)
    if (window.location.hash) {
      var hashMatch = window.location.hash.match(/[#&]token=([a-fA-F0-9]+)/);
      if (hashMatch && hashMatch[1]) {
        token = hashMatch[1];
      }
    }
    // Fallback to query parameter (?token=...)
    if (!token && window.location.search) {
      var searchParams = new URLSearchParams(window.location.search);
      if (searchParams.has('token')) {
        token = searchParams.get('token');
        searchParams.delete('token');
        var newSearch = searchParams.toString();
        var cleanUrl =
          window.location.pathname + (newSearch ? '?' + newSearch : '') + window.location.hash;
        window.history.replaceState(null, '', cleanUrl);
      }
    }
    if (token) {
      window.__JOURNAL_AUTH_TOKEN__ = token;
      // Clean hash if token was present
      if (window.location.hash.indexOf('token=') !== -1) {
        var cleanHash = window.location.hash.replace(/[#&]token=[a-fA-F0-9]+/, '');
        var finalUrl =
          window.location.pathname + window.location.search + (cleanHash ? '#' + cleanHash : '');
        window.history.replaceState(null, '', finalUrl);
      }
    }
  } catch (e) {
    console.error('Error during pre-render token scrubbing:', e);
  }
})();
