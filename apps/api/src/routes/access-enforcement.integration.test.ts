import test from 'node:test';
import assert from 'node:assert/strict';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createWorld, sfx, startApi } from '../lib/access/test-fixtures';
import type { Reply, TestUser } from '../lib/access/test-fixtures';
import { PERMISSIONS, PERMISSION_KEYS } from '../lib/access/catalog';
import { matchRule } from '../lib/access/policy';
import { defaultPermissionsFor } from '../lib/access/presets';
import { CATCH_ALL, INLINE_LEGACY, NEW_ROUTES, isRestaurantUserRoute, walkRoutes } from '../lib/access/route-walk';
import type { WalkedRoute } from '../lib/access/route-walk';
import { LEGACY_ROLE_BY_LETTER } from '../lib/access/types';

// Real enforcement of the access engine through the API: what each group, profile and individual exception allows or refuses, by every route, for every legacy role,
// across units and restaurants, on sessions that are already open, and who may change whom. Needs a migrated PostgreSQL database (RUN_DB_TESTS=1).
// Own file/process: own API rate-limit budget. Fictitious data only.
const enabled = process.env.RUN_DB_TESTS === '1';
const UUID = '00000000-0000-4000-8000-000000000001';
const fill = (pattern: string) => pattern.replace(/:(\w+)/g, (_match, name: string) => (/id$/i.test(name) ? UUID : 'x'));
const engineDenied = (reply: Reply) => reply.status === 403 && ['PERMISSION_DENIED', 'ROUTE_NOT_AUTHORIZED', 'MODULE_FORBIDDEN'].includes(reply.body?.code);
const sorted = (values: string[]) => [...values].sort();
const moduleKeys = (module: string) => PERMISSION_KEYS.filter(key => PERMISSIONS.get(key)!.moduleKey === module);

test('access enforcement: legacy compatibility, deny by default, exceptions, live sessions, units, restaurants and hierarchy', { skip: !enabled, timeout: 900_000 }, async t => {
  const api = await startApi(); const { call } = api;
  const A = await createWorld('Aplic A'); const B = await createWorld('Aplic B', { units: 1 });
  t.after(async () => { await api.close(); await A.cleanup(); await B.cleanup(); await prisma.$disconnect(); });
  const admin = await A.user('Admin', UserRole.ADMIN); const adminB = await B.user('Admin B', UserRole.ADMIN);
  const routes = walkRoutes(api.app).filter(isRestaurantUserRoute);
  const groupId = async (name: string) => ((await call('GET', '/access/groups', admin.token)).body.items as any[]).find(group => group.name === name).id as string;
  const createGroup = async (name: string, permissions: string[], extra: Record<string, unknown> = {}) => { const reply = await call('POST', '/access/groups', admin.token, { name, permissions, ...extra }); assert.equal(reply.status, 201, JSON.stringify(reply.body)); return reply.body; };

  await t.test('compatibility: every endpoint answers each legacy role exactly as the role matrix did before the engine (users that predate groups)', async () => {
    assert.ok(routes.length > 350);
    const people: Record<string, TestUser> = Object.fromEntries(await Promise.all(Object.entries(LEGACY_ROLE_BY_LETTER).map(async ([letter, role]) => [letter, await A.user(`Legado ${role}`, role as UserRole)] as const)));
    const problems: string[] = []; let sent = 0;
    for (const route of routes) {
      const rule = matchRule({ method: route.method, path: fill(route.pattern) });
      for (const [letter, person] of Object.entries(people)) {
        const allowed = CATCH_ALL.has(route.key) ? letter === 'A' : NEW_ROUTES.test(route.key) ? Boolean(rule?.permission && PERMISSIONS.get(rule.permission)!.legacy.includes(letter)) : (INLINE_LEGACY[route.key] ?? route.letters ?? 'AMCWKDFS').includes(letter);
        if (allowed && route.method !== 'GET') continue; // never fire a write that is expected to go through
        const reply = await call(route.method, fill(route.pattern), person.token, route.method === 'GET' ? undefined : {}); sent++;
        if (engineDenied(reply) === allowed) problems.push(`${LEGACY_ROLE_BY_LETTER[letter as keyof typeof LEGACY_ROLE_BY_LETTER]} ${route.key} -> ${reply.status} ${reply.body?.code ?? ''} (expected ${allowed ? 'allowed' : 'denied'})`);
      }
    }
    assert.ok(sent > 1500, `sent ${sent} requests`);
    assert.deepEqual(problems, []);
  });

  await t.test('deny by default: a group without permissions reaches nothing but the universal routes, whatever the role label says', async () => {
    const empty = await createGroup('Sem acesso', []);
    const nobody = await A.user('Ninguem', UserRole.STAFF, { permissionGroupId: empty.id });
    const forged = await A.user('Administrador so no nome', UserRole.ADMIN, { permissionGroupId: empty.id });
    const problems: string[] = [];
    for (const route of routes) {
      const universal = matchRule({ method: route.method, path: fill(route.pattern) })?.permission === null;
      if (universal && route.method !== 'GET') continue;
      for (const person of [nobody, forged]) {
        const reply = await call(route.method, fill(route.pattern), person.token, route.method === 'GET' ? undefined : {});
        if (engineDenied(reply) === universal) problems.push(`${person.role} ${route.key} -> ${reply.status} ${reply.body?.code ?? ''}`);
      }
    }
    assert.deepEqual(problems, []);
    const universalGet = await call('GET', '/auth/me', nobody.token);
    assert.equal(universalGet.status, 200); assert.deepEqual(universalGet.body.user.access.permissions, []); assert.equal(universalGet.body.user.access.fullAccess, false);
    assert.equal((await call('GET', '/orders', forged.token)).body.code, 'PERMISSION_DENIED');
    assert.equal((await call('GET', '/access/groups', forged.token)).status, 403, 'an "ADMIN" role without the Administrador group governs nothing');
  });

  await t.test('the access follows the group, not the role label, in both directions', async () => {
    const reader = await createGroup('Somente pedidos', ['orders:query']);
    const staff = await A.user('Colaborador', UserRole.STAFF, { permissionGroupId: reader.id });
    assert.equal((await call('GET', '/orders', staff.token)).status, 200);
    assert.equal(engineDenied(await call('GET', '/orders/sellers', staff.token)), true, 'only what the group lists');
    assert.equal(engineDenied(await call('POST', '/orders', staff.token, {})), true);
    const managerCopy = await call('POST', `/access/groups/${await groupId('Gerente')}/duplicate`, admin.token, { name: 'Gerente de unidade' });
    const waiterManager = await A.user('Garcom gerente', UserRole.WAITER, { permissionGroupId: managerCopy.body.id });
    for (const path of ['/users', '/financial/summary', '/reports/overview', '/audit']) assert.equal((await call('GET', path, waiterManager.token)).status, 200, `a waiter profile in a manager-like group opens ${path}`);
    const waiter = await A.user('Garcom comum', UserRole.WAITER);
    for (const path of ['/users', '/financial/summary', '/reports/overview', '/audit']) assert.equal(engineDenied(await call('GET', path, waiter.token)), true, path);
  });

  await t.test('individual exceptions: grant what the group lacks, take away what it gives, deny wins, restore the inherited access', async () => {
    const waiter = await A.user('Garcom excecoes', UserRole.WAITER); const other = await A.user('Garcom sem excecoes', UserRole.WAITER);
    const read = async (token: string, path: string) => call('GET', path, token);
    assert.equal(engineDenied(await read(waiter.token, '/reports/x/sales')), true); assert.equal((await read(waiter.token, '/orders')).status, 200);
    const effective = (await call('GET', `/access/users/${waiter.id}/permissions`, admin.token)).body;
    const find = (key: string) => effective.permissions.find((item: any) => item.key === key);
    assert.deepEqual({ allowed: find('orders:query').allowed, source: find('orders:query').source, inherited: find('orders:query').inherited }, { allowed: true, source: 'GROUP', inherited: true });
    assert.deepEqual({ allowed: find('reports.sales:query').allowed, source: find('reports.sales:query').source }, { allowed: false, source: 'NONE' });
    assert.equal(effective.group.name, 'Garçom'); assert.equal(effective.fullAccess, false); assert.equal(effective.editable, true); assert.deepEqual(effective.overrides, []);

    const set = await call('PUT', `/access/users/${waiter.id}/overrides`, admin.token, { grants: ['reports.sales:view', 'reports.sales:query'], denies: ['orders:query'], reason: 'Cobre o gerente nas sextas' });
    assert.deepEqual({ status: set.status, changed: set.body.changed }, { status: 200, changed: 3 });
    assert.equal((await read(waiter.token, '/reports/x/sales')).status, 200, 'the grant works on the very next request, with the same token');
    assert.equal(engineDenied(await read(waiter.token, '/orders')), true, 'the denial removes what the group grants');
    assert.equal((await read(other.token, '/orders')).status, 200, 'and changes nobody else in the group');
    assert.equal(engineDenied(await read(other.token, '/reports/x/sales')), true);
    const after = (await call('GET', `/access/users/${waiter.id}/permissions`, admin.token)).body;
    assert.deepEqual(after.permissions.filter((item: any) => item.source.startsWith('USER_')).map((item: any) => `${item.key}:${item.source}:${item.inherited}`).sort(), ['orders:query:USER_DENY:true', 'reports.sales:query:USER_GRANT:false', 'reports.sales:view:USER_GRANT:false']);
    assert.equal(after.overrides.length, 3); assert.ok(after.overrides.every((item: any) => item.createdBy === 'Admin') && after.overrides.some((item: any) => item.reason === 'Cobre o gerente nas sextas'));
    assert.equal((await call('GET', '/users', admin.token)).body.items.find((user: any) => user.id === waiter.id).overrideCount, 3);
    assert.equal((await call('PUT', `/access/users/${waiter.id}/overrides`, admin.token, { grants: ['orders:query'], denies: ['orders:query'] })).body.code, 'CONFLICTING_OVERRIDE', 'a permission cannot be granted and denied at once');
    assert.equal((await call('PUT', `/access/users/${waiter.id}/overrides`, admin.token, { grants: ['foo:bar'], denies: [] })).status, 400);
    assert.equal((await call('PUT', `/access/users/${waiter.id}/overrides`, admin.token, { grants: [], denies: ['reports.sales:query'] })).body.changed, 3, 'the set is replaced: one grant turned into a denial, the rest dropped');
    assert.equal(engineDenied(await read(waiter.token, '/reports/x/sales')), true);
    const restored = await call('DELETE', `/access/users/${waiter.id}/overrides`, admin.token);
    assert.deepEqual(restored.body, { restored: 1 });
    assert.equal((await read(waiter.token, '/orders')).status, 200, 'restoring returns to what the group gives');
    assert.deepEqual((await call('GET', `/access/users/${waiter.id}/permissions`, admin.token)).body.overrides, []);
    const history = (await call('GET', `/access/history?targetType=USER&targetId=${waiter.id}&pageSize=100`, admin.token)).body.items;
    assert.ok(['USER_PERMISSION_GRANTED', 'USER_PERMISSION_DENIED', 'USER_PERMISSION_RESET'].every(action => history.some((item: any) => item.action === action)), 'who gave or took each access is on record');
    assert.ok(history.some((item: any) => item.permissionKey === 'orders:query' && item.previousValue === 'INHERITED' && item.newValue === 'DENY'));
    const admin2 = await A.user('Outro admin', UserRole.ADMIN);
    assert.equal((await call('PUT', `/access/users/${admin2.id}/overrides`, admin.token, { grants: [], denies: ['orders:query'] })).body.code, 'ADMIN_PROTECTED', 'the full-access group takes no exceptions');
    assert.equal((await call('PUT', `/access/users/${admin.id}/overrides`, admin.token, { grants: [], denies: [] })).body.code, 'SELF_CHANGE');
    assert.equal((await call('PUT', `/access/users/${waiter.id}/overrides`, adminB.token, { grants: [], denies: [] })).status, 404);
  });

  await t.test('modules: granting a module opens exactly its routes, revoking closes them; the license still gates every restaurant', async () => {
    const stock = await createGroup('Estoque inteiro', moduleKeys('stock'));
    const person = await A.user('Estoquista', UserRole.STAFF, { permissionGroupId: stock.id });
    for (const path of ['/inventory/ingredients', '/products', '/purchasing/suppliers', '/carriers']) assert.equal((await call('GET', path, person.token)).status, 200, path);
    for (const path of ['/financial/summary', '/orders', '/reports/overview', '/users', '/cash/sessions']) assert.equal(engineDenied(await call('GET', path, person.token)), true, path);
    await call('PUT', `/access/groups/${stock.id}/permissions`, admin.token, { permissions: moduleKeys('stock').filter(key => !key.startsWith('inventory')) });
    assert.equal(engineDenied(await call('GET', '/inventory/ingredients', person.token)), true, 'blocking part of a module blocks just that part');
    assert.equal((await call('GET', '/products', person.token)).status, 200);
    await call('PUT', `/access/groups/${stock.id}/permissions`, admin.token, { permissions: [] });
    assert.equal(engineDenied(await call('GET', '/products', person.token)), true, 'unchecking everything closes the module at once');

    const C = await createWorld('Licenca', { units: 1 }); t.after(() => C.cleanup());
    await prisma.tenantLicense.create({ data: { tenantId: C.tenant.id, status: 'ACTIVE' } });
    await prisma.tenantModule.create({ data: { tenantId: C.tenant.id, moduleKey: 'pos' } });
    const owner = await C.user('Dono', UserRole.ADMIN);
    assert.equal((await call('GET', '/reports/overview', owner.token)).body.message, 'Module not included in the license: reports', 'not even the Administrador group passes a module the restaurant did not contract');
    assert.equal((await call('GET', '/orders', owner.token)).status, 200);
    await prisma.tenantModule.create({ data: { tenantId: C.tenant.id, moduleKey: 'reports' } });
    assert.equal((await call('GET', '/reports/overview', owner.token)).status, 200, 'license and permission together');
    const waiter = await C.user('Garcom', UserRole.WAITER);
    assert.equal(engineDenied(await call('GET', '/reports/overview', waiter.token)), true, 'a contracted module still needs the permission');
  });

  await t.test('sessions that are already open: a change applies on the very next request, from any server, and revoked sessions end', async () => {
    const waiterGroup = await groupId('Garçom'); const defaults = defaultPermissionsFor('WAITER');
    const person = await A.user('Atendente ao vivo', UserRole.WAITER);
    const first = await call('GET', '/orders', person.token); assert.equal(first.status, 200);
    const v1 = Number(first.headers.get('x-access-version')); assert.ok(v1 >= 1);
    await call('PUT', `/access/groups/${waiterGroup}/permissions`, admin.token, { permissions: defaults.filter(key => !key.startsWith('orders:')) });
    const denied = await call('GET', '/orders', person.token);
    assert.equal(denied.body.code, 'PERMISSION_DENIED'); assert.equal(denied.body.permission, 'orders:query');
    assert.ok(Number(denied.headers.get('x-access-version')) > v1, 'the permission version is announced on every answer, even a refusal');
    assert.equal(engineDenied(await call('POST', '/orders', person.token, { channel: 'POS', items: [{ productId: UUID, quantity: 1 }] })), true, 'a screen that was already open cannot keep operating');
    const menu = (await call('GET', '/auth/me', person.token)).body.user.access;
    assert.ok(!menu.permissions.includes('orders:query') && menu.version > v1, 'the menus learn it from /auth/me');
    await call('PUT', `/access/groups/${waiterGroup}/permissions`, admin.token, { permissions: defaults });
    assert.equal((await call('GET', '/orders', person.token)).status, 200);

    // Another API instance changes the rules directly in the database and moves the restaurant's version: this instance must follow without waiting.
    await prisma.userPermissionOverride.create({ data: { tenantId: A.tenant.id, userId: person.id, permissionKey: 'orders:query', effect: 'DENY' } });
    await prisma.tenant.update({ where: { id: A.tenant.id }, data: { accessVersion: { increment: 1 } } });
    assert.equal(engineDenied(await call('GET', '/orders', person.token)), true, 'the cached rules are dropped as soon as the version moves');
    await prisma.userPermissionOverride.deleteMany({ where: { userId: person.id } });
    await prisma.tenant.update({ where: { id: A.tenant.id }, data: { accessVersion: { increment: 1 } } });
    assert.equal((await call('GET', '/orders', person.token)).status, 200);

    const target = await A.user('Sessao encerrada', UserRole.CASHIER);
    assert.equal((await call('GET', '/auth/me', target.token)).status, 200);
    assert.equal((await call('POST', `/access/users/${target.id}/revoke-sessions`, admin.token)).status, 200);
    assert.equal((await call('GET', '/auth/me', target.token)).status, 401, 'the old token is dead: the user must sign in again');
    assert.ok((await call('GET', `/access/history?action=USER_SESSIONS_REVOKED&targetId=${target.id}`, admin.token)).body.total === 1);
    const moved = await A.user('Mudou de grupo', UserRole.WAITER);
    assert.equal((await call('GET', '/orders', moved.token)).status, 200);
    await call('PATCH', `/users/${moved.id}`, admin.token, { permissionGroupId: (await createGroup('So relatorios', ['reports.central:view'])).id });
    assert.equal(engineDenied(await call('GET', '/orders', moved.token)), true, 'a new group applies at once');
  });

  await t.test('units: own unit, selected units, reading other units and consolidated reports are decided on the server', async () => {
    const [u1, u2] = A.units;
    const mk = (unitId: string, total: number) => prisma.order.create({ data: { tenantId: A.tenant.id, unitId, code: `UN${sfx()}`, status: 'OPEN', subtotal: total, total } });
    const [o1, o2] = [await mk(u1.id, 100), await mk(u2.id, 50)];
    const unitsOf = (reply: Reply) => [...new Set((reply.body.items as any[]).map(order => order.unitId))];
    const reports = async (token: string, headers: Record<string, string> = {}) => Number((await call('GET', '/reports/overview', token, undefined, headers)).body.totals.total);

    const own = await createGroup('Somente a unidade', ['orders:query', 'reports.overview:query'], { unitScope: 'OWN_UNIT' });
    const bound = await A.user('Da unidade 1', UserRole.STAFF, { permissionGroupId: own.id, unitId: u1.id });
    assert.deepEqual(unitsOf(await call('GET', '/orders', bound.token)), [u1.id]);
    assert.deepEqual(unitsOf(await call('GET', '/orders', bound.token, undefined, { 'x-unit-id': u2.id })), [u1.id], 'the unit switcher cannot leave the own unit');
    assert.equal(await reports(bound.token), 100);
    assert.deepEqual((await call('GET', '/units', bound.token)).body.items.map((unit: any) => unit.id), [u1.id], 'other units\' names stay private');
    const homeless = await A.user('Sem unidade', UserRole.STAFF, { permissionGroupId: own.id });
    assert.equal((await call('GET', '/orders', homeless.token)).body.code, 'UNIT_NOT_ALLOWED', 'a group tied to the own unit needs the user to have one');

    const picked = await createGroup('Duas unidades', ['orders:query', 'orders:create'], { unitScope: 'SELECTED_UNITS', unitIds: [u1.id, u2.id] });
    const roamer = await A.user('Supervisor de unidades', UserRole.STAFF, { permissionGroupId: picked.id });
    assert.deepEqual(unitsOf(await call('GET', '/orders', roamer.token, undefined, { 'x-unit-id': u2.id })), [u2.id]);
    assert.deepEqual(unitsOf(await call('GET', '/orders', roamer.token, undefined, { 'x-unit-id': u1.id })), [u1.id]);
    assert.equal((await call('GET', '/orders', roamer.token)).status, 200, 'without a choice it works in one of the selected units, never in all of them');
    assert.equal((await call('GET', '/orders', roamer.token)).body.items.every((order: any) => [u1.id, u2.id].includes(order.unitId)), true);
    const third = await prisma.unit.create({ data: { tenantId: A.tenant.id, name: 'Unidade 3' } });
    assert.equal((await call('GET', '/orders', roamer.token, undefined, { 'x-unit-id': third.id })).body.code, 'UNIT_NOT_ALLOWED');
    assert.equal((await call('GET', '/orders', roamer.token, undefined, { 'x-unit-id': B.units[0].id })).body.code, 'UNIT_NOT_ALLOWED', 'another restaurant\'s unit never works');
    assert.equal((await call('GET', '/orders', roamer.token, undefined, { 'x-unit-id': 'not-a-uuid' })).status, 200, 'a malformed header is ignored, not trusted');
    assert.deepEqual(sorted((await call('GET', '/units', roamer.token)).body.items.map((unit: any) => unit.id)), sorted([u1.id, u2.id]));
    const bad = await A.user('Fora da selecao', UserRole.STAFF, { permissionGroupId: picked.id, unitId: third.id });
    assert.equal((await call('GET', '/orders', bad.token)).body.code, 'UNIT_NOT_ALLOWED');
    assert.equal((await call('PATCH', `/access/groups/${picked.id}`, admin.token, { unitIds: [u1.id] })).body.code, 'GROUP_UNIT_CONFLICT', 'a member bound to a unit outside the selection blocks the change');
    await prisma.user.update({ where: { id: bad.id }, data: { unitId: u2.id } });
    assert.equal((await call('PATCH', `/access/groups/${picked.id}`, admin.token, { unitIds: [u1.id] })).body.code, 'GROUP_UNIT_CONFLICT', 'narrowing a group cannot strand a member bound to a unit that leaves it');
    assert.equal((await call('PATCH', `/access/groups/${picked.id}`, admin.token, { unitIds: [u2.id] })).status, 200, 'but narrowing to units that still fit every member is fine');
    assert.equal((await call('GET', '/orders', roamer.token)).body.items.every((order: any) => order.unitId === u2.id), true, 'an unbound member now works in the remaining unit');
    assert.equal((await call('GET', '/orders', roamer.token, undefined, { 'x-unit-id': u1.id })).body.code, 'UNIT_NOT_ALLOWED');
    assert.equal((await call('PATCH', `/access/groups/${picked.id}`, admin.token, { unitIds: [B.units[0].id] })).body.code, 'UNIT_NOT_FOUND');

    const reader = await createGroup('Le outras unidades', ['orders:query', 'orders:create'], { unitScope: 'OWN_UNIT', crossUnitRead: true });
    const peer = await A.user('Leitor', UserRole.STAFF, { permissionGroupId: reader.id, unitId: u1.id });
    assert.deepEqual(sorted(unitsOf(await call('GET', '/orders', peer.token)) as string[]), sorted([u1.id, u2.id]), 'reading reaches the other units');
    assert.deepEqual(sorted((await call('GET', '/units', peer.token)).body.items.map((unit: any) => unit.id)), sorted(A.units.concat(third).map(unit => unit.id)));
    assert.equal((await call('POST', '/orders', peer.token, { channel: 'POS', unitId: u2.id, items: [{ productId: UUID, quantity: 1 }] })).body.message, 'Unit access denied', 'but writing stays in the own unit');

    const boss = await createGroup('Relatorios consolidados', ['reports.overview:query'], { unitScope: 'OWN_UNIT', consolidatedReports: true });
    const consolidated = await A.user('Analista', UserRole.STAFF, { permissionGroupId: boss.id, unitId: u1.id });
    assert.equal(await reports(consolidated.token), 150, 'consolidated reports sum every unit');
    assert.equal((await call('GET', '/orders', consolidated.token)).status, 403, 'and widen nothing else');
    await call('PATCH', `/access/groups/${boss.id}`, admin.token, { consolidatedReports: false });
    assert.equal(await reports(consolidated.token), 100);
    const noUnitFilterUser = await A.user('Todas as unidades', UserRole.MANAGER);
    assert.deepEqual(sorted(unitsOf(await call('GET', '/orders', noUnitFilterUser.token)) as string[]), sorted([u1.id, u2.id]), 'a company-wide user keeps seeing the whole restaurant');
    await prisma.order.deleteMany({ where: { id: { in: [o1.id, o2.id] } } });
  });

  await t.test('restaurants: nothing of another restaurant is reachable, whatever the token claims', async () => {
    await prisma.order.create({ data: { tenantId: A.tenant.id, unitId: A.units[0].id, code: `AA${sfx()}`, status: 'OPEN', subtotal: 5, total: 5 } });
    const mineB = await prisma.order.create({ data: { tenantId: B.tenant.id, unitId: B.units[0].id, code: `BB${sfx()}`, status: 'OPEN', subtotal: 7, total: 7 } });
    const everything = await createGroup('Quase tudo', PERMISSION_KEYS.filter(key => !key.startsWith('access.')));
    const strong = await B.user('Forte', UserRole.STAFF); // B's own full-permission group cannot be borrowed from A
    const groupsB = (await call('GET', '/access/groups', adminB.token)).body.items as any[];
    await call('PATCH', `/users/${strong.id}`, adminB.token, { permissionGroupId: groupsB.find(group => group.name === 'Gerente').id });
    const forged = B.tokenOf({ id: strong.id, role: UserRole.ADMIN, unitId: A.units[0].id });
    const orders = await call('GET', '/orders', forged, undefined, { 'x-unit-id': A.units[0].id });
    assert.equal(orders.status, 200); assert.deepEqual((orders.body.items as any[]).map(order => order.id), [mineB.id], 'the data of the user\'s own restaurant only');
    assert.equal((await call('GET', '/auth/me', forged)).body.user.tenantId, B.tenant.id);
    assert.equal(engineDenied(await call('POST', '/access/groups', forged, { name: 'Tomada de poder' })), true, 'claims in the token do not make anybody an administrator');
    assert.equal((await call('PATCH', `/users/${strong.id}`, adminB.token, { permissionGroupId: everything.id })).body.code, 'GROUP_NOT_FOUND');
    assert.equal(await prisma.user.count({ where: { id: strong.id, permissionGroupId: everything.id } }), 0);
    assert.equal((await call('POST', '/access/groups', adminB.token, { name: 'Unidades alheias', unitScope: 'SELECTED_UNITS', unitIds: [A.units[0].id] })).body.code, 'UNIT_NOT_FOUND');
  });

  await t.test('hierarchy: nobody gives what they lack or changes a peer or a superior; the Administrador group stays protected', async () => {
    const E = await createWorld('Hierarquia', { units: 1 }); t.after(() => E.cleanup());
    const boss = await E.user('Dono', UserRole.ADMIN); const boss2 = await E.user('Dono dois', UserRole.ADMIN); const manager = await E.user('Gerente', UserRole.MANAGER); const peer = await E.user('Gerente dois', UserRole.MANAGER);
    const waiter = await E.user('Garcom', UserRole.WAITER); const cashier = await E.user('Caixa', UserRole.CASHIER);
    const groups = (await call('GET', '/access/groups', boss.token)).body.items as any[]; const gid = (name: string) => groups.find(group => group.name === name).id as string;
    const gerente = (await call('GET', `/access/groups/${gid('Gerente')}`, boss.token)).body;
    assert.equal((await call('POST', '/access/groups', manager.token, { name: 'Sem delegacao' })).body.code, 'PERMISSION_DENIED', 'by default only the administrator manages groups');
    await call('PUT', `/access/groups/${gid('Gerente')}/permissions`, boss.token, { permissions: [...gerente.permissions, 'access.groups:register', 'access.groups:edit', 'access.groups:delete', 'access.assignments:edit', 'access.assignments:manage'] });
    const secret = (await call('POST', '/access/groups', boss.token, { name: 'Segredos', permissions: ['settings.security:configure', 'orders:query'] })).body;

    const night = await call('POST', '/access/groups', manager.token, { name: 'Turno da noite', permissions: defaultPermissionsFor('CASHIER').slice(0, 12) });
    assert.equal(night.status, 201, 'a delegated manager can create a group within their own authority');
    const greedy = await call('POST', '/access/groups', manager.token, { name: 'Ambicioso', permissions: ['orders:query', 'settings.security:configure'] });
    assert.equal(greedy.body.code, 'ESCALATION'); assert.deepEqual(greedy.body.missing, ['settings.security:configure']);
    assert.equal((await call('POST', `/access/groups/${secret.id}/duplicate`, manager.token)).body.code, 'ESCALATION', 'copying a group is giving its permissions');
    assert.equal((await call('PUT', `/access/groups/${gid('Caixa')}/permissions`, manager.token, { permissions: defaultPermissionsFor('CASHIER').slice(0, 20) })).status, 200, 'a group below the manager is theirs to edit');
    assert.equal((await call('PUT', `/access/groups/${gid('Caixa')}/permissions`, manager.token, { permissions: [...defaultPermissionsFor('CASHIER'), 'settings.security:configure'] })).body.code, 'ESCALATION');
    for (const target of [gid('Gerente'), secret.id]) assert.equal((await call('PUT', `/access/groups/${target}/permissions`, manager.token, { permissions: [] })).body.code, 'OUTRANKED', 'a peer or a stronger group is off limits');
    assert.ok([403, 409].includes((await call('PUT', `/access/groups/${gid('Administrador')}/permissions`, manager.token, { permissions: [] })).status));
    for (const [method, path, body] of [['PATCH', `/access/groups/${gid('Gerente')}`, { name: 'Dono' }], ['PATCH', `/access/groups/${secret.id}`, { active: false }], ['DELETE', `/access/groups/${secret.id}`], ['POST', `/access/groups/${gid('Gerente')}/restore-defaults`, {}], ['POST', `/access/groups/${gid('Caixa')}/copy-from`, { sourceGroupId: secret.id }]] as const) {
      const reply = await call(method, path, manager.token, body); assert.ok(reply.status === 403 || reply.status === 409, `${method} ${path} -> ${reply.status}`);
    }
    assert.equal((await call('PATCH', `/access/groups/${gid('Administrador')}`, manager.token, { name: 'Mudado' })).body.code, 'OUTRANKED');
    assert.equal((await prisma.permissionGroup.findUniqueOrThrow({ where: { id: gid('Administrador') } })).name, 'Administrador');
    assert.equal((await prisma.permissionGroup.findUniqueOrThrow({ where: { id: secret.id } })).active, true);

    const make = (token: string, extra: Record<string, unknown>) => call('POST', '/users', token, { name: `Pessoa ${sfx()}`, email: `${sfx()}@test.local`, password: 'long-enough-pass', ...extra });
    for (const extra of [{ permissionGroupId: gid('Administrador') }, { role: 'ADMIN' }, { permissionGroupId: gid('Gerente') }, { permissionGroupId: secret.id }]) assert.equal((await make(manager.token, extra)).status, 403, JSON.stringify(extra));
    assert.equal((await make(manager.token, { permissionGroupId: night.body.id })).status, 201);
    assert.equal((await make(manager.token, { role: 'CASHIER' })).status, 201);
    assert.equal((await call('PATCH', `/users/${waiter.id}`, manager.token, { permissionGroupId: secret.id })).status, 403);
    assert.equal((await call('PATCH', `/users/${waiter.id}`, manager.token, { permissionGroupId: night.body.id })).status, 200);
    assert.equal((await call('PATCH', `/users/${cashier.id}`, manager.token, { role: 'MANAGER' })).status, 403, 'no promotion beyond one\'s own level');
    for (const victim of [boss, boss2, peer]) {
      assert.equal((await call('PATCH', `/users/${victim.id}`, manager.token, { status: 'INACTIVE' })).status, 403, `deactivate ${victim.role}`);
      assert.equal((await call('DELETE', `/users/${victim.id}`, manager.token)).status, 403, `delete ${victim.role}`);
      assert.equal((await call('POST', `/access/users/${victim.id}/revoke-sessions`, manager.token)).status, 403, `end sessions of ${victim.role}`);
      assert.equal((await call('PUT', `/access/users/${victim.id}/overrides`, manager.token, { grants: [], denies: ['orders:query'] })).status, 403, `exceptions for ${victim.role}`);
    }
    for (const [method, path, body] of [['PATCH', `/users/${manager.id}`, { permissionGroupId: night.body.id }], ['PATCH', `/users/${manager.id}`, { role: 'CASHIER' }], ['PATCH', `/users/${manager.id}`, { status: 'INACTIVE' }], ['PUT', `/access/users/${manager.id}/overrides`, { grants: [], denies: ['orders:query'] }]] as const) {
      assert.equal((await call(method, path, manager.token, body)).status, 409, `${method} ${path}: nobody changes their own access`);
    }
    assert.equal((await call('DELETE', `/users/${manager.id}`, manager.token)).status, 403, 'deleting users is not delegated to the manager at all');
    assert.equal((await call('PUT', `/access/users/${waiter.id}/overrides`, manager.token, { grants: ['cash:create'], denies: [] })).status, 200, 'an exception within the manager\'s own authority');
    assert.equal((await call('PUT', `/access/users/${waiter.id}/overrides`, manager.token, { grants: ['settings.security:configure'], denies: [] })).body.code, 'ESCALATION', 'an individual exception cannot exceed the authority of who grants it');
    assert.equal((await call('DELETE', `/access/groups/${night.body.id}?transferToGroupId=${gid('Gerente')}`, manager.token)).body.code, 'ESCALATION', 'users cannot be moved up into a group the manager does not outrank');
    assert.equal((await call('DELETE', `/access/groups/${night.body.id}?transferToGroupId=${gid('Caixa')}`, manager.token)).status, 200);

    // Even a group holding every permission of the catalog is not the Administrador group.
    const nearly = (await call('POST', `/access/groups/${gid('Administrador')}/duplicate`, boss.token, { name: 'Todas as permissoes' })).body;
    const nearlyAdmin = await E.user('Quase admin', UserRole.STAFF, { permissionGroupId: nearly.id });
    assert.equal((await call('GET', '/access/groups', nearlyAdmin.token)).status, 200);
    for (const [method, path, body] of [['PATCH', `/users/${boss.id}`, { status: 'INACTIVE' }], ['DELETE', `/users/${boss.id}`], ['PATCH', `/access/groups/${gid('Administrador')}`, { description: 'x' }], ['PUT', `/access/users/${boss.id}/overrides`, { grants: [], denies: ['orders:query'] }]] as const) {
      assert.equal((await call(method, path, nearlyAdmin.token, body)).status, 403, `${method} ${path}: only the full-access group can touch an administrator`);
    }
    assert.equal((await call('PUT', `/access/users/${boss2.id}/overrides`, boss.token, { grants: [], denies: [] })).body.code, 'ADMIN_PROTECTED');
    assert.equal((await call('PATCH', `/users/${boss.id}`, boss.token, { permissionGroupId: gid('Gerente') })).status, 409);
    assert.equal((await call('PUT', `/access/groups/${gid('Administrador')}/permissions`, boss.token, { permissions: [] })).body.code, 'FULL_ACCESS_LOCKED');
    assert.equal((await call('PATCH', `/users/${boss2.id}`, boss.token, { permissionGroupId: gid('Gerente') })).status, 200, 'an administrator can demote another administrator while one remains');
    assert.equal((await call('PATCH', `/users/${boss2.id}`, boss.token, { permissionGroupId: gid('Administrador') })).status, 200);
  });

  await t.test('the restaurant is never left without an active administrator, even when two administrators act on each other at the same moment', async () => {
    const D = await createWorld('Corrida de admins', { units: 1 }); t.after(() => D.cleanup());
    const one = await D.user('Admin um', UserRole.ADMIN); const two = await D.user('Admin dois', UserRole.ADMIN);
    const groupsD = (await call('GET', '/access/groups', one.token)).body.items as any[];
    const [r1, r2] = await Promise.all([call('PATCH', `/users/${two.id}`, one.token, { status: 'INACTIVE' }), call('PATCH', `/users/${one.id}`, two.token, { status: 'INACTIVE' })]);
    assert.equal([r1, r2].filter(reply => reply.status === 200).length, 1, `exactly one wins: ${r1.status}/${r2.status}`);
    assert.ok([r1, r2].filter(reply => reply.status !== 200).every(reply => reply.status === 409 || reply.status === 401));
    assert.equal(await prisma.user.count({ where: { tenantId: D.tenant.id, status: 'ACTIVE', permissionGroup: { fullAccess: true } } }), 1);
    const survivor = r1.status === 200 ? one : two; const gone = survivor === one ? two : one;
    assert.equal((await call('PATCH', `/users/${gone.id}`, survivor.token, { status: 'ACTIVE' })).status, 200);
    const [d1, d2] = await Promise.all([call('DELETE', `/users/${gone.id}`, survivor.token), call('DELETE', `/users/${survivor.id}`, gone.token)]);
    assert.equal([d1, d2].filter(reply => reply.status === 204).length, 1, `${d1.status}/${d2.status}`);
    assert.equal(await prisma.user.count({ where: { tenantId: D.tenant.id, status: 'ACTIVE', permissionGroup: { fullAccess: true } } }), 1);
    assert.ok(groupsD.length === 9);
  });

  await t.test('/auth/me tells the web app what the user may do, and the administrator is recognized without a list', async () => {
    const waiter = await A.user('Garcom do menu', UserRole.WAITER);
    const me = (await call('GET', '/auth/me', waiter.token)).body.user;
    assert.equal(me.access.fullAccess, false); assert.deepEqual(sorted(me.access.permissions), sorted(defaultPermissionsFor('WAITER')));
    assert.deepEqual({ name: me.access.group.name, systemKey: me.access.group.systemKey }, { name: 'Garçom', systemKey: 'WAITER' }); assert.equal(me.access.units.scope, 'ALL_UNITS'); assert.ok(me.access.version >= 1);
    const boss = (await call('GET', '/auth/me', admin.token)).body.user.access;
    assert.deepEqual({ full: boss.fullAccess, list: boss.permissions, group: boss.group.name }, { full: true, list: [], group: 'Administrador' });
    assert.equal((await call('GET', '/auth/me', undefined)).status, 401);
  });
});
