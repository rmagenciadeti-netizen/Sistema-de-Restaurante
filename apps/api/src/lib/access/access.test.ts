import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve as resolvePath } from 'node:path';
import { UserRole } from '@prisma/client';
import { AI_DOMAIN_ACCESS, CATALOG, CATALOG_DUPLICATES, FEATURES, PERMISSIONS, PERMISSION_KEYS, REPORT_KINDS, SCREEN_PERMISSIONS, UNIVERSAL_SCREENS, catalogTree, screenPermission } from './catalog';
import { BROADER, decide, isConsolidatedPermission, matchRule, parseRoute, policyPath, satisfies } from './policy';
import { resolveAssignment, unitScopeProblem } from './assignment';
import type { AssignableGroup } from './assignment';
import { SUPERVISOR_EXTRAS, SYSTEM_GROUPS, defaultPermissionsFor } from './presets';
import { EffectiveAccess, computeAccess, explainPermission, resolveUnit } from './effective';
import type { GroupData, OverrideData } from './effective';
import { outranks } from './authority';
import { ACTION_KEYS, LEGACY_LETTERS, SYSTEM_GROUP_KEYS } from './types';
import type { PermissionKey, SystemGroupKey } from './types';
import { DOMAINS } from '../ai/domains';
import { SETTINGS_SECTIONS } from '../settings';
import { REPORTS } from '../../routes/reports-extra';

type GroupPatch = Omit<Partial<GroupData>, 'grants'> & { grants?: PermissionKey[] };
const group = (patch: GroupPatch = {}): GroupData => ({
  id: 'g1', name: 'Grupo', color: null, icon: null, systemKey: null, baseRole: 'STAFF', fullAccess: false, active: true, unitScope: 'ALL_UNITS', crossUnitRead: false, consolidatedReports: false, unitIds: [], version: 1,
  ...patch, grants: new Set(patch.grants ?? []),
});
const overrides = (grants: PermissionKey[] = [], denies: PermissionKey[] = []): OverrideData => ({ grants: new Set(grants), denies: new Set(denies) });
const request = (method: string, path: string, extra: { query?: unknown; body?: unknown } = {}) => matchRule({ method, path, ...extra })?.permission ?? null;

test('catalog: every module, menu, feature and permission is declared exactly once and is well formed', () => {
  assert.deepEqual(CATALOG_DUPLICATES, []);
  const keys: string[] = [];
  const visit = (nodes: typeof CATALOG) => nodes.forEach(node => { keys.push(node.key); visit(node.children); });
  visit(CATALOG);
  assert.equal(new Set(keys).size, keys.length, 'node keys (modules, menus, features) are unique');
  assert.ok(PERMISSION_KEYS.length > 300, `catalog has ${PERMISSION_KEYS.length} permissions`);
  for (const key of PERMISSION_KEYS) {
    assert.match(key, /^[a-z0-9.-]+:[a-z]+$/, key);
    const entry = PERMISSIONS.get(key)!;
    assert.ok(ACTION_KEYS.includes(entry.action), key);
    assert.ok([...entry.legacy].every(letter => LEGACY_LETTERS.includes(letter)), `${key} legacy letters`);
  }
  for (const { spec } of FEATURES.values()) {
    for (const required of spec.requires) assert.ok(PERMISSIONS.has(required as PermissionKey), `${spec.key} requires unknown ${required}`);
    if (spec.screens.length) assert.ok(spec.actions.view, `${spec.key} has screens but no view action`);
  }
  assert.equal(SCREEN_PERMISSIONS.size, [...FEATURES.values()].filter(({ spec }) => spec.actions.view).reduce((total, { spec }) => total + spec.screens.length, 0), 'a screen belongs to a single feature');
  for (const screen of UNIVERSAL_SCREENS) assert.ok(!SCREEN_PERMISSIONS.has(screen), `${screen} is both universal and restricted`);
});

test('catalog: it follows the real sources (report kinds, AI specialists, settings sections) so nothing new is open by omission', () => {
  assert.deepEqual(REPORT_KINDS.map(kind => kind[0]).sort(), Object.keys(REPORTS).sort(), 'every report kind of GET /reports/x/:kind is classified');
  assert.deepEqual(AI_DOMAIN_ACCESS.map(domain => domain[0]).sort(), DOMAINS.map(domain => domain.key).sort(), 'every AI specialist is classified');
  const letter: Record<string, string> = { ADMIN: 'A', MANAGER: 'M', CASHIER: 'C', WAITER: 'W', KITCHEN: 'K', DELIVERY: 'D', FINANCE: 'F', SUPPORT: 'S' };
  for (const domain of DOMAINS) {
    const declared = AI_DOMAIN_ACCESS.find(entry => entry[0] === domain.key)![2];
    const legacy = domain.roles.map(role => letter[role]).filter(Boolean).sort().join('');
    assert.equal([...declared].sort().join(''), ['A', ...legacy.replace('A', '')].sort().join(''), `specialist ${domain.key}`);
  }
  for (const section of Object.keys(SETTINGS_SECTIONS)) assert.ok(matchRule({ method: 'PUT', path: `/settings/${section}` })?.permission !== 'settings.other:configure', `settings section ${section} is classified`);
  assert.equal(request('PUT', '/settings/brand-new-section'), 'settings.other:configure');
  assert.equal(request('GET', '/reports/x/brand-new-report'), 'reports.other:query');
  assert.equal(request('GET', '/ai/domains/brand-new/panel'), 'intelligence.other:query');
  assert.deepEqual([...(PERMISSIONS.get('settings.other:configure')!.legacy)], [], 'unclassified items are administrator-only until someone classifies them');
});

test('policy: the most specific rule wins and conditions refine it', () => {
  assert.equal(request('GET', '/products/categories'), 'products.categories:query');
  assert.equal(request('GET', '/products/abc/image'), 'products:query');
  assert.equal(request('PATCH', '/orders/abc/status', { body: { status: 'CANCELLED' } }), 'orders.progress:cancel');
  assert.equal(request('PATCH', '/orders/abc/status', { body: { status: 'COMPLETED' } }), 'orders.progress:finalize');
  assert.equal(request('PATCH', '/orders/abc/status', { body: { status: 'PREPARING' } }), 'orders.progress:edit');
  assert.equal(request('PATCH', '/orders/abc/status', { body: {} }), 'orders.progress:edit');
  assert.equal(request('PATCH', '/orders/abc/status', { body: { status: ['CANCELLED'] } }), 'orders.progress:edit', 'a non-string value never satisfies a condition');
  assert.equal(request('GET', '/financial/entries', { query: { type: 'EXPENSE' } }), 'financial.payables:query');
  assert.equal(request('GET', '/financial/entries', { query: { type: 'INCOME' } }), 'financial.receivables:query');
  assert.equal(request('GET', '/financial/entries', { query: {} }), 'financial:query');
  assert.equal(request('GET', '/financial/entries', { query: { type: ['EXPENSE', 'INCOME'] } }), 'financial:query', 'repeated parameters fall back to the broad permission');
  assert.equal(request('POST', '/financial/entries', { body: { type: 'INCOME' } }), 'financial.receivables:create');
  assert.equal(request('POST', '/inventory/ingredients/x/movements', { body: { type: 'WASTE' } }), 'inventory.waste:create');
  assert.equal(request('POST', '/inventory/ingredients/x/movements', { body: { type: 'PURCHASE' } }), 'inventory.entries:create');
  assert.equal(request('POST', '/inventory/ingredients/x/movements', { body: {} }), 'inventory.exits:create');
  assert.equal(request('GET', '/reports/x/sales'), 'reports.sales:query');
  assert.equal(request('GET', '/reports/x/sales', { query: { format: 'csv' } }), 'reports.sales:export');
  assert.equal(request('GET', '/reports/x/sales', { query: { format: 'pdf' } }), 'reports.sales:print');
  assert.equal(request('GET', '/reports/x/sales', { query: { format: 'PDF' } }), 'reports.sales:query', 'an unknown format only returns data, so it needs just the query permission');
});

test('policy: matching follows Express (case, trailing slash, HEAD) and anything undeclared is unmapped', () => {
  assert.equal(policyPath('/api/v1/Orders/?x=1'), '/Orders');
  assert.equal(policyPath('/api/v1'), '/');
  assert.equal(policyPath('/other/orders'), null);
  assert.equal(request('GET', '/ORDERS'), 'orders:query');
  assert.equal(request('HEAD', '/orders'), 'orders:query');
  assert.equal(request('GET', '/orders//x'), null);
  assert.equal(request('DELETE', '/orders/abc'), null, 'there is no such route, so no permission opens it');
  assert.equal(request('TRACE', '/orders'), null);
  const nobody = { fullAccess: false, has: () => false };
  const admin = { fullAccess: true, has: () => true };
  assert.deepEqual(decide(nobody, { method: 'GET', originalUrl: '/api/v1/auth/me' }), { allowed: true, reason: 'universal', permission: null });
  assert.deepEqual(decide(nobody, { method: 'GET', originalUrl: '/api/v1/orders' }), { allowed: false, reason: 'denied', permission: 'orders:query' });
  assert.deepEqual(decide(nobody, { method: 'GET', originalUrl: '/api/v1/brand-new-module' }), { allowed: false, reason: 'unmapped' });
  assert.equal(decide(admin, { method: 'GET', originalUrl: '/api/v1/brand-new-module' }).allowed, true);
  assert.deepEqual(decide(admin, { method: 'GET', originalUrl: '/elsewhere' }), { allowed: false, reason: 'outside' });
  assert.throws(() => parseRoute('FETCH /x', null, 0), /Invalid route/);
  assert.throws(() => parseRoute('GET /x [bogus]', null, 0), /Invalid route condition/);
});

test('screens: addresses map to the permission of their feature, universal pages stay open and unknown pages are closed', () => {
  assert.equal(screenPermission('/pdv'), 'pdv:view');
  assert.equal(screenPermission('/financial', '?type=EXPENSE'), 'financial.payables:view');
  assert.equal(screenPermission('/financial', '?type=INCOME'), 'financial.receivables:view');
  assert.equal(screenPermission('/financial'), 'financial:view');
  assert.equal(screenPermission('/settings', '?tab=fiscal'), 'fiscal.settings:view');
  assert.equal(screenPermission('/settings', '?tab=appearance'), null);
  assert.equal(screenPermission('/settings'), 'settings.company:view');
  assert.equal(screenPermission('/reports', '?r=dre'), 'reports.dre:view');
  assert.equal(screenPermission('/ai/finance'), 'intelligence.finance:view');
  assert.equal(screenPermission('/dashboard'), null);
  assert.equal(screenPermission('/pdv/'), 'pdv:view');
  assert.equal(screenPermission('/some-new-page'), undefined);
});

test('presets: the standard groups start from the previous role matrix and keep a clear order of authority', () => {
  assert.deepEqual(defaultPermissionsFor('ADMIN'), [], 'the Administrador holds everything through the full-access flag, not through stored grants');
  assert.equal(SYSTEM_GROUPS.ADMIN.fullAccess, true);
  const manager = new Set(defaultPermissionsFor('MANAGER'));
  for (const key of SYSTEM_GROUP_KEYS) {
    if (key === 'ADMIN' || key === 'MANAGER') continue;
    const missing = defaultPermissionsFor(key).filter(permission => !manager.has(permission));
    assert.deepEqual(missing, [], `${key} must be a subset of the Gerente so a manager outranks it`);
  }
  assert.ok(SUPERVISOR_EXTRAS.every(permission => PERMISSIONS.has(permission)));
  const waiter = new Set(defaultPermissionsFor('WAITER'));
  for (const denied of ['financial:query', 'users:query', 'finance.costs:query', 'settings.company:configure', 'fiscal.documents:query', 'orders.progress:cancel'.replace('cancel', 'cancel')] as PermissionKey[]) {
    if (denied === 'orders.progress:cancel') assert.ok(waiter.has(denied), 'legacy: a waiter could change order status');
    else assert.ok(!waiter.has(denied), `waiter must not hold ${denied}`);
  }
  const supervisor = new Set(defaultPermissionsFor('SUPERVISOR'));
  assert.ok(supervisor.has('pdv.release:approve') && supervisor.has('orders.progress:cancel'));
  assert.ok(!supervisor.has('financial:query') && !supervisor.has('finance.costs:query') && !supervisor.has('reports.overview:query'));
  const cashier = new Set(defaultPermissionsFor('CASHIER'));
  assert.ok(cashier.has('cash:create') && cashier.has('cash:finalize') && !cashier.has('cash.payments:cancel'));
  assert.ok(!new Set(defaultPermissionsFor('MANAGER')).has('access.groups:edit'), 'managing groups is the administrator\'s until delegated');
});

test('effective access: full access, group inheritance, individual grants and explicit denials follow one precedence', () => {
  const orders = 'orders:create' as PermissionKey; const reports = 'reports.sales:query' as PermissionKey; const costs = 'finance.costs:query' as PermissionKey;
  const base = group({ grants: [orders, reports] });
  assert.deepEqual(computeAccess(base, undefined, 3).list, [orders, reports].sort());
  assert.deepEqual(computeAccess(base, overrides([costs]), 3).list, [costs, orders, reports].sort(), 'an individual grant adds what the group lacks');
  assert.deepEqual(computeAccess(base, overrides([], [reports]), 3).list, [orders], 'an individual denial removes what the group grants');
  assert.deepEqual(computeAccess(base, overrides([reports], [reports]), 3).list, [orders], 'a denial beats a grant of the same permission');
  assert.deepEqual(computeAccess(group({ active: false, grants: [orders] }), overrides([costs]), 3).list, [costs], 'an inactive group gives nothing');
  assert.deepEqual(computeAccess(null, undefined, 3).list, [], 'no group, no exceptions: nothing (deny by default)');
  assert.deepEqual(computeAccess(group({ grants: ['ghost:view' as PermissionKey] }), undefined, 3).list, [], 'permissions that left the catalog are ignored');
  const admin = computeAccess(group({ fullAccess: true }), overrides([], [orders]), 3);
  assert.equal(admin.fullAccess, true); assert.ok(admin.has(orders), 'nothing can restrict the full-access group'); assert.equal(admin.permissions.size, PERMISSION_KEYS.length);
  assert.ok(!admin.has('made-up:view'));
  assert.equal(computeAccess(base, undefined, 7).version, 7);
  assert.deepEqual(explainPermission(orders, base, overrides([], [orders])), { allowed: false, source: 'USER_DENY', inherited: true });
  assert.deepEqual(explainPermission(costs, base, overrides([costs])), { allowed: true, source: 'USER_GRANT', inherited: false });
  assert.deepEqual(explainPermission(reports, base, undefined), { allowed: true, source: 'GROUP', inherited: true });
  assert.deepEqual(explainPermission(costs, base, undefined), { allowed: false, source: 'NONE', inherited: false });
  assert.deepEqual(explainPermission(costs, group({ fullAccess: true }), undefined), { allowed: true, source: 'FULL_ACCESS', inherited: true });
});

test('unit scope: own unit, selected units, other-unit reads and consolidated reports', () => {
  const units = (patch: GroupPatch) => computeAccess(group(patch), undefined, 1).units;
  const unitIdOf = (decision: ReturnType<typeof resolveUnit>) => (decision.ok ? decision.unitId : 'REFUSED');
  assert.deepEqual(resolveUnit(units({}), 'u1', null, 'POST', false), { ok: true, unitId: 'u1', widened: false });
  assert.deepEqual(resolveUnit(units({}), null, null, 'GET', false), { ok: true, unitId: null, widened: false }, 'company-wide stays company-wide');
  assert.equal(resolveUnit(units({ unitScope: 'OWN_UNIT' }), null, null, 'GET', false).ok, false, 'a group tied to the user\'s unit needs the user to have one');
  assert.deepEqual(resolveUnit(units({ unitScope: 'OWN_UNIT' }), 'u1', 'u2', 'GET', false), { ok: true, unitId: 'u1', widened: false }, 'the unit switcher cannot leave the own unit');
  const selected = units({ unitScope: 'SELECTED_UNITS', unitIds: ['u1', 'u2'] });
  assert.deepEqual(resolveUnit(selected, null, 'u2', 'POST', false), { ok: true, unitId: 'u2', widened: false });
  assert.deepEqual(resolveUnit(selected, null, null, 'POST', false), { ok: true, unitId: 'u1', widened: false }, 'defaults to the first selected unit');
  assert.equal(resolveUnit(selected, null, 'u3', 'POST', false).ok, false, 'a unit outside the selection is refused');
  assert.equal(resolveUnit(selected, 'u3', null, 'GET', false).ok, false);
  assert.deepEqual(resolveUnit(selected, 'u2', 'u1', 'GET', false), { ok: true, unitId: 'u2', widened: false }, 'a user bound to a unit stays there');
  assert.equal(resolveUnit(units({ unitScope: 'SELECTED_UNITS' }), null, null, 'GET', false).ok, false);
  const crossRead = units({ unitScope: 'OWN_UNIT', crossUnitRead: true });
  assert.deepEqual(resolveUnit(crossRead, 'u1', null, 'GET', false), { ok: true, unitId: null, widened: true }, 'reads reach every unit');
  assert.deepEqual(resolveUnit(crossRead, 'u1', null, 'POST', false), { ok: true, unitId: 'u1', widened: false }, 'writes never leave the unit');
  const consolidated = units({ unitScope: 'OWN_UNIT', consolidatedReports: true });
  assert.equal(unitIdOf(resolveUnit(consolidated, 'u1', null, 'GET', true)), null);
  assert.equal(unitIdOf(resolveUnit(consolidated, 'u1', null, 'GET', false)), 'u1', 'consolidated reports do not widen other screens');
  assert.equal(isConsolidatedPermission('reports.sales:query'), true); assert.equal(isConsolidatedPermission('network:query'), true); assert.equal(isConsolidatedPermission('orders:query'), false);
});

test('hierarchy: nobody administers a peer or a superior, and the full-access group outranks everybody', () => {
  const of = (full: boolean, keys: PermissionKey[]) => computeAccess(group({ fullAccess: full, grants: keys }), undefined, 1);
  const manager = of(false, ['orders:query', 'orders:create', 'products:query']); const cashier = of(false, ['orders:query', 'orders:create']); const peer = of(false, ['orders:query', 'orders:create', 'products:query']);
  const admin = of(true, []);
  assert.equal(outranks(manager, cashier), true);
  assert.equal(outranks(manager, peer), false, 'peers cannot edit each other');
  assert.equal(outranks(cashier, manager), false);
  assert.equal(outranks(manager, admin), false);
  assert.equal(outranks(admin, manager), true); assert.equal(outranks(admin, admin), true);
  assert.equal(outranks(manager, of(false, ['orders:query', 'reports.sales:query'])), false, 'a group with something the actor lacks is out of reach');
  assert.ok(new EffectiveAccess(false, new Set(), null, null, null, 0, { scope: 'ALL_UNITS', unitIds: [], crossUnitRead: false, consolidatedReports: false }).list.length === 0);
});

test('catalog tree: the editor receives every module with its actions, in a stable shape', () => {
  const tree = catalogTree();
  assert.deepEqual(tree.map(node => node.key), ['operation', 'stock', 'finance', 'fiscal', 'reports', 'relationship', 'intelligence', 'admin']);
  const count = (nodes: typeof tree): number => nodes.reduce((total, node) => total + (node.feature?.actions.length ?? 0) + count(node.children), 0);
  assert.equal(count(tree), PERMISSION_KEYS.length);
  assert.ok(Object.values(UserRole).includes('SUPERVISOR' as UserRole) && Object.values(UserRole).includes('STAFF' as UserRole));
  assert.ok((SYSTEM_GROUP_KEYS as readonly SystemGroupKey[]).every(key => SYSTEM_GROUPS[key].name));
});

test('broader permissions: the overall financial view also opens the filtered payables and receivables, but stronger actions are never implied', () => {
  for (const [narrow, broader] of Object.entries(BROADER)) { assert.ok(PERMISSIONS.has(narrow as PermissionKey), narrow); for (const key of broader) assert.ok(PERMISSIONS.has(key), key); }
  const overview = computeAccess(group({ grants: ['financial:query', 'financial:view'] }), undefined, 1);
  assert.equal(satisfies(overview, 'financial.payables:query'), true); assert.equal(satisfies(overview, 'financial.receivables:view'), true);
  assert.equal(decide(overview, { method: 'GET', originalUrl: '/api/v1/financial/entries?type=EXPENSE', query: { type: 'EXPENSE' } }).allowed, true);
  const payablesOnly = computeAccess(group({ grants: ['financial.payables:query'] }), undefined, 1);
  assert.equal(decide(payablesOnly, { method: 'GET', originalUrl: '/api/v1/financial/entries?type=EXPENSE', query: { type: 'EXPENSE' } }).allowed, true);
  assert.equal(decide(payablesOnly, { method: 'GET', originalUrl: '/api/v1/financial/entries?type=INCOME', query: { type: 'INCOME' } }).allowed, false, 'payables access is not receivables access');
  assert.equal(decide(payablesOnly, { method: 'GET', originalUrl: '/api/v1/financial/entries', query: {} }).allowed, false, 'and does not list every entry either');
  assert.equal(satisfies(overview, 'financial.settlement:finalize'), false); assert.equal(satisfies(overview, 'orders.progress:cancel'), false);
});

test('assignment: profile and group are resolved together, the Administrador profile belongs to the full-access group, a collaborator needs a group', () => {
  const g = (id: string, patch: Partial<AssignableGroup> = {}): AssignableGroup => ({ id, fullAccess: false, active: true, baseRole: 'STAFF', ...patch });
  const standard = new Map([['ADMIN', g('s-admin', { fullAccess: true, baseRole: 'ADMIN' })], ['MANAGER', g('s-manager', { baseRole: 'MANAGER' })], ['WAITER', g('s-waiter', { baseRole: 'WAITER' })]]);
  const custom = g('c-stock'); const supervisorOfUnit = g('c-unit', { baseRole: 'MANAGER' }); const off = g('c-off', { active: false });
  const groups = new Map<string, AssignableGroup>([...[...standard.values()].map(item => [item.id, item] as const), ['c-stock', custom], ['c-unit', supervisorOfUnit], ['c-off', off]]);
  const resolve = (input: Omit<Parameters<typeof resolveAssignment>[0], 'groups' | 'standardByRole'>) => resolveAssignment({ ...input, groups, standardByRole: standard });
  const ok = (result: ReturnType<typeof resolveAssignment>) => (result.ok ? `${result.role}/${result.groupId}` : `${result.code}`);
  assert.equal(ok(resolve({ role: 'WAITER' })), 'WAITER/s-waiter'); assert.equal(ok(resolve({ role: 'ADMIN' })), 'ADMIN/s-admin');
  assert.equal(ok(resolve({ groupId: 'c-stock' })), 'STAFF/c-stock', 'only a group: the profile follows the group\'s base profile');
  assert.equal(ok(resolve({ groupId: 'c-unit' })), 'MANAGER/c-unit'); assert.equal(ok(resolve({ groupId: 's-admin' })), 'ADMIN/s-admin');
  assert.equal(ok(resolve({ role: 'WAITER', groupId: 'c-stock' })), 'WAITER/c-stock', 'a profile and a custom group are independent');
  assert.equal(ok(resolve({ role: 'ADMIN', groupId: 'c-stock' })), 'ADMIN_GROUP_REQUIRED'); assert.equal(ok(resolve({ role: 'WAITER', groupId: 's-admin' })), 'ADMIN/s-admin', 'the full-access group makes the profile Administrador');
  assert.equal(ok(resolve({ role: 'STAFF' })), 'GROUP_REQUIRED'); assert.equal(ok(resolve({})), 'PROFILE_REQUIRED');
  assert.equal(ok(resolve({ groupId: 'nope' })), 'GROUP_NOT_FOUND'); assert.equal(ok(resolve({ groupId: 'c-off' })), 'GROUP_INACTIVE');
  const inCustom = { role: 'WAITER', group: { ...custom, systemKey: null } }; const inStandard = { role: 'WAITER', group: { ...standard.get('WAITER')!, systemKey: 'WAITER' } };
  assert.equal(ok(resolve({ current: inCustom, role: 'MANAGER' })), 'MANAGER/c-stock', 'changing only the profile of someone in a custom group keeps the group');
  assert.equal(ok(resolve({ current: inStandard, role: 'MANAGER' })), 'MANAGER/s-manager', 'someone in a standard group follows the new profile');
  assert.equal(ok(resolve({ current: inCustom, role: 'ADMIN' })), 'ADMIN/s-admin', 'promoting to Administrador moves to the Administrador group');
  assert.equal(ok(resolve({ current: inStandard, role: 'STAFF' })), 'GROUP_REQUIRED');
  assert.equal(ok(resolve({ current: inCustom, groupId: null })), 'WAITER/s-waiter', 'removing the group falls back to the standard group of the profile');
  assert.equal(ok(resolve({ current: { role: 'STAFF', group: { ...custom, systemKey: null } }, groupId: null })), 'GROUP_REQUIRED');
  assert.equal(ok(resolve({ current: inCustom })), 'WAITER/c-stock', 'nothing to change');
  assert.equal(unitScopeProblem({ unitScope: 'OWN_UNIT', unitIds: [] }, { unitId: null }) !== null, true); assert.equal(unitScopeProblem({ unitScope: 'OWN_UNIT', unitIds: [] }, { unitId: 'u1' }), null);
  assert.equal(unitScopeProblem({ unitScope: 'SELECTED_UNITS', unitIds: ['u1'] }, { unitId: 'u2' }) !== null, true); assert.equal(unitScopeProblem({ unitScope: 'SELECTED_UNITS', unitIds: ['u1'] }, { unitId: null }), null);
  assert.equal(unitScopeProblem({ unitScope: 'SELECTED_UNITS', unitIds: [] }, { unitId: null }) !== null, true); assert.equal(unitScopeProblem({ unitScope: 'ALL_UNITS', unitIds: [] }, { unitId: 'u9' }), null);
});

test('the web app copy of the screen permissions matches the catalog (regenerate with scripts/generate-access-screens.mjs when a screen or permission changes)', () => {
  const run = spawnSync('node', ['--import', 'tsx', 'scripts/generate-access-screens.mjs', '--check'], { cwd: resolvePath(__dirname, '../../../../..'), encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});
