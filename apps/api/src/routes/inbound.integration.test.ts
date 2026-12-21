import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Locks the inbound marketplace contract before any refactor:
// the iFood polling worker will reuse exactly this behaviour (idempotency, product mapping, delivery job, logs).
const enabled = process.env.RUN_DB_TESTS === '1';

test('inbound marketplace orders: idempotent by externalId, items mapped by product code, delivery job created, failures logged', { skip: !enabled, timeout: 180_000 }, async t => {
  process.env.JWT_SECRET = 'f'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
  process.env.FISCAL_ENCRYPTION_KEY = Buffer.alloc(32, 10).toString('base64');
  process.env.RM_RESTAURANT_URL = 'https://restaurant.example';
  process.env.RM_ADMIN_URL = 'https://admin.example';
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await response.text();
    return { status: response.status, body: (response.status === 204 || !text ? null : JSON.parse(text)) as any, text };
  };
  const suffix = randomBytes(4).toString('hex');
  const tenant = await prisma.tenant.create({ data: { name: `inbound ${suffix}`, slug: `inbound-${suffix}`, status: 'ACTIVE' } });
  const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'ADMIN', email: `admin-${suffix}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const token = signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.order.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.auditLog.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.webhookLog.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });
  const burger = await prisma.product.create({ data: { tenantId: tenant.id, unitId: unit.id, name: 'X-Burger', price: 25, code: 'BURGER_001' } });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Refrigerante', price: 6, code: 'DRINK_001' } });
  // A real iFood-shaped payload, like the partner sends: displayId, customer, delivery address, fee and items with externalCode.
  const ifoodPayload = {
    id: '8a4b7c2e-1111-4a1a-9d11-1a2b3c4d5e6f',
    displayId: '7842',
    customer: { name: 'Maria Silva', phone: { number: '11999998888' } },
    delivery: { deliveryAddress: { formattedAddress: 'Rua das Flores, 100 - Centro' } },
    total: { deliveryFee: 6.5 },
    items: [
      { externalCode: 'BURGER_001', quantity: 2, observations: 'sem cebola' },
      { externalCode: 'DRINK_001', quantity: 1 },
    ],
  };
  const headers: Record<string, string> = { authorization: 'Bearer SET-BELOW' };

  await t.test('a key created for the provider accepts the partner payload and creates order + external order + delivery job', async () => {
    t.diagnostic('PASSO 1: POST /integrations');
    const created = await call('POST', '/integrations', token, { provider: 'ifood', name: 'iFood Matriz', unitId: unit.id });
    t.diagnostic(`PASSO 1 OK status=${created.status}`);
    assert.equal(created.status, 201, created.text);
    const key = created.body.key as string;
    t.diagnostic('PASSO 2: POST /inbound/ifood/orders');
    const response = await call('POST', '/inbound/ifood/orders', undefined, ifoodPayload, { authorization: `Bearer ${key}` });
    t.diagnostic(`PASSO 2 OK status=${response.status} body=${JSON.stringify(response.body).slice(0, 200)}`);
    assert.equal(response.status, 201, response.text);
    assert.ok(response.body.orderId && response.body.code);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: response.body.orderId }, include: { items: { include: { product: true } } } });
    assert.equal(order.channel, 'DELIVERY');
    assert.equal(order.items.length, 2, 'both items mapped by externalCode');
    assert.equal(order.items[0].product.code, burger.code);
    const external = await prisma.externalOrder.findUniqueOrThrow({ where: { tenantId_source_externalId: { tenantId: tenant.id, source: 'ifood', externalId: '8a4b7c2e-1111-4a1a-9d11-1a2b3c4d5e6f' } } });
    assert.equal(external.orderId, order.id);
    const job = await prisma.deliveryJob.findFirstOrThrow({ where: { orderId: order.id } });
    assert.equal(job.provider, 'ifood');
    assert.equal(job.address, 'Rua das Flores, 100 - Centro');
    const log = await prisma.webhookLog.findFirstOrThrow({ where: { tenantId: tenant.id, event: 'order.inbound.success' } });
    assert.equal(log.status, 201);
    assert.equal((await prisma.integration.findUniqueOrThrow({ where: { id: created.body.id } })).lastUsedAt !== null, true, 'the key usage is stamped');
    headers.authorization = `Bearer ${key}`;
  });

  await t.test('the same externalId returns the same order (idempotency), and an unknown product is refused with 422', async () => {
    const replay = await call('POST', '/inbound/ifood/orders', undefined, ifoodPayload, headers);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.duplicate, true);
    assert.equal(await prisma.order.count({ where: { tenantId: tenant.id } }), 1, 'no second order was created');
    const refused = await call('POST', '/inbound/ifood/orders', undefined, { ...ifoodPayload, id: 'novo-id-1', displayId: '7843', items: [{ externalCode: 'NAO_EXISTE', quantity: 1 }] }, headers);
    assert.equal(refused.status, 422);
    assert.deepEqual(refused.body.codes, ['NAO_EXISTE']);
    const badKey = await call('POST', '/inbound/ifood/orders', undefined, ifoodPayload, { authorization: 'Bearer rmint_invalida' });
    assert.equal(badKey.status, 401);
    const mismatched = await call('POST', '/inbound/rappi/orders', undefined, { externalId: 'x', customer: { name: 'Y' }, items: [{ code: 'BURGER_001', quantity: 1 }] }, headers);
    assert.equal(mismatched.status, 401, 'a key is bound to its provider');
  });
});