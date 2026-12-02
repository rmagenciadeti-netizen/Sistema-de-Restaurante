import { PERMISSIONS, UNIVERSAL_ROUTES } from './catalog';
import type { PermissionKey } from './types';

// Route policy: which permission a request needs. It is compiled from the catalog (every route of every action) plus the short list of universal routes.
//   - matching is by method + path (case-insensitive, like Express) and optional conditions on the query string or JSON body;
//   - the most specific rule wins (more literal segments, then more conditions), so "/products/categories" beats "/products/:id";
//   - a request that matches no rule is "unmapped": only the Administrador (full access) may go on, so a route that nobody declared is never open by omission.

export type Condition = { source: 'body' | 'query'; field: string; values: string[] };
export type Rule = { method: string; spec: string; segments: string[]; literals: number; conditions: Condition[]; permission: PermissionKey | null; order: number };

const ROUTE_PATTERN = /^(GET|POST|PUT|PATCH|DELETE) (\/\S*?)(?: \[(.+)\])?$/;
const split = (path: string) => path.split('/').filter((_, index) => index > 0);

export function parseRoute(spec: string, permission: PermissionKey | null, order: number): Rule {
  const match = ROUTE_PATTERN.exec(spec);
  if (!match) throw new Error(`Invalid route declaration: ${spec}`);
  const [, method, path, conditionText] = match;
  const segments = split(path);
  const conditions = (conditionText ? conditionText.split(',') : []).map(item => {
    const parsed = /^\s*(body|query)\.(\w+)=([^\s]+)\s*$/.exec(item);
    if (!parsed) throw new Error(`Invalid route condition in ${spec}`);
    return { source: parsed[1] as 'body' | 'query', field: parsed[2], values: parsed[3].split('|') };
  });
  return { method, spec, segments, literals: segments.filter(segment => !segment.startsWith(':')).length, conditions, permission, order };
}

export const RULES: Rule[] = (() => {
  const rules: Rule[] = []; let order = 0;
  for (const route of UNIVERSAL_ROUTES) rules.push(parseRoute(route, null, order++));
  for (const entry of PERMISSIONS.values()) for (const route of entry.routes) rules.push(parseRoute(route, entry.key, order++));
  return rules;
})();

// "/api/v1/orders/abc?x=1" -> "/orders/abc"; null when the address is not under /api/v1 (then nothing matches).
export function policyPath(originalUrl: string): string | null {
  const path = originalUrl.split('?')[0].split('#')[0];
  const match = /^\/api\/v1(\/.*)?$/i.exec(path);
  if (!match) return null;
  const rest = (match[1] ?? '/').replace(/\/+$/, '');
  return rest === '' ? '/' : rest;
}

export type RequestShape = { method: string; path: string; query?: unknown; body?: unknown };
const fieldOf = (container: unknown, field: string): unknown => (container && typeof container === 'object' && !Array.isArray(container) ? (container as Record<string, unknown>)[field] : undefined);
const holds = (condition: Condition, request: RequestShape) => {
  const value = fieldOf(condition.source === 'body' ? request.body : request.query, condition.field);
  return typeof value === 'string' && condition.values.includes(value);
};

export function matchRule(request: RequestShape, rules: readonly Rule[] = RULES): Rule | null {
  const method = request.method.toUpperCase() === 'HEAD' ? 'GET' : request.method.toUpperCase();
  const segments = split(request.path.toLowerCase());
  let best: Rule | null = null;
  for (const rule of rules) {
    if (rule.method !== method || rule.segments.length !== segments.length) continue;
    let fits = true;
    for (let index = 0; index < segments.length && fits; index++) {
      const expected = rule.segments[index];
      fits = expected.startsWith(':') ? segments[index] !== '' : expected.toLowerCase() === segments[index];
    }
    if (!fits || !rule.conditions.every(condition => holds(condition, request))) continue;
    if (!best || rule.literals > best.literals || (rule.literals === best.literals && (rule.conditions.length > best.conditions.length || (rule.conditions.length === best.conditions.length && rule.order < best.order)))) best = rule;
  }
  return best;
}

// A narrower permission is also satisfied by the broader one it is part of: whoever may list/create every financial entry may also open the
// payables or receivables view of the same data. (Actions that are stronger than their base - cancel, export - are never implied.)
export const BROADER: Readonly<Record<string, readonly PermissionKey[]>> = {
  'financial.payables:view': ['financial:view'], 'financial.receivables:view': ['financial:view'],
  'financial.payables:query': ['financial:query'], 'financial.receivables:query': ['financial:query'],
  'financial.payables:create': ['financial:create'], 'financial.receivables:create': ['financial:create'],
};
export const satisfies = (access: { has(key: string): boolean }, key: string): boolean => access.has(key) || (BROADER[key] ?? []).some(broader => access.has(broader));

export type Decision =
  | { allowed: true; reason: 'universal' | 'granted' | 'full-access'; permission: PermissionKey | null }
  | { allowed: false; reason: 'denied' | 'unmapped' | 'outside'; permission?: PermissionKey };

export type AccessLike = { fullAccess: boolean; has(key: string): boolean };
export function decide(access: AccessLike, request: { method: string; originalUrl: string; query?: unknown; body?: unknown }): Decision {
  const path = policyPath(request.originalUrl);
  if (path === null) return { allowed: false, reason: 'outside' };
  const rule = matchRule({ method: request.method, path, query: request.query, body: request.body });
  if (!rule) return access.fullAccess ? { allowed: true, reason: 'full-access', permission: null } : { allowed: false, reason: 'unmapped' };
  if (rule.permission === null) return { allowed: true, reason: 'universal', permission: null };
  return satisfies(access, rule.permission) ? { allowed: true, reason: access.fullAccess ? 'full-access' : 'granted', permission: rule.permission } : { allowed: false, reason: 'denied', permission: rule.permission };
}

// Features whose reads the group option "relatórios consolidados" widens to every unit of the restaurant.
export const isConsolidatedPermission = (permission: PermissionKey | null) => {
  if (!permission) return false;
  const feature = permission.slice(0, permission.lastIndexOf(':'));
  return feature === 'network' || feature.startsWith('reports.') || feature === 'intelligence.management';
};
