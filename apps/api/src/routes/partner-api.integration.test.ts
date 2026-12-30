import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1), like the other *.integration tests.
const enabled = process.env.RUN_DB_TESTS === '1';

test('partner API, mobile manager panel, franchise royalties', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'i'.repeat(32);
  process.env[['MFA', 'ENCRYPTION', 'KEY'].join('_')] = Buffer.alloc(32, 2).toString('base64');
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, headers: response.headers, body: (response.status === 204 ? null : await response.json().catch(() => null)) as any };
  };
  const id = randomBytes(4).toString('hex');
  const makeTenant = async (label: string) => {
    const tenant = await prisma.tenant.create({ data: { name: `${label} ${id}`, slug: `${label}-${id}`, status: 'ACTIVE' } });
    const user = (role: UserRole) => prisma.user.create({ data: { tenantId: tenant.id, name: `${role}${label}`, email: `${role}-${label}-${id}@test.local`, passwordHash: 'x', role } });
    return { tenant, user };
  };
  const A = await makeTenant('papi'); const B = await makeTenant('papiother');
  const adminUser = await A.user(UserRole.ADMIN); const waiterUser = await A.user(UserRole.WAITER); const otherAdminUser = await B.user(UserRole.ADMIN);
  const tokenOf = (user: { id: string }, tenantId: string, role: UserRole) => signAccessToken({ userId: user.id, tenantId, unitId: null, role });
  const admin = tokenOf(adminUser, A.tenant.id, UserRole.ADMIN); const waiter = tokenOf(waiterUser, A.tenant.id, UserRole.WAITER); const otherAdmin = tokenOf(otherAdminUser, B.tenant.id, UserRole.ADMIN);
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.apiRequestLog.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.apiCredential.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.order.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.product.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.unit.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.$disconnect();
  });

  const productA = await prisma.product.create({ data: { tenantId: A.tenant.id, name: `Prato Parceiro ${id}`, price: 42.5 } });
  const productB = await prisma.product.create({ data: { tenantId: B.tenant.id, name: `Prato Outro ${id}`, price: 99 } });

  let credentialId = '';
  let apiKey = '';
  let rotatedKey = '';

  await t.test('credentials: authz, validation, creation and no secret in listings', async () => {
    assert.equal((await call('POST', '/api-credentials', undefined, { name: 'Loja', scopes: ['catalog:read'] })).status, 401);
    assert.equal((await call('POST', '/api-credentials', waiter, { name: 'Loja', scopes: ['catalog:read'] })).status, 403);
    const invalid = await call('POST', '/api-credentials', admin, { name: 'Loja', scopes: ['bogus:read'], extra: true });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error.code, 'VALIDATION_FAILED');
    assert.ok(invalid.body.requestId);
    const expired = await call('POST', '/api-credentials', admin, { name: 'Loja', scopes: ['catalog:read'], expiresAt: new Date(Date.now() - 60_000).toISOString() });
    assert.equal(expired.status, 400);
    const unknownUnit = await call('POST', '/api-credentials', admin, { name: 'Loja', scopes: ['catalog:read'], unitId: randomUUID() });
    assert.equal(unknownUnit.status, 404);
    assert.equal(unknownUnit.body.error.code, 'UNIT_NOT_FOUND');

    const created = await call('POST', '/api-credentials', admin, { name: `Loja Parceira ${id}`, mode: 'LIVE', scopes: ['catalog:read', 'orders:read', 'reports:read'], rateLimitPerMin: 120 });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.match(created.body.key, /^rm_live_/);
    credentialId = created.body.credential.id; apiKey = created.body.key;
    assert.equal(created.body.credential.keyPrefix, apiKey.slice(0, 14));
    assert.equal(created.body.credential.keyHash, undefined);
    assert.equal(JSON.stringify(created.body.credential).includes(apiKey.slice(14)), false, 'only the prefix is stored in clear');

    const listed = await call('GET', '/api-credentials', admin);
    assert.equal(listed.status, 200);
    assert.equal(listed.body.items.length, 1);
    assert.equal(listed.body.items[0].keyHash, undefined);
    assert.deepEqual(listed.body.items[0].usage, { calls24h: 0, errors24h: 0 });
    assert.deepEqual(listed.body.modes, ['LIVE', 'TEST']);
    assert.ok(listed.body.scopes.some((scope: { key: string }) => scope.key === 'catalog:read'));
    assert.equal((await call('GET', '/api-credentials', otherAdmin)).body.items.length, 0, 'other restaurant cannot see it');
    assert.equal((await call('PATCH', `/api-credentials/${credentialId}`, otherAdmin, { name: 'Hack' })).status, 404);
  });

  await t.test('public partner API: key auth, scopes, pagination, tenant isolation and logs', async () => {
    assert.equal((await call('GET', '/open/openapi.json')).body.openapi, '3.0.3');
    assert.equal((await call('GET', '/open/v1/status')).body.data.status, 'ok');

    const anon = await call('GET', '/open/v1/products', undefined, undefined, { 'x-request-id': 'partner-req-0001' });
    assert.equal(anon.status, 401);
    assert.equal(anon.body.error.code, 'UNAUTHENTICATED');
    assert.equal(anon.headers.get('x-request-id'), 'partner-req-0001');
    assert.equal(anon.body.requestId, 'partner-req-0001');
    assert.equal((await call('GET', '/open/v1/products', undefined, undefined, { 'x-api-key': 'rm_live_invalid' })).body.error.code, 'UNAUTHENTICATED');
    assert.equal((await call('GET', '/open/v1/products', undefined, undefined, { 'x-api-key': `rm_live_${'a'.repeat(32)}` })).body.error.code, 'INVALID_CREDENTIAL');

    const list = await call('GET', '/open/v1/products', undefined, undefined, { 'x-api-key': apiKey });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.deepEqual(list.body.data.map((row: any) => row.id), [productA.id]);
    assert.deepEqual(list.body.meta, { limit: 25, hasMore: false, nextCursor: null });
    assert.equal(list.body.data[0].price, 42.5);
    assert.equal((await call('GET', '/open/v1/products', undefined, undefined, { authorization: `Bearer ${apiKey}` })).status, 200);
    assert.equal((await call('GET', `/open/v1/products/${productB.id}`, undefined, undefined, { 'x-api-key': apiKey })).status, 404);
    assert.equal((await call('GET', `/open/v1/products/${productA.id}`, undefined, undefined, { 'x-api-key': apiKey })).body.data.id, productA.id);

    const forbidden = await call('GET', '/open/v1/stock/products', undefined, undefined, { 'x-api-key': apiKey });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.body.error.code, 'INSUFFICIENT_SCOPE');
    assert.deepEqual(forbidden.body.error.details, { requiredScope: 'stock:read' });

    assert.equal((await call('GET', '/open/v1/orders?status=BOGUS', undefined, undefined, { 'x-api-key': apiKey })).body.error.code, 'VALIDATION_FAILED');
    assert.equal((await call('GET', '/open/v1/orders?limit=0', undefined, undefined, { 'x-api-key': apiKey })).status, 400);
    assert.equal((await call('GET', '/open/v1/reports/sales', undefined, undefined, { 'x-api-key': apiKey })).body.error.code, 'VALIDATION_FAILED');
    const now = Date.now();
    const report = await call('GET', `/open/v1/reports/sales?from=${new Date(now - 86_400_000).toISOString()}&to=${new Date(now + 3_600_000).toISOString()}`, undefined, undefined, { 'x-api-key': apiKey });
    assert.equal(report.status, 200);
    assert.equal(report.body.data.orders, 0);

    const me = await call('GET', '/open/v1/me', undefined, undefined, { 'x-api-key': apiKey });
    assert.equal(me.body.data.id, credentialId);
    assert.equal(me.body.data.keyHash, undefined);

    const logs = await call('GET', `/api-credentials/${credentialId}/logs`, admin);
    assert.equal(logs.status, 200, JSON.stringify(logs.body));
    assert.ok(logs.body.items.some((item: any) => item.path.endsWith('/open/v1/products') && item.status === 200), JSON.stringify(logs.body.items.slice(0, 3)));
    assert.ok(logs.body.items.some((item: any) => item.path.endsWith('/open/v1/stock/products') && item.status === 403 && item.errorCode === 'INSUFFICIENT_SCOPE'));
    assert.equal(logs.body.items.some((item: any) => item.path.includes('?')), false, 'query string is not logged');
    const errorsOnly = await call('GET', `/api-credentials/${credentialId}/logs?errorsOnly=true`, admin);
    assert.ok(errorsOnly.body.items.length >= 1 && errorsOnly.body.items.every((item: any) => item.status >= 400));
    const usage = await call('GET', '/api-credentials/usage', admin);
    assert.equal(usage.status, 200);
    assert.ok(JSON.stringify(usage.body).includes(credentialId));
    const stored = await prisma.apiCredential.findUniqueOrThrow({ where: { id: credentialId } });
    assert.ok(stored.lastUsedAt);
  });

  await t.test('rotation invalidates the old key and revocation blocks the new one', async () => {
    const rotated = await call('POST', `/api-credentials/${credentialId}/rotate`, admin);
    assert.equal(rotated.status, 200);
    rotatedKey = rotated.body.key;
    assert.notEqual(rotatedKey, apiKey);
    assert.equal((await call('GET', '/open/v1/me', undefined, undefined, { 'x-api-key': apiKey })).body.error.code, 'INVALID_CREDENTIAL');
    assert.equal((await call('GET', '/open/v1/me', undefined, undefined, { 'x-api-key': rotatedKey })).status, 200);

    assert.equal((await call('POST', `/api-credentials/${credentialId}/revoke`, otherAdmin)).status, 404);
    const revoked = await call('POST', `/api-credentials/${credentialId}/revoke`, admin);
    assert.equal(revoked.status, 200);
    assert.equal(revoked.body.credential.active, false);
    assert.ok(revoked.body.credential.revokedAt);
    const blocked = await call('GET', '/open/v1/me', undefined, undefined, { 'x-api-key': rotatedKey });
    assert.equal(blocked.status, 401);
    assert.equal(blocked.body.error.code, 'CREDENTIAL_REVOKED');
    assert.equal((await call('GET', '/open/v1/me', undefined, undefined, { 'x-api-key': apiKey })).body.error.code, 'INVALID_CREDENTIAL');

    const reactivated = await call('POST', `/api-credentials/${credentialId}/rotate`, admin);
    assert.equal(reactivated.body.credential.active, true);
    assert.equal((await call('GET', '/open/v1/me', undefined, undefined, { 'x-api-key': reactivated.body.key })).status, 200);

    const actions = await prisma.auditLog.findMany({ where: { tenantId: A.tenant.id, entityId: credentialId }, select: { action: true } });
    assert.deepEqual(actions.map(row => row.action).sort(), ['API_CREDENTIAL_CREATED', 'API_CREDENTIAL_REVOKED', 'API_CREDENTIAL_ROTATED', 'API_CREDENTIAL_ROTATED']);
  });

  await t.test('rate limit returns 429 with structured error and unit-restricted keys stay in their unit', async () => {
    const limited = await call('POST', '/api-credentials', admin, { name: `Limite ${id}`, scopes: ['catalog:read'], rateLimitPerMin: 10 });
    assert.equal(limited.status, 201);
    const key = limited.body.key;
    for (let i = 0; i < 10; i += 1) {
      const response = await call('GET', '/open/v1/products?limit=1', undefined, undefined, { 'x-api-key': key });
      assert.equal(response.status, 200, `call ${i + 1}: ${JSON.stringify(response.body)}`);
    }
    await new Promise(resolve => setTimeout(resolve, 150));
    const blocked = await call('GET', '/open/v1/products?limit=1', undefined, undefined, { 'x-api-key': key });
    assert.equal(blocked.status, 429, JSON.stringify(blocked.body));
    assert.equal(blocked.body.error.code, 'RATE_LIMITED');
    assert.ok(blocked.headers.get('retry-after'));
    assert.equal(blocked.headers.get('x-ratelimit-limit'), '10');

    const unitA = await prisma.unit.create({ data: { tenantId: A.tenant.id, name: `Matriz ${id}`, kind: 'HEADQUARTERS' } });
    const unitB = await prisma.unit.create({ data: { tenantId: A.tenant.id, name: `Filial ${id}`, kind: 'BRANCH' } });
    const unitProduct = await prisma.product.create({ data: { tenantId: A.tenant.id, name: `Exclusivo Filial ${id}`, price: 10, unitId: unitB.id } });
    const scoped = await call('POST', '/api-credentials', admin, { name: `Unidade ${id}`, scopes: ['catalog:read', 'units:read'], unitId: unitA.id });
    assert.equal(scoped.status, 201, JSON.stringify(scoped.body));
    const scopedList = await call('GET', '/open/v1/products', undefined, undefined, { 'x-api-key': scoped.body.key });
    assert.deepEqual(scopedList.body.data.map((row: any) => row.id), [productA.id], 'product of another unit is hidden (global product still visible)');
    assert.equal((await call('GET', `/open/v1/products?unitId=${unitB.id}`, undefined, undefined, { 'x-api-key': scoped.body.key })).body.error.code, 'UNIT_NOT_ALLOWED');
    assert.equal((await call('GET', `/open/v1/products?unitId=${unitB.id}`, undefined, undefined, { 'x-api-key': scoped.body.key })).status, 403);
    const badCursor = await call('GET', '/open/v1/products?cursor=missing', undefined, undefined, { 'x-api-key': scoped.body.key });
    assert.equal(badCursor.status, 400);
    assert.equal(badCursor.body.error.code, 'INVALID_CURSOR');
    const foreignCursor = await call('GET', `/open/v1/products?cursor=${productB.id}`, undefined, undefined, { 'x-api-key': scoped.body.key });
    assert.equal(foreignCursor.status, 400, 'cursor of another restaurant is rejected');
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: unitProduct.id } })).unitId, unitB.id);
  });

  await t.test('mobile manager panel and franchise royalties', async () => {
    const franchise = await call('POST', '/units', admin, { name: `Franquia ${id}`, kind: 'FRANCHISE', franchiseeName: 'Maria Franqueada', royaltyPercent: 10 });
    assert.equal(franchise.status, 201, JSON.stringify(franchise.body));
    assert.equal(franchise.body.kind, 'FRANCHISE');
    assert.equal(franchise.body.franchiseeName, 'Maria Franqueada');
    assert.equal(Number(franchise.body.royaltyPercent), 10);
    const branch = await call('POST', '/units', admin, { name: `Filial Royalty ${id}`, kind: 'BRANCH' });
    assert.equal(branch.status, 201);
    const patched = await call('PATCH', `/units/${branch.body.id}`, admin, { kind: 'FRANCHISE', franchiseeName: 'João', royaltyPercent: 5 });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.kind, 'FRANCHISE');
    assert.equal(Number(patched.body.royaltyPercent), 5);
    assert.equal((await call('PATCH', `/units/${franchise.body.id}`, admin, { royaltyPercent: 150 })).status, 400);
    const stored = await prisma.unit.findUniqueOrThrow({ where: { id: franchise.body.id } });
    assert.equal(stored.kind, 'FRANCHISE');
    assert.equal(stored.franchiseeName, 'Maria Franqueada');

    const product = await prisma.product.create({ data: { tenantId: A.tenant.id, name: `Venda Franquia ${id}`, price: 100 } });
    await prisma.order.create({ data: { tenantId: A.tenant.id, unitId: franchise.body.id, code: `FR${id}A`, status: 'COMPLETED', subtotal: 200, total: 200, items: { create: [{ productId: product.id, quantity: 2, unitPrice: 100, total: 200 }] } } });
    await prisma.order.create({ data: { tenantId: A.tenant.id, unitId: franchise.body.id, code: `FR${id}B`, status: 'COMPLETED', subtotal: 300, total: 300, items: { create: [{ productId: product.id, quantity: 3, unitPrice: 100, total: 300 }] } } });
    await prisma.order.create({ data: { tenantId: A.tenant.id, unitId: franchise.body.id, code: `FR${id}C`, status: 'CANCELLED', subtotal: 500, total: 500 } });
    await prisma.order.create({ data: { tenantId: A.tenant.id, unitId: branch.body.id, code: `FR${id}D`, status: 'COMPLETED', subtotal: 100, total: 100 } });

    const royalties = await call('GET', '/network/royalties', admin);
    assert.equal(royalties.status, 200, JSON.stringify(royalties.body));
    const franchiseRow = royalties.body.units.find((row: any) => row.unitId === franchise.body.id);
    assert.deepEqual({ revenue: franchiseRow.revenue, orders: franchiseRow.orders, royaltyDue: franchiseRow.royaltyDue, percent: franchiseRow.royaltyPercent, franchisee: franchiseRow.franchiseeName }, { revenue: 500, orders: 2, royaltyDue: 50, percent: 10, franchisee: 'Maria Franqueada' });
    const branchRow = royalties.body.units.find((row: any) => row.unitId === branch.body.id);
    assert.equal(branchRow.royaltyDue, 5);
    assert.equal(royalties.body.totals.royaltyDue, 55);
    assert.equal(royalties.body.totals.franchiseUnits, 2);
    assert.equal((await call('GET', '/network/royalties', waiter)).status, 403);
    assert.deepEqual((await call('GET', '/network/royalties', otherAdmin)).body.units, []);

    assert.equal((await call('GET', '/mobile/manager', waiter)).status, 403);
    assert.equal((await call('GET', '/mobile/manager')).status, 401);
    const mobile = await call('GET', '/mobile/manager', admin);
    assert.equal(mobile.status, 200, JSON.stringify(mobile.body));
    assert.equal(typeof mobile.body.data.kpis.revenueToday, 'number');
    assert.ok(Array.isArray(mobile.body.data.alerts));
    assert.ok(Array.isArray(mobile.body.data.topProducts));
    assert.deepEqual(Object.keys(mobile.body.data.operations.byStatus).sort(), ['OPEN', 'PREPARING', 'READY']);
    assert.ok(mobile.body.data.kpis.revenueToday >= 600, `expected today revenue to include the 600 sold, got ${mobile.body.data.kpis.revenueToday}`);
    assert.ok(mobile.body.data.month.revenue >= 600);
  });
});
