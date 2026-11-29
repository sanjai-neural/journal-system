// Dev/test only (file-sanitizer.pool.ts never points here in a compiled build): worker_threads' `execArgv`
// does not reliably propagate a loader hook into the new thread (a known Node limitation), so this plain,
// untransformed .mjs file registers tsx's loaders for THIS thread directly, via tsx's own API, before
// importing the real (TypeScript) worker logic. Both the ESM and the CJS loader are needed: this project has
// no "type": "module" in package.json, so some of the worker's own sibling imports resolve as CommonJS
// (`require`) rather than ESM (`import`) despite being written with `import`/`export` syntax — exactly as
// the rest of this codebase does for its CommonJS production build — and only the CJS loader's hook remaps
// a `require()`-d `.js` specifier to its `.ts` sibling; the ESM loader's hook does not cover that case.
import { register as registerEsm } from 'tsx/esm/api';
import { register as registerCjs } from 'tsx/cjs/api';
registerEsm();
registerCjs();
await import('./file-sanitizer.worker.mjs');
