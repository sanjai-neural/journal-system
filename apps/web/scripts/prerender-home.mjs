// Runs last in `npm run build`: writes dist/home.html, which is dist/index.html with the homepage already in it.
// The server sends it for "/" only (apps/api/src/web-static.middleware.ts); every other address gets index.html.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ssrDir = path.join(webDir, 'dist-ssr');
const EMPTY_ROOT = '<div id="root"></div>';

const { renderHome } = await import(pathToFileURL(path.join(ssrDir, 'prerender.js')).href);
const html = renderHome();
const shell = fs.readFileSync(path.join(webDir, 'dist', 'index.html'), 'utf8');

if (!shell.includes(EMPTY_ROOT)) throw new Error(`dist/index.html has no ${EMPTY_ROOT}`);
if (!/<h1[ >]/.test(html)) throw new Error('The rendered homepage has no <h1>');

fs.writeFileSync(
  path.join(webDir, 'dist', 'home.html'),
  shell.replace(EMPTY_ROOT, () => `<div id="root">${html}</div>`),
);
fs.rmSync(ssrDir, { recursive: true, force: true });
console.log(`Pre-rendered the homepage (${html.length} characters)`);
