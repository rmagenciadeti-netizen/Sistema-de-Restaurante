import test from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSIONS } from './catalog';
import { RULES } from './policy';
import { walkRoutes } from './route-walk';
import type { WalkedRoute } from './route-walk';
import { LEGACY_LETTERS } from './types';

// Walks every endpoint of the real Express app (no database needed) and compares it with the catalog:
//   1. coverage   - each restaurant-user endpoint has a rule, so nothing is reachable by omission;
//   2. equivalence - the default permission of each endpoint is held by exactly the roles that could call it before the configurable engine existed.
const sorted = (letters: string) => [...letters].sort().join('');
// Routes whose old gate lived inside the handler (not in requireRoles): the effective legacy roles, written down once and checked here.
const INLINE_LEGACY: Record<string, string> = {
  'GET /units/compare': 'AMF', 'GET /intelligence/summary': 'AMF', 'GET /intelligence/stock': 'AMF', 'POST /intelligence/ask': 'AMF', 'POST /intelligence/business': 'AMF',
};
// Catch-alls are deliberately narrower than the old gate: something classified later starts blocked for everybody but the administrator.
const CATCH_ALL = new Set(['GET /reports/x/:kind', 'PUT /settings/:section', 'GET /ai/domains/:key/panel', 'GET /ai/domains/:key/export.csv']);
// New endpoints of the access engine itself (no previous gate to compare with).
const NEW_ROUTES = /^(GET|POST|PUT|PATCH|DELETE) \/(access\/|users\/:id$)/;

test('every restaurant endpoint is covered by the catalog and starts with exactly the access its role had before', async () => {
  process.env.JWT_SECRET = 'a'.repeat(32); process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64'); process.env.FISCAL_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
  process.env.RM_RESTAURANT_URL = 'https://r.example'; process.env.RM_ADMIN_URL = 'https://a.example';
  const { app } = await import('../../index');
  const routes = walkRoutes(app);
  assert.ok(routes.length > 450, `walked ${routes.length} endpoints`);
  const restaurantUser = (route: WalkedRoute) => route.auth && !route.master && (route.tenant || /^\/(auth\/(me|change-password)|appearance)/.test(route.pattern));
  const mine = routes.filter(restaurantUser);
  assert.ok(mine.length > 350, `restaurant endpoints: ${mine.length}`);

  const patterns = new Map(RULES.filter(rule => rule.conditions.length === 0).map(rule => [`${rule.method} /${rule.segments.join('/')}`, rule]));
  const uncovered = mine.filter(route => !patterns.has(route.key)).map(route => route.key);
  assert.deepEqual(uncovered, [], 'endpoints of the restaurant app without a permission (declare them in the catalog)');

  const differences: string[] = [];
  for (const route of mine) {
    const rule = patterns.get(route.key)!;
    if (rule.permission === null || NEW_ROUTES.test(route.key)) continue;
    const expected = sorted(INLINE_LEGACY[route.key] ?? route.letters ?? LEGACY_LETTERS);
    const declared = sorted(PERMISSIONS.get(rule.permission)!.legacy);
    const ok = CATCH_ALL.has(route.key) ? [...declared].every(letter => expected.includes(letter)) : declared === expected;
    if (!ok) differences.push(`${route.key}: before=${expected} now(${rule.permission})=${declared}`);
  }
  assert.deepEqual(differences, [], 'default access that differs from the previous role matrix');

  // Declared routes that do not exist (typos, removed endpoints) would silently protect nothing.
  const real = new Set(routes.map(route => route.key));
  const stale = [...patterns.keys()].filter(key => !real.has(key) && !NEW_ROUTES.test(key) && !/^GET \/(reports\/x|ai\/domains)\/[a-z-]+(\/(panel|export\.csv))?$/.test(key) && !/^PUT \/settings\/[a-zA-Z]+$/.test(key));
  assert.deepEqual(stale, [], 'rules for endpoints that do not exist');
});
