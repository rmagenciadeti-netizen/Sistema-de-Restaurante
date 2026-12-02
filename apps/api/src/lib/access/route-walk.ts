// Test support: walks the Express router stack and reports, for every endpoint, the roles the legacy `requireRoles/allowRead` gates let through
// (see lib/permissions.ts). Used by the access tests to prove the configurable engine starts out exactly like the role matrix that existed before it.
type GateFn = Function & { name: string; legacyRoles?: readonly string[]; legacyRead?: readonly string[]; legacyWrite?: readonly string[] };
type Layer = { route?: { path: string | string[]; methods: Record<string, boolean>; stack: { handle: GateFn }[] }; name?: string; handle: GateFn & { stack?: Layer[] }; regexp: RegExp };

export type WalkedRoute = { method: string; pattern: string; key: string; letters: string | null; auth: boolean; tenant: boolean; master: boolean };

const LETTER: Record<string, string> = { ADMIN: 'A', MANAGER: 'M', CASHIER: 'C', WAITER: 'W', KITCHEN: 'K', DELIVERY: 'D', FINANCE: 'F', SUPPORT: 'S' };
const ORIGINAL_ROLES = Object.keys(LETTER);

function lettersOf(gates: GateFn[], method: string): string | null {
  let allowed: Set<string> | null = null;
  for (const gate of gates) {
    const list = gate.legacyRoles ?? (gate.legacyRead ? (method === 'GET' ? gate.legacyRead : gate.legacyWrite) : undefined);
    if (!list) continue;
    allowed = new Set([...(allowed ?? ORIGINAL_ROLES)].filter(role => list.includes(role)));
  }
  return allowed ? [...allowed].map(role => LETTER[role]).sort().join('') : null;
}

function walk(stack: Layer[], prefix: string, inherited: GateFn[], out: WalkedRoute[]) {
  const active = [...inherited];
  for (const layer of stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      const fns = layer.route.stack.map(item => item.handle);
      for (const path of paths) for (const method of Object.keys(layer.route.methods)) {
        const gates = [...active, ...fns]; const verb = method.toUpperCase();
        const pattern = `${prefix}${path === '/' ? '' : path}`.replace('/?(?=/|$)', '');
        out.push({ method: verb, pattern, key: `${verb} ${pattern}`, letters: lettersOf(gates, verb), auth: gates.some(gate => gate.name === 'requireAuth'), tenant: gates.some(gate => gate.name === 'requireTenant'), master: gates.some(gate => gate.name === 'requireMaster') });
      }
    } else if (layer.name === 'router' && layer.handle.stack) {
      const mount = layer.regexp.source.replace('^\\/', '/').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/');
      walk(layer.handle.stack, prefix + (mount === '/' ? '' : mount), active, out);
    } else if (typeof layer.handle === 'function') active.push(layer.handle);
  }
}

// Every endpoint mounted under /api/v1 (pattern without the /api/v1 prefix, e.g. "GET /orders/:id").
export function walkRoutes(app: unknown): WalkedRoute[] {
  const out: WalkedRoute[] = [];
  walk((app as { _router: { stack: Layer[] } })._router.stack, '', [], out);
  return out.filter(route => route.pattern.startsWith('/api/v1/')).map(route => ({ ...route, pattern: route.pattern.slice('/api/v1'.length), key: `${route.method} ${route.pattern.slice('/api/v1'.length)}` }));
}

// Routes whose old gate lived inside the handler (not in requireRoles/allowRead): the roles that effectively passed them before the access engine, written down once.
export const INLINE_LEGACY: Readonly<Record<string, string>> = {
  'GET /units/compare': 'AMF', 'GET /intelligence/summary': 'AMF', 'GET /intelligence/stock': 'AMF', 'POST /intelligence/ask': 'AMF', 'POST /intelligence/business': 'AMF',
};
// Catch-alls are deliberately narrower than the old gate: something classified later starts blocked for everybody but the administrator.
export const CATCH_ALL = new Set(['GET /reports/x/:kind', 'PUT /settings/:section', 'GET /ai/domains/:key/panel', 'GET /ai/domains/:key/export.csv']);
// Endpoints of the access engine itself (users/:id GET and DELETE are new too): there is no previous gate to compare with.
export const NEW_ROUTES = /^(GET|POST|PUT|PATCH|DELETE) \/(access\/|users\/:id$)/;
export const isRestaurantUserRoute = (route: WalkedRoute) => route.auth && !route.master && (route.tenant || /^\/(auth\/(me|change-password)|appearance)/.test(route.pattern));
