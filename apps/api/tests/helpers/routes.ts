import type { Express } from 'express';

/**
 * Walks the REAL Express router tree of the application and returns every registered route with
 * its full path. Used to prove that authorization is declared for every endpoint — a route that is
 * added without a policy entry fails the authorization suite, so nothing ships unguarded by accident.
 */
export interface RouteInfo {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Full Express path, e.g. `/api/v1/papers/:paperId/versions/:versionId/download`. */
  path: string;
  /** Names of the handlers in the chain (inherited router-level middleware first). */
  handlers: string[];
}

interface ExpressLayer {
  name: string;
  regexp: RegExp;
  keys: Array<{ name: string }>;
  route?: { path: string; methods: Record<string, boolean>; stack: ExpressLayer[] };
  handle: { stack?: ExpressLayer[] };
}

function mountPath(layer: ExpressLayer): string {
  const source = layer.regexp.source;
  if (source === '^\\/?(?=\\/|$)') return '';
  let params = 0;
  return source
    .replace('^', '')
    .replace('\\/?(?=\\/|$)', '')
    .replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/g, () => `:${layer.keys[params++]?.name ?? 'param'}`)
    .replace(/\\\//g, '/');
}

function walk(stack: ExpressLayer[], prefix: string, inherited: string[], out: RouteInfo[]): void {
  const routerLevel = [...inherited];
  for (const layer of stack) {
    if (layer.route) {
      const handlers = [...routerLevel, ...layer.route.stack.map((l) => l.name || '<anonymous>')];
      for (const method of Object.keys(layer.route.methods)) {
        out.push({
          method: method.toUpperCase() as RouteInfo['method'],
          path: `${prefix}${layer.route.path === '/' ? '' : layer.route.path}` || '/',
          handlers,
        });
      }
    } else if (layer.name === 'router' && layer.handle.stack) {
      walk(layer.handle.stack, `${prefix}${mountPath(layer)}`, routerLevel, out);
    } else if (layer.name !== 'query' && layer.name !== 'expressInit') {
      // router-level `use(...)` middleware applies to every route registered after it
      routerLevel.push(layer.name || '<anonymous>');
    }
  }
}

export function listRoutes(app: Express): RouteInfo[] {
  const root = (app as unknown as { _router: { stack: ExpressLayer[] } })._router.stack;
  const out: RouteInfo[] = [];
  walk(root, '', [], out);
  // the API plus the public pages served at the site root: nothing registered goes undeclared
  return out;
}
