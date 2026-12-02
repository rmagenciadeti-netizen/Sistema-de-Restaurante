import test from 'node:test';
import assert from 'node:assert/strict';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createWorld, sfx, startApi } from '../lib/access/test-fixtures';
import { PERMISSION_KEYS } from '../lib/access/catalog';
import { defaultPermissionsFor, SYSTEM_GROUPS } from '../lib/access/presets';
import { SYSTEM_GROUP_KEYS } from '../lib/access/types';

// Groups, profiles, user assignment, safe deletion, history and tenant isolation of the access engine.
// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Own file/process: own API rate-limit budget. Fictitious data only.
const enabled = process.env.RUN_DB_TESTS === '1';
const sorted = (values: string[]) => [...values].sort();

test('access groups: standard groups, custom groups, assignment, safe deletion, history and restaurant isolation', { skip: !enabled, timeout: 300_000 }, async t => {
  const api = await startApi(); const { call } = api;
  const A = await createWorld('Grupos A'); const B = await createWorld('Grupos B');
  t.after(async () => { await api.close(); await A.cleanup(); await B.cleanup(); await prisma.$disconnect(); });
  // Users that exist "from before the access engine": a role and no group.
  const admin = await A.user('Admin', UserRole.ADMIN); const manager = await A.user('Gerente', UserRole.MANAGER); const waiter = await A.user('Garcom', UserRole.WAITER); const cashier = await A.user('Caixa', UserRole.CASHIER);
  const adminB = await B.user('Admin B', UserRole.ADMIN);
  const id = (name: string, groups: any[]) => groups.find(group => group.name === name)!.id as string;
  const groupsOf = async (token: string) => (await call('GET', '/access/groups', token)).body.items as any[];
  const newUser = (token: string, extra: Record<string, unknown>) => call('POST', '/users', token, { name: `Pessoa ${sfx()}`, email: `${sfx()}@test.local`, password: 'long-enough-pass', ...extra });

  await t.test('the nine standard groups are created on first use, link every existing user and change nobody\'s access', async () => {
    assert.equal(await prisma.permissionGroup.count({ where: { tenantId: A.tenant.id } }), 0, 'a restaurant that predates the engine starts without groups');
    const first = await call('GET', '/access/groups', admin.token);
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.items.map((group: any) => group.name), ['Administrador', 'Gerente', 'Supervisor', 'Caixa', 'Garçom', 'Cozinha', 'Entregador', 'Financeiro', 'Suporte']);
    assert.deepEqual(first.body.items.map((group: any) => group.systemKey), [...SYSTEM_GROUP_KEYS]);
    const byKey = (key: string) => first.body.items.find((group: any) => group.systemKey === key);
    assert.equal(byKey('ADMIN').fullAccess, true); assert.equal(byKey('ADMIN').permissionCount, PERMISSION_KEYS.length); assert.equal(byKey('ADMIN').editable, false);
    for (const key of SYSTEM_GROUP_KEYS) if (key !== 'ADMIN') assert.equal(byKey(key).permissionCount, defaultPermissionsFor(key).length, `${key} starts with the previous role matrix`);
    for (const key of ['ADMIN', 'MANAGER', 'CASHIER', 'WAITER']) assert.equal(byKey(key).userCount, 1, key);
    for (const key of ['SUPERVISOR', 'KITCHEN', 'DELIVERY', 'FINANCE', 'SUPPORT']) assert.equal(byKey(key).userCount, 0, key);
    const rows = await prisma.user.findMany({ where: { id: { in: [admin.id, manager.id, waiter.id, cashier.id] } }, select: { role: true, permissionGroup: { select: { systemKey: true } } } });
    assert.ok(rows.every(row => row.permissionGroup?.systemKey === row.role), 'each legacy user joined the standard group of their role');
    assert.equal(first.headers.get('x-access-version'), String(first.body.accessVersion));
    assert.ok(first.body.accessVersion >= 1);
    assert.equal(await prisma.permissionDefinition.count({ where: { deprecated: false } }), PERMISSION_KEYS.length, 'the permission register mirrors the catalog');
    await call('GET', '/access/groups', admin.token);
    assert.equal(await prisma.permissionGroup.count({ where: { tenantId: A.tenant.id } }), 9, 'running it again creates nothing');
    assert.equal(first.body.items.find((group: any) => group.systemKey === 'ADMIN').systemKey, SYSTEM_GROUPS.ADMIN.key);
  });

  await t.test('creating groups at the same time (first requests of a new restaurant) never duplicates the standard groups', async () => {
    const C = await createWorld('Corrida'); t.after(() => C.cleanup());
    const owner = await C.user('Dono', UserRole.ADMIN); await C.user('G', UserRole.MANAGER); await C.user('W', UserRole.WAITER);
    const replies = await Promise.all(Array.from({ length: 6 }, () => call('GET', '/access/groups', owner.token)));
    assert.deepEqual(replies.map(reply => reply.status), [200, 200, 200, 200, 200, 200]);
    assert.equal(await prisma.permissionGroup.count({ where: { tenantId: C.tenant.id } }), 9);
    assert.equal(await prisma.user.count({ where: { tenantId: C.tenant.id, permissionGroupId: null } }), 0);
  });

  const groups = await groupsOf(admin.token);
  const standard = { admin: id('Administrador', groups), manager: id('Gerente', groups), waiter: id('Garçom', groups), cashier: id('Caixa', groups), kitchen: id('Cozinha', groups) };
  let stock: any;

  await t.test('custom groups: create, validate, name uniqueness, no limit, edit, optimistic lock', async () => {
    const created = await call('POST', '/access/groups', admin.token, { name: 'Estoquista', description: 'Cuida do estoque', color: '#112233', icon: '📦', permissions: ['inventory:view', 'inventory:query', 'inventory.movements:query'] });
    assert.equal(created.status, 201); stock = created.body;
    assert.deepEqual(sorted(stock.permissions), ['inventory.movements:query', 'inventory:query', 'inventory:view']);
    assert.equal(stock.fullAccess, false); assert.equal(stock.active, true); assert.equal(stock.systemKey, null); assert.equal(stock.baseRole, 'STAFF'); assert.equal(stock.userCount, 0); assert.equal(stock.version, 1);
    assert.equal(stock.editable, true);
    assert.equal((await call('POST', '/access/groups', admin.token, { name: 'ESTOQUISTA' })).status, 409, 'names are unique ignoring case');
    assert.equal((await call('POST', '/access/groups', admin.token, { name: 'garçom' })).body.code, 'GROUP_NAME_TAKEN', 'also against the standard groups');
    assert.equal((await call('POST', '/access/groups', admin.token, { name: 'x' })).status, 400);
    assert.equal((await call('POST', '/access/groups', admin.token, { name: 'Com erro', permissions: ['foo:view'] })).status, 400, 'unknown permission');
    assert.equal((await call('POST', '/access/groups', admin.token, { name: 'Cor ruim', color: 'red' })).status, 400);
    assert.equal((await call('POST', '/access/groups', admin.token, { name: 'Perfil admin', baseRole: 'ADMIN' })).status, 400, 'the Administrador profile belongs to the Administrador group alone');
    assert.equal((await call('POST', '/access/groups', admin.token, { name: 'Unidades', unitScope: 'SELECTED_UNITS' })).body.code, 'UNITS_REQUIRED');
    assert.equal((await call('POST', '/access/groups', admin.token, { name: 'Unidade de fora', unitScope: 'SELECTED_UNITS', unitIds: [B.units[0].id] })).body.code, 'UNIT_NOT_FOUND', 'only the restaurant\'s own units');
    for (let index = 0; index < 25; index++) assert.equal((await call('POST', '/access/groups', admin.token, { name: `Grupo livre ${index}` })).status, 201);
    assert.ok((await groupsOf(admin.token)).length >= 9 + 1 + 25, 'there is no limit on the number of groups');

    const edited = await call('PATCH', `/access/groups/${stock.id}`, admin.token, { name: 'Estoque e compras', description: 'Estoque, compras e fornecedores', color: '#AA5500', expectedVersion: 1 });
    assert.equal(edited.status, 200); assert.equal(edited.body.name, 'Estoque e compras'); assert.equal(edited.body.version, 2);
    const stale = await call('PATCH', `/access/groups/${stock.id}`, admin.token, { name: 'Outro nome', expectedVersion: 1 });
    assert.equal(stale.status, 409); assert.equal(stale.body.code, 'GROUP_CHANGED'); assert.equal(stale.body.version, 2, 'two administrators cannot silently overwrite each other');
    const replaced = await call('PUT', `/access/groups/${stock.id}/permissions`, admin.token, { permissions: ['inventory:view', 'inventory:query', 'purchasing.suppliers:view', 'purchasing.suppliers:query', 'purchasing.orders:query'], expectedVersion: 2 });
    assert.equal(replaced.status, 200); assert.deepEqual({ added: replaced.body.added, removed: replaced.body.removed }, { added: 3, removed: 1 });
    assert.equal(replaced.body.group.version, 3); assert.equal(replaced.body.group.permissions.length, 5);
    assert.equal((await call('PUT', `/access/groups/${stock.id}/permissions`, admin.token, { permissions: [], expectedVersion: 2 })).status, 409, 'a stale editor cannot overwrite the permissions either');
    assert.equal((await call('PUT', `/access/groups/${stock.id}/permissions`, admin.token, { permissions: ['nope:view'] })).status, 400);
    const before = (await call('GET', '/access/groups', admin.token)).body.accessVersion;
    await call('PUT', `/access/groups/${stock.id}/permissions`, admin.token, { permissions: ['inventory:view'] });
    assert.ok((await call('GET', '/access/groups', admin.token)).body.accessVersion > before, 'every change moves the permission version of the restaurant');
    await call('PUT', `/access/groups/${stock.id}/permissions`, admin.token, { permissions: ['inventory:view', 'inventory:query', 'purchasing.suppliers:view', 'purchasing.suppliers:query', 'purchasing.orders:query'] });
  });

  await t.test('duplicate, copy from another group, restore the standard configuration; the Administrador group cannot be reduced', async () => {
    const copy = await call('POST', `/access/groups/${stock.id}/duplicate`, admin.token);
    assert.equal(copy.status, 201); assert.equal(copy.body.name, 'Estoque e compras (cópia)'); assert.deepEqual(sorted(copy.body.permissions), sorted(stock.permissions.length ? (await call('GET', `/access/groups/${stock.id}`, admin.token)).body.permissions : []));
    assert.equal((await call('POST', `/access/groups/${stock.id}/duplicate`, admin.token)).body.name, 'Estoque e compras (cópia 2)');
    assert.equal((await call('POST', `/access/groups/${stock.id}/duplicate`, admin.token, { name: 'Compras' })).body.name, 'Compras');
    const adminCopy = await call('POST', `/access/groups/${standard.admin}/duplicate`, admin.token, { name: 'Quase administrador' });
    assert.equal(adminCopy.body.fullAccess, false, 'a copy of the Administrador group is an ordinary group'); assert.equal(adminCopy.body.permissions.length, PERMISSION_KEYS.length); assert.equal(adminCopy.body.baseRole, 'STAFF');
    const copied = await call('POST', `/access/groups/${copy.body.id}/copy-from`, admin.token, { sourceGroupId: standard.waiter });
    assert.equal(copied.status, 200); assert.deepEqual(sorted(copied.body.group.permissions), sorted(defaultPermissionsFor('WAITER')));

    const detail = (await call('GET', `/access/groups/${standard.waiter}`, admin.token)).body;
    assert.deepEqual(sorted(detail.defaultPermissions), sorted(defaultPermissionsFor('WAITER')));
    await call('PUT', `/access/groups/${standard.waiter}/permissions`, admin.token, { permissions: [...detail.permissions, 'financial:query', 'financial:view'] });
    assert.ok((await call('GET', `/access/groups/${standard.waiter}`, admin.token)).body.permissions.includes('financial:query'), 'standard groups are editable');
    const restored = await call('POST', `/access/groups/${standard.waiter}/restore-defaults`, admin.token);
    assert.equal(restored.status, 200); assert.deepEqual(sorted(restored.body.group.permissions), sorted(defaultPermissionsFor('WAITER')));
    assert.equal((await call('POST', `/access/groups/${stock.id}/restore-defaults`, admin.token)).body.code, 'NOT_A_STANDARD_GROUP');

    const locked = await call('GET', `/access/groups/${standard.admin}`, admin.token);
    assert.equal(locked.body.permissions.length, PERMISSION_KEYS.length); assert.equal(locked.body.editable, false);
    assert.equal((await call('PUT', `/access/groups/${standard.admin}/permissions`, admin.token, { permissions: ['orders:query'] })).body.code, 'FULL_ACCESS_LOCKED');
    for (const patch of [{ active: false }, { unitScope: 'OWN_UNIT' }, { crossUnitRead: true }]) assert.equal((await call('PATCH', `/access/groups/${standard.admin}`, admin.token, patch)).body.code, 'FULL_ACCESS_LOCKED', JSON.stringify(patch));
    assert.equal((await call('POST', `/access/groups/${standard.admin}/restore-defaults`, admin.token)).body.code, 'FULL_ACCESS_LOCKED');
    assert.equal((await call('DELETE', `/access/groups/${standard.admin}`, admin.token)).body.code, 'SYSTEM_GROUP');
    assert.equal((await call('PATCH', `/access/groups/${standard.admin}`, admin.token, { description: 'Donos e sócios' })).status, 200, 'the description is still editable');
  });

  await t.test('assigning users: profile and group are chosen together and always agree', async () => {
    const byProfile = await newUser(admin.token, { role: 'WAITER' });
    assert.equal(byProfile.status, 201); assert.equal(byProfile.body.permissionGroup.name, 'Garçom'); assert.equal(byProfile.body.role, 'WAITER');
    const byGroup = await newUser(admin.token, { permissionGroupId: stock.id });
    assert.equal(byGroup.status, 201); assert.equal(byGroup.body.role, 'STAFF', 'the profile follows the group\'s base profile'); assert.equal(byGroup.body.permissionGroup.name, 'Estoque e compras');
    const both = await newUser(admin.token, { role: 'WAITER', permissionGroupId: stock.id });
    assert.equal(both.body.role, 'WAITER'); assert.equal(both.body.permissionGroup.id, stock.id, 'a profile and a custom group can differ: the group decides the access');
    const owner = await newUser(admin.token, { role: 'ADMIN' }); assert.equal(owner.body.permissionGroup.name, 'Administrador');
    const viaGroup = await newUser(admin.token, { permissionGroupId: standard.admin }); assert.equal(viaGroup.body.role, 'ADMIN');
    assert.equal((await newUser(admin.token, { role: 'STAFF' })).body.code, 'GROUP_REQUIRED', 'a collaborator needs a group');
    assert.equal((await newUser(admin.token, { role: 'ADMIN', permissionGroupId: stock.id })).body.code, 'ADMIN_GROUP_REQUIRED');
    assert.equal((await newUser(admin.token, {})).body.code, 'PROFILE_REQUIRED');
    assert.equal((await newUser(admin.token, { permissionGroupId: (await groupsOf(adminB.token))[0].id })).body.code, 'GROUP_NOT_FOUND', 'another restaurant\'s group cannot be used');
    const scoped = await call('POST', '/access/groups', admin.token, { name: 'Só a unidade', unitScope: 'OWN_UNIT' });
    assert.equal((await newUser(admin.token, { permissionGroupId: scoped.body.id })).body.code, 'GROUP_UNIT_CONFLICT', 'the group needs a unit and the user has none');
    assert.equal((await newUser(admin.token, { permissionGroupId: scoped.body.id, unitId: A.units[0].id })).status, 201);

    const moved = await call('PATCH', `/users/${byProfile.body.id}`, admin.token, { permissionGroupId: stock.id });
    assert.equal(moved.status, 200); assert.equal(moved.body.permissionGroup.id, stock.id); assert.equal(moved.body.role, 'STAFF');
    const reprofiled = await call('PATCH', `/users/${byGroup.body.id}`, admin.token, { role: 'KITCHEN' });
    assert.equal(reprofiled.body.permissionGroup.id, stock.id, 'changing only the profile of someone in a custom group keeps the group'); assert.equal(reprofiled.body.role, 'KITCHEN');
    const standardMove = await call('PATCH', `/users/${both.body.id}`, admin.token, { permissionGroupId: standard.cashier });
    assert.equal(standardMove.body.role, 'CASHIER');
    const followed = await call('PATCH', `/users/${standardMove.body.id}`, admin.token, { role: 'KITCHEN' });
    assert.equal(followed.body.permissionGroup.name, 'Cozinha', 'someone in a standard group follows the new profile');
    assert.equal((await call('PATCH', `/users/${followed.body.id}`, admin.token, { role: 'STAFF' })).body.code, 'GROUP_REQUIRED');
    assert.equal((await call('PATCH', `/users/${followed.body.id}`, admin.token, { permissionGroupId: null })).body.permissionGroup.name, 'Cozinha', 'without a group the standard group of the profile applies');
    assert.equal((await call('PATCH', `/users/${waiter.id}`, admin.token, { permissionGroupId: stock.id, unitId: A.units[1].id })).status, 200);

    const list = await call('GET', '/users', admin.token);
    assert.ok(list.body.items.every((user: any) => 'permissionGroup' in user && 'lastAccessAt' in user && 'overrideCount' in user && 'createdAt' in user));
    assert.ok((await call('GET', `/users?groupId=${stock.id}`, admin.token)).body.items.every((user: any) => user.permissionGroupId === stock.id));
    assert.ok((await call('GET', `/users?search=${encodeURIComponent(byGroup.body.email.slice(0, 8))}`, admin.token)).body.items.some((user: any) => user.id === byGroup.body.id));
    assert.equal((await call('GET', `/users/${byGroup.body.id}`, admin.token)).body.id, byGroup.body.id);
    assert.equal((await call('GET', `/users/${byGroup.body.id}`, adminB.token)).status, 404);
    const members = await call('GET', `/access/groups/${stock.id}/users`, admin.token);
    assert.ok(members.body.items.some((user: any) => user.id === waiter.id) && members.body.total === members.body.items.length);
    await call('PATCH', `/users/${waiter.id}`, admin.token, { permissionGroupId: standard.waiter, unitId: null });
  });

  await t.test('last access is recorded, deactivating an account blocks it at once, deleting protects the records', async () => {
    const person = (await newUser(admin.token, { role: 'WAITER' })).body;
    const personToken = A.tokenOf({ id: person.id, role: person.role });
    assert.equal(person.lastAccessAt, null);
    assert.equal((await call('GET', '/auth/me', personToken)).status, 200);
    for (let attempt = 0; attempt < 20 && !(await prisma.user.findUnique({ where: { id: person.id }, select: { lastAccessAt: true } }))?.lastAccessAt; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok((await prisma.user.findUniqueOrThrow({ where: { id: person.id }, select: { lastAccessAt: true } })).lastAccessAt, 'the last access is stored');
    assert.equal((await call('PATCH', `/users/${person.id}`, admin.token, { status: 'INACTIVE' })).status, 200);
    assert.equal((await call('GET', '/auth/me', personToken)).status, 401, 'a deactivated account is blocked on its very next request');
    assert.equal((await call('PATCH', `/users/${person.id}`, admin.token, { status: 'ACTIVE' })).status, 200);
    assert.equal((await call('GET', '/auth/me', personToken)).status, 200);
    assert.equal((await call('DELETE', `/users/${admin.id}`, admin.token)).body.code, 'SELF_CHANGE');
    await prisma.order.create({ data: { tenantId: A.tenant.id, unitId: A.units[0].id, code: `H${sfx()}`, status: 'COMPLETED', subtotal: 10, total: 10, createdByUserId: person.id } });
    assert.equal((await call('DELETE', `/users/${person.id}`, admin.token)).body.code, 'USER_HAS_RECORDS', 'accounts with history are deactivated, not deleted');
    const disposable = (await newUser(admin.token, { role: 'WAITER' })).body;
    assert.equal((await call('DELETE', `/users/${disposable.id}`, admin.token)).status, 204);
    assert.equal((await call('GET', `/users/${disposable.id}`, admin.token)).status, 404);
    assert.equal((await call('DELETE', `/users/${disposable.id}`, adminB.token)).status, 404);
  });

  await t.test('safe deletion: users must be transferred first, the destination is validated, standard groups stay', async () => {
    const group = (await call('POST', '/access/groups', admin.token, { name: 'Atendente', permissions: ['orders:query'] })).body;
    const [one, two] = [(await newUser(admin.token, { permissionGroupId: group.id })).body, (await newUser(admin.token, { permissionGroupId: group.id })).body];
    const blocked = await call('DELETE', `/access/groups/${group.id}`, admin.token);
    assert.equal(blocked.status, 409); assert.equal(blocked.body.code, 'GROUP_HAS_USERS'); assert.equal(blocked.body.users, 2);
    assert.equal((await call('DELETE', `/access/groups/${group.id}?transferToGroupId=${group.id}`, admin.token)).body.code, 'TRANSFER_SAME_GROUP');
    assert.equal((await call('DELETE', `/access/groups/${group.id}?transferToGroupId=${(await groupsOf(adminB.token))[0].id}`, admin.token)).body.code, 'GROUP_NOT_FOUND', 'another restaurant\'s group is no destination');
    const inactive = (await call('POST', '/access/groups', admin.token, { name: 'Desativado' })).body;
    assert.equal((await call('PATCH', `/access/groups/${inactive.id}`, admin.token, { active: false })).body.active, false);
    assert.equal((await call('DELETE', `/access/groups/${group.id}?transferToGroupId=${inactive.id}`, admin.token)).body.code, 'GROUP_INACTIVE');
    assert.equal((await call('DELETE', `/access/groups/${standard.waiter}?transferToGroupId=${standard.cashier}`, admin.token)).body.code, 'SYSTEM_GROUP');
    const done = await call('DELETE', `/access/groups/${group.id}?transferToGroupId=${standard.waiter}`, admin.token);
    assert.equal(done.status, 200); assert.deepEqual(done.body, { deleted: true, transferred: 2 });
    assert.equal((await call('GET', `/access/groups/${group.id}`, admin.token)).status, 404);
    for (const user of [one, two]) { const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { permissionGroupId: true, role: true } }); assert.deepEqual(row, { permissionGroupId: standard.waiter, role: 'WAITER' }); }
    const empty = (await call('POST', '/access/groups', admin.token, { name: 'Vazio' })).body;
    assert.deepEqual((await call('DELETE', `/access/groups/${empty.id}`, admin.token)).body, { deleted: true, transferred: 0 }, 'an unused group goes without a destination');

    const auditor = (await call('POST', '/access/groups', admin.token, { name: 'Auditor', permissions: ['audit:view', 'audit:query'] })).body; const auditUser = (await newUser(admin.token, { permissionGroupId: auditor.id })).body;
    assert.equal((await call('PATCH', `/access/groups/${auditor.id}`, admin.token, { active: false })).body.code, 'GROUP_HAS_USERS', 'deactivating needs a destination too');
    assert.equal((await call('PATCH', `/access/groups/${auditor.id}`, admin.token, { active: false, transferToGroupId: standard.cashier })).body.active, false);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: auditUser.id } })).permissionGroupId, standard.cashier);
    assert.equal((await newUser(admin.token, { permissionGroupId: auditor.id })).body.code, 'GROUP_INACTIVE', 'nobody can be put into a deactivated group');
    assert.equal((await call('PATCH', `/access/groups/${auditor.id}`, admin.token, { active: true })).body.active, true);

    // A user whose group was never stored follows the standard group of the profile: deactivating that group moves them as well.
    const legacy = await A.user('Caixa legado', UserRole.CASHIER);
    const cashierGroup = (await groupsOf(admin.token)).find(item => item.systemKey === 'CASHIER');
    assert.ok(cashierGroup.userCount >= 1 && (await prisma.user.findUniqueOrThrow({ where: { id: legacy.id } })).permissionGroupId === null);
    assert.equal((await call('PATCH', `/access/groups/${standard.cashier}`, admin.token, { active: false })).body.code, 'GROUP_HAS_USERS');
    assert.equal((await call('PATCH', `/access/groups/${standard.cashier}`, admin.token, { active: false, transferToGroupId: standard.waiter })).status, 200);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: legacy.id } })).permissionGroupId, standard.waiter);
    assert.equal((await call('PATCH', `/access/groups/${standard.cashier}`, admin.token, { active: true })).body.active, true);
  });

  await t.test('history and audit record who changed what, from which value to which, and nobody can edit or erase them', async () => {
    const all = await call('GET', '/access/history?pageSize=100', admin.token);
    assert.equal(all.status, 200); assert.ok(all.body.total > 40);
    const granted = await call('GET', '/access/history?action=GROUP_PERMISSION_GRANTED&permissionKey=purchasing.orders:query', admin.token);
    const row = granted.body.items[0];
    assert.ok(row, 'a permission added to a group is listed');
    assert.deepEqual({ actor: row.actorName, actorId: row.actorUserId, type: row.targetType, from: row.previousValue, to: row.newValue }, { actor: 'Admin', actorId: admin.id, type: 'GROUP', from: 'DENIED', to: 'ALLOWED' });
    assert.match(row.permissionLabel, /Pedidos de compra — Consultar/); assert.ok(row.source && row.createdAt && row.targetName);
    const revoked = (await call('GET', '/access/history?action=GROUP_PERMISSION_REVOKED&permissionKey=inventory.movements:query', admin.token)).body;
    assert.ok(revoked.total >= 1 && revoked.items.every((item: any) => item.previousValue === 'ALLOWED' && item.newValue === 'DENIED'), 'who took an access away');
    const users = (await call('GET', '/access/history?targetType=USER&pageSize=100', admin.token)).body.items;
    assert.ok(users.some((item: any) => item.action === 'USER_GROUP_CHANGED' && item.previousValue && item.newValue) && users.some((item: any) => item.action === 'USER_DELETED'));
    assert.ok((await call('GET', `/access/history?actorUserId=${admin.id}`, admin.token)).body.total > 0 && (await call('GET', `/access/history?actorUserId=${manager.id}`, admin.token)).body.total === 0);
    const page1 = (await call('GET', '/access/history?pageSize=5&page=1', admin.token)).body; const page2 = (await call('GET', '/access/history?pageSize=5&page=2', admin.token)).body;
    assert.equal(page1.items.length, 5); assert.ok(page1.items.every((item: any) => !page2.items.some((other: any) => other.id === item.id)));
    assert.deepEqual(page1.items.map((item: any) => item.createdAt), [...page1.items.map((item: any) => item.createdAt)].sort().reverse(), 'newest first');
    assert.equal((await call('GET', `/access/history?from=${new Date(Date.now() + 86_400_000).toISOString()}`, admin.token)).body.total, 0);
    assert.equal((await call('GET', '/access/history?permissionKey=nope', admin.token)).status, 400);
    assert.equal((await call('GET', `/access/history?from=${new Date().toISOString()}&to=${new Date(0).toISOString()}`, admin.token)).status, 400);
    assert.ok(await prisma.auditLog.count({ where: { tenantId: A.tenant.id, action: { in: ['PERMISSION_GROUP_UPDATED', 'PERMISSION_GROUP_DELETED', 'USER_ACCESS_CHANGED', 'USER_ACCESS_GRANTED'] } } }) >= 4, 'the general audit trail gets a summary of each change');
    for (const [method, path] of [['DELETE', '/access/history'], ['PUT', '/access/history'], ['POST', '/access/history'], ['PATCH', `/access/history/${row.id}`], ['DELETE', `/access/history/${row.id}`]] as const) {
      assert.equal((await call(method, path, admin.token, method === 'DELETE' ? undefined : {})).status, 404, `${method} ${path}: the history has no way to be altered`);
    }
    assert.ok(await prisma.permissionChangeLog.findUnique({ where: { id: row.id } }), 'and the row is still there');
    assert.equal((await call('GET', '/access/history', waiter.token)).status, 403);
    assert.equal((await call('GET', '/access/history', adminB.token)).body.total, 0, 'another restaurant\'s history is invisible');
    const unitManager = await A.user('Gerente da unidade', UserRole.MANAGER, { unitId: A.units[0].id });
    assert.equal((await call('GET', '/access/history', unitManager.token)).body.code, 'TENANT_WIDE_REQUIRED', 'a unit-bound user does not read the restaurant-wide history');
  });

  await t.test('restaurant isolation: another restaurant\'s groups, users and exceptions are unreachable by every route', async () => {
    const own = await groupsOf(adminB.token);
    assert.equal(own.length, 9); assert.ok(own.every(group => !groups.some(other => other.id === group.id)));
    for (const [method, path, body] of [
      ['GET', `/access/groups/${stock.id}`], ['PATCH', `/access/groups/${stock.id}`, { name: 'Invadido' }], ['DELETE', `/access/groups/${stock.id}`], ['PUT', `/access/groups/${stock.id}/permissions`, { permissions: [] }],
      ['POST', `/access/groups/${stock.id}/duplicate`, {}], ['POST', `/access/groups/${stock.id}/restore-defaults`, {}], ['GET', `/access/groups/${stock.id}/users`],
      ['POST', `/access/groups/${own[1].id}/copy-from`, { sourceGroupId: stock.id }], ['GET', `/access/users/${waiter.id}/permissions`], ['PUT', `/access/users/${waiter.id}/overrides`, { grants: ['orders:query'], denies: [] }],
      ['DELETE', `/access/users/${waiter.id}/overrides`], ['POST', `/access/users/${waiter.id}/revoke-sessions`], ['PATCH', `/users/${waiter.id}`, { name: 'Invadido' }], ['DELETE', `/users/${waiter.id}`],
    ] as const) assert.equal((await call(method, path, adminB.token, body)).status, 404, `${method} ${path}`);
    assert.equal((await call('POST', '/users', adminB.token, { name: 'Intruso', email: `${sfx()}@test.local`, password: 'long-enough-pass', permissionGroupId: stock.id })).status, 400);
    assert.equal(await prisma.permissionGroup.count({ where: { id: stock.id, name: 'Estoque e compras' } }), 1, 'nothing of restaurant A changed');
    assert.ok(own.every(group => group.userCount <= 1));
  });
});
