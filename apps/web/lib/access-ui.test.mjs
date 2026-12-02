import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogTree, PERMISSION_KEYS } from '../../api/src/lib/access/catalog/index.ts';
import { READ_ACTIONS } from '../../api/src/lib/access/types.ts';
import {
  accessErrorMessage, allPermissions, checkState, coupleAssignment, createBodyOf, diffSets, effectiveSet, emptyGroupValues, filterTree, groupBaseline, historyValue, normalizeText, overridesFor, patchOf, permissionsOf, relativeTime, sameSet, setKey, setNode, setReadOnly, unmetRequirements, valuesOf,
} from './access-ui.ts';
import { ApiError } from './api.ts';

const feature = (key, label, actions, extra = {}) => ({ key: `f:${key}`, label, children: [], feature: { key, description: extra.description, requires: extra.requires ?? [], screens: [], actions: actions.map(action => ({ action, key: `${key}:${action}`, label: action === 'view' ? 'Visualizar' : action === 'cancel' ? 'Cancelar' : action })) } });
const tree = [
  { key: 'm:ops', label: 'Operação', children: [
    { key: 'menu:pdv', label: 'Vendas', children: [feature('pdv', 'PDV', ['view', 'create', 'cancel']), feature('orders', 'Pedidos', ['query', 'edit'], { requires: ['pdv:view'], description: 'Acompanhar pedidos' })] },
    { key: 'menu:tables', label: 'Mesas', children: [feature('tables', 'Mesas e comandas', ['view', 'edit'])] },
  ] },
  { key: 'm:fin', label: 'Financeiro', children: [{ key: 'menu:cash', label: 'Caixa', children: [feature('cash', 'Caixa', ['view', 'approve'])] }] },
];
const [ops, fin] = tree;
const read = ['view', 'query'];

test('permissions of a branch, in catalog order, and the tri-state of every level', () => {
  assert.deepEqual(permissionsOf(ops), ['pdv:view', 'pdv:create', 'pdv:cancel', 'orders:query', 'orders:edit', 'tables:view', 'tables:edit']);
  assert.deepEqual(allPermissions(tree).length, 9);
  assert.equal(checkState(ops, new Set()), 'none');
  assert.equal(checkState(ops, new Set(['pdv:view'])), 'some');
  assert.equal(checkState(ops.children[1], new Set(['tables:view', 'tables:edit'])), 'all');
  assert.equal(checkState(ops, new Set(permissionsOf(ops))), 'all');
  assert.equal(checkState(ops.children[0].children[0], new Set(['pdv:create'])), 'some');
});

test('permissions the editor cannot give never block a branch from being "all" and are never added', () => {
  const locked = key => key === 'pdv:cancel';
  assert.equal(checkState(ops.children[0].children[0], new Set(['pdv:view', 'pdv:create']), locked), 'all', 'the locked one is not missing');
  assert.equal(checkState(ops.children[0].children[0], new Set(['pdv:view', 'pdv:create', 'pdv:cancel']), locked), 'all', 'but a held one still counts');
  const all = setNode(new Set(), ops, true, locked);
  assert.equal(all.has('pdv:cancel'), false); assert.equal(all.has('pdv:create'), true);
  assert.equal(setNode(new Set(['pdv:cancel', 'pdv:view']), ops, false, locked).size, 0, 'turning off removes everything, locked or not');
});

test('setting a branch on/off and "somente visualização" change only that branch', () => {
  const start = new Set(['cash:approve']);
  assert.deepEqual([...setNode(start, ops, true)].sort(), ['cash:approve', ...permissionsOf(ops)].sort());
  assert.deepEqual([...setNode(new Set(['cash:view', 'pdv:view']), ops, false)], ['cash:view']);
  const only = setReadOnly(new Set(['pdv:create', 'pdv:cancel', 'orders:edit', 'cash:approve']), ops, read);
  assert.deepEqual([...only].sort(), ['cash:approve', 'orders:query', 'pdv:view', 'tables:view'], 'reads on, writes off, outside the branch untouched');
  assert.deepEqual([...setKey(new Set(['a']), 'b', true)].sort(), ['a', 'b']);
  assert.deepEqual([...setKey(new Set(['a', 'b']), 'a', false)], ['b']);
});

test('search keeps the matching branches (by menu, feature, description or action name) and their parents', () => {
  assert.equal(normalizeText('  Ação CANCELAR '), 'acao cancelar');
  assert.deepEqual(filterTree(tree, '').length, 2);
  const bySection = filterTree(tree, 'mesas');
  assert.deepEqual(bySection.map(node => node.label), ['Operação']);
  assert.deepEqual(permissionsOf(bySection[0]), ['tables:view', 'tables:edit']);
  assert.deepEqual(allPermissions(filterTree(tree, 'acompanhar')), ['orders:query', 'orders:edit'], 'description');
  assert.deepEqual(allPermissions(filterTree(tree, 'CANCELAR')), ['pdv:view', 'pdv:create', 'pdv:cancel'], 'action label, accents and case ignored');
  assert.deepEqual(allPermissions(filterTree(tree, 'financeiro')), ['cash:view', 'cash:approve'], 'a matching module keeps everything below it');
  assert.deepEqual(filterTree(tree, 'nada disso'), []);
});

test('requirements are suggestions: shown only when something of the feature is on and the required permission is off', () => {
  const orders = ops.children[0].children[1];
  assert.deepEqual(unmetRequirements(orders, new Set()), []);
  assert.deepEqual(unmetRequirements(orders, new Set(['orders:query'])), ['pdv:view']);
  assert.deepEqual(unmetRequirements(orders, new Set(['orders:query', 'pdv:view'])), []);
  assert.deepEqual(unmetRequirements(ops.children[1], new Set(['tables:view'])), []);
});

test('differences between sets, and the exceptions that turn the group\'s permissions into the wanted ones', () => {
  assert.deepEqual(diffSets(new Set(['a', 'b']), new Set(['b', 'c'])), { added: ['c'], removed: ['a'] });
  assert.equal(sameSet(new Set(['a', 'b']), new Set(['b', 'a'])), true); assert.equal(sameSet(new Set(['a']), new Set(['a', 'b'])), false);
  const rows = [
    { key: 'a', allowed: true, source: 'GROUP', inherited: true }, { key: 'b', allowed: false, source: 'USER_DENY', inherited: false }, { key: 'c', allowed: true, source: 'USER_GRANT', inherited: false },
    { key: 'd', allowed: false, source: 'NONE', inherited: false },
  ];
  assert.deepEqual([...groupBaseline(rows)].sort(), ['a', 'b'], 'a denied exception does not change what the group has; a granted one is not the group\'s');
  assert.deepEqual([...effectiveSet(rows)].sort(), ['a', 'c']);
  const keys = rows.map(row => row.key);
  assert.deepEqual(overridesFor(groupBaseline(rows), effectiveSet(rows), keys), { grants: ['c'], denies: ['b'] }, 'saving without touching anything keeps the same exceptions');
  assert.deepEqual(overridesFor(groupBaseline(rows), new Set(['a', 'b', 'd']), keys), { grants: ['d'], denies: [] }, 'turning an exception off removes it; a new extra becomes a grant');
  assert.deepEqual(overridesFor(groupBaseline(rows), new Set(['b']), keys), { grants: [], denies: ['a'] });
});

test('errors are shown in Portuguese: access API texts as they are, old English ones translated, field errors listed, missing permissions named', () => {
  assert.equal(accessErrorMessage(new ApiError('Already', 409, { code: 'GROUP_NAME_TAKEN', message: 'Já existe um grupo com este nome.' }), 'x'), 'Already');
  assert.equal(accessErrorMessage(new ApiError('Only administrators can change this account', 403, { code: 'OUTRANKED' }), 'x'), 'Você não tem autoridade para alterar esta conta: ela tem permissões iguais ou superiores às suas.');
  assert.equal(accessErrorMessage(new ApiError('Validation failed', 400, { errors: { formErrors: [], fieldErrors: { password: ['Too short'] } } }), 'x'), 'Confira os campos: password: Too short');
  assert.equal(accessErrorMessage(new ApiError('Você não pode conceder permissões que você mesmo não possui.', 403, { code: 'ESCALATION', missing: ['a:view', 'b:view'] }), 'x'), 'Você não pode conceder permissões que você mesmo não possui. Faltam: a:view, b:view');
  assert.equal(accessErrorMessage(new Error('boom'), 'fallback'), 'boom'); assert.equal(accessErrorMessage('weird', 'fallback'), 'fallback');
});

test('history values and relative times read naturally', () => {
  assert.equal(historyValue('ALLOWED'), 'Permitido'); assert.equal(historyValue('INHERITED'), 'Herdada do grupo'); assert.equal(historyValue('MANAGER'), 'Gerente'); assert.equal(historyValue(null), '—'); assert.equal(historyValue('Garçom'), 'Garçom');
  const now = Date.parse('2026-01-10T12:00:00Z');
  assert.equal(relativeTime(null, now), 'Nunca acessou'); assert.equal(relativeTime('2026-01-10T11:59:40Z', now), 'agora mesmo'); assert.equal(relativeTime('2026-01-10T11:15:00Z', now), 'há 45 min');
  assert.equal(relativeTime('2026-01-10T07:00:00Z', now), 'há 5 h'); assert.equal(relativeTime('2026-01-08T12:00:00Z', now), 'há 2 dias');
});

test('on the real catalog: every permission is reachable in the tree, read-only keeps reads only, and search finds a feature by its action', () => {
  const real = JSON.parse(JSON.stringify(catalogTree()));
  assert.deepEqual([...allPermissions(real)].sort(), [...PERMISSION_KEYS].sort(), 'the tree carries every permission of the catalog exactly once');
  assert.equal(new Set(allPermissions(real)).size, PERMISSION_KEYS.length);
  const everything = setReadOnly(new Set(), { key: 'all', label: 'all', children: real }, READ_ACTIONS);
  assert.ok(everything.size > 20 && everything.size < PERMISSION_KEYS.length);
  assert.ok([...everything].every(key => READ_ACTIONS.includes(key.split(':')[1])), 'only view/query actions');
  const found = allPermissions(filterTree(real, 'estoque'));
  assert.ok(found.length > 0 && found.length < PERMISSION_KEYS.length);
  assert.ok(allPermissions(filterTree(real, 'exceções individuais')).some(key => key.startsWith('access.assignments')));
});

const group = (extra = {}) => ({ id: 'g1', name: 'Estoquistas', description: 'Controle do estoque', color: '#2563EB', icon: '📦', systemKey: null, baseRole: 'STAFF', fullAccess: false, active: true, unitScope: 'ALL_UNITS', crossUnitRead: false, consolidatedReports: false, unitIds: [], sortOrder: 100, version: 4, userCount: 2, permissionCount: 10, createdAt: '', updatedAt: '', ...extra });

test('the group form sends only what changed, with the version it saw; nothing changed means nothing is sent', () => {
  const current = group();
  assert.deepEqual(patchOf(current, valuesOf(current)), {});
  assert.deepEqual(patchOf(current, { ...valuesOf(current), name: '  Estoque e compras ', description: '' }), { name: 'Estoque e compras', description: null, expectedVersion: 4 });
  assert.deepEqual(patchOf(current, { ...valuesOf(current), active: false, color: '#DC2626' }), { color: '#DC2626', active: false, expectedVersion: 4 });
  assert.deepEqual(patchOf(current, { ...valuesOf(current), unitScope: 'SELECTED_UNITS', unitIds: ['b', 'a', 'a'] }), { unitScope: 'SELECTED_UNITS', unitIds: ['a', 'b'], expectedVersion: 4 });
  const narrowed = group({ unitScope: 'SELECTED_UNITS', unitIds: ['a', 'b'] });
  assert.deepEqual(patchOf(narrowed, { ...valuesOf(narrowed), unitScope: 'ALL_UNITS' }), { unitScope: 'ALL_UNITS', unitIds: [], expectedVersion: 4 }, 'leaving the selected-units scope also clears the list');
  assert.deepEqual(patchOf(narrowed, { ...valuesOf(narrowed), unitIds: ['b', 'a'] }), {}, 'the order of the units does not matter');
});

test('standard and full-access groups only send what the API accepts for them', () => {
  const standard = group({ systemKey: 'CASHIER', baseRole: 'CASHIER' });
  assert.equal('baseRole' in patchOf(standard, { ...valuesOf(standard), baseRole: 'WAITER' }), false, 'a standard group keeps its profile');
  const admin = group({ systemKey: 'ADMIN', fullAccess: true, baseRole: 'ADMIN', unitScope: 'ALL_UNITS' });
  assert.deepEqual(patchOf(admin, { ...valuesOf(admin), name: 'Dono', active: false, unitScope: 'OWN_UNIT', crossUnitRead: true }), { name: 'Dono', expectedVersion: 4 }, 'no access or unit settings for the full-access group');
});

test('a new group is created from the form, blank or copying another group', () => {
  const body = createBodyOf({ ...emptyGroupValues, name: ' Compras ', description: '', unitScope: 'SELECTED_UNITS', unitIds: ['u2', 'u1'], copyFromGroupId: 'g9' });
  assert.deepEqual(body, { name: 'Compras', description: null, color: emptyGroupValues.color, icon: emptyGroupValues.icon, baseRole: 'STAFF', unitScope: 'SELECTED_UNITS', crossUnitRead: false, consolidatedReports: false, unitIds: ['u1', 'u2'], copyFromGroupId: 'g9' });
  assert.equal('copyFromGroupId' in createBodyOf({ ...emptyGroupValues, name: 'x' }), false);
  assert.deepEqual(createBodyOf({ ...emptyGroupValues, name: 'x', unitIds: ['u1'] }).unitIds, [], 'the list only counts for selected units');
});

test('choosing a group sets the profile, choosing a profile moves to its standard group, custom groups keep their own profile', () => {
  const groups = [
    { id: 's-admin', systemKey: 'ADMIN', baseRole: 'ADMIN', fullAccess: true }, { id: 's-manager', systemKey: 'MANAGER', baseRole: 'MANAGER', fullAccess: false }, { id: 's-waiter', systemKey: 'WAITER', baseRole: 'WAITER', fullAccess: false },
    { id: 'c-stock', systemKey: null, baseRole: 'STAFF', fullAccess: false },
  ];
  const waiter = { role: 'WAITER', groupId: 's-waiter' };
  assert.deepEqual(coupleAssignment(groups, waiter, { groupId: 's-manager' }), { role: 'MANAGER', groupId: 's-manager' }, 'a standard group brings its profile');
  assert.deepEqual(coupleAssignment(groups, waiter, { groupId: 'c-stock' }), { role: 'STAFF', groupId: 'c-stock' }, 'a custom group brings its base profile');
  assert.deepEqual(coupleAssignment(groups, waiter, { groupId: 's-admin' }), { role: 'ADMIN', groupId: 's-admin' });
  assert.deepEqual(coupleAssignment(groups, waiter, { role: 'MANAGER' }), { role: 'MANAGER', groupId: 's-manager' }, 'in a standard group the group follows the profile');
  assert.deepEqual(coupleAssignment(groups, { role: 'STAFF', groupId: 'c-stock' }, { role: 'WAITER' }), { role: 'WAITER', groupId: 'c-stock' }, 'in a custom group the profile is independent');
  assert.deepEqual(coupleAssignment(groups, { role: 'STAFF', groupId: 'c-stock' }, { role: 'ADMIN' }), { role: 'ADMIN', groupId: 's-admin' }, 'Administrador goes with its group');
  assert.deepEqual(coupleAssignment(groups, { role: 'ADMIN', groupId: 's-admin' }, { role: 'WAITER' }), { role: 'WAITER', groupId: 's-waiter' }, 'and leaving it goes back to the standard group');
  assert.deepEqual(coupleAssignment(groups, waiter, { role: 'STAFF' }), { role: 'STAFF', groupId: '' }, 'a profile without a standard group asks for a custom group');
  assert.deepEqual(coupleAssignment(groups, waiter, {}), waiter);
});
