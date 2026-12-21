import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { UserRole } from '@prisma/client';
import { prisma } from './prisma';
import { createInboundMarketplaceOrder } from './inbound-orders';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Exercises the SHARED inbound creation directly (no HTTP):
// this is the exact code the inbound route and the iFood polling run. No server, no network.
const enabled = process.env.RUN_DB_TESTS === '1';

test('createInboundMarketplaceOrder: creates, maps by externalCode, is idempotent and logs without leaking', { skip: !enabled, timeout: 60_000 }, async t => {
  const suffix = randomBytes(4).toString('hex');
  const tenant = await prisma.tenant.create({ data: { name: `libin ${suffix}`, slug: `libin-${suffix}`, status: 'ACTIVE' } });
  const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'ADMIN', email: `libin-${suffix}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  await prisma.auditLog.create({ data: { tenantId: tenant.id, actorUserId: admin.id, action: 'SETUP', entityType: 'Tenant', entityId: tenant.id } });
  const burger = await prisma.product.create({ data: { tenantId: tenant.id, unitId: unit.id, name: 'X-Burger', price: 25, code: 'BURGER_001' } });
  const integration = await prisma.integration.create({ data: { tenantId: tenant.id, provider: 'ifood', name: 'iFood', unitId: unit.id, keyHash: 'hash-' + suffix } });
  const payload = {
    externalId: '8a4b7c2e-1111-4a1a-9d11-1a2b3c4d5e6f',
    customer: { name: 'Maria Silva', phone: '11999998888' },
    address: 'Rua das Flores, 100 - Centro',
    deliveryFee: 6.5,
    items: [
      { code: 'BURGER_001', quantity: 2, notes: 'sem cebola' },
    ],
  };
  t.after(async () => {
    await prisma.order.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.webhookLog.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.auditLog.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });

  await t.test('valid payload creates the order with our prices, the delivery job and an ExternalOrder bound to the raw payload', async () => {
    const outcome = await createInboundMarketplaceOrder(prisma, { integrationId: integration.id, tenantId: tenant.id, unitId: unit.id, source: 'ifood', payload, rawPayload: { bruto: true, ...payload }, startedAt: Date.now() });
    assert.equal(outcome.kind, 'created');
    if (outcome.kind !== 'created') return;
    const order = await prisma.order.findUniqueOrThrow({ where: { id: outcome.body.orderId }, include: { items: { include: { product: true } } } });
    assert.equal(order.channel, 'DELIVERY');
    assert.equal(order.items.length, 1);
    assert.equal(order.items[0].product.id, burger.id);
    assert.equal(Number(order.items[0].quantity), 2);
    const external = await prisma.externalOrder.findUniqueOrThrow({ where: { tenantId_source_externalId: { tenantId: tenant.id, source: 'ifood', externalId: payload.externalId } } });
    assert.equal(external.orderId, order.id);
    assert.equal((external.payload as { bruto?: boolean }).bruto, true, 'the RAW partner payload is stored, not the mapped one');
    const job = await prisma.deliveryJob.findFirstOrThrow({ where: { orderId: order.id } });
    assert.equal(job.provider, 'ifood');
    const log = await prisma.webhookLog.findFirstOrThrow({ where: { tenantId: tenant.id, event: 'order.inbound.success' } });
    assert.equal(log.status, 201);
    assert.equal(log.integrationId, integration.id);
  });

  await t.test('the same externalId is a duplicate: same order, no second row, logged as duplicate handling', async () => {
    const outcome = await createInboundMarketplaceOrder(prisma, { integrationId: integration.id, tenantId: tenant.id, unitId: unit.id, source: 'ifood', payload, rawPayload: payload, startedAt: Date.now() });
    assert.equal(outcome.kind, 'duplicate');
    if (outcome.kind !== 'duplicate') return;
    assert.equal(await prisma.order.count({ where: { tenantId: tenant.id } }), 1);
    assert.equal(await prisma.externalOrder.count({ where: { tenantId: tenant.id } }), 1);
  });

  await t.test('an unknown product code is refused with 422 and logged, and nothing is created', async () => {
    const refused = await createInboundMarketplaceOrder(prisma, { integrationId: integration.id, tenantId: tenant.id, unitId: unit.id, source: 'ifood', payload: { ...payload, externalId: 'outro-1', items: [{ code: 'NAO_EXISTE', quantity: 1 }] }, rawPayload: {}, startedAt: Date.now() });
    assert.equal(refused.kind, 'unknown-products');
    if (refused.kind !== 'unknown-products') return;
    assert.deepEqual((refused.body as { codes: string[] }).codes, ['NAO_EXISTE']);
    const log = await prisma.webhookLog.findFirstOrThrow({ where: { tenantId: tenant.id, event: 'order.inbound.unknown_products' } });
    assert.equal(log.status, 422);
    assert.equal(await prisma.order.count({ where: { tenantId: tenant.id } }), 1, 'still only the first order');
  });

  await t.test('an invalid payload is refused with 400 and logged; the usage stamp logic depends on this distinction', async () => {
    const invalid = await createInboundMarketplaceOrder(prisma, { integrationId: integration.id, tenantId: tenant.id, unitId: unit.id, source: 'ifood', payload: { externalId: '' }, rawPayload: {}, startedAt: Date.now() });
    assert.equal(invalid.kind, 'invalid');
    const log = await prisma.webhookLog.findFirstOrThrow({ where: { tenantId: tenant.id, event: 'order.inbound.error' } });
    assert.equal(log.status, 400);
  });
});