import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { sealProviderCredentials } from '../lib/secret-box';
import { ifoodPollTargets, runIfoodPollCycle, type IfoodPollProvider } from '../lib/ifood-poll';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Exercises the worker's polling cycle directly (no HTTP):
// lease exclusivity, idempotency, tenant isolation, backoff and the no-credentials guarantee, with a scripted provider.
const enabled = process.env.RUN_DB_TESTS === '1';

type Script = {
  events?: Array<Record<string, unknown>>;
  pollingError?: Error;
  details?: Record<string, Record<string, unknown>>;
  acknowledgeCalls?: string[][];
};

const scriptedProvider = (script: Script): IfoodPollProvider => ({
  pollEvents: async () => { if (script.pollingError) throw script.pollingError; return (script.events ?? []) as any; },
  orderDetails: async (_tenantId: string, _credentials: unknown, orderId: string) => script.details?.[orderId] ?? (() => { throw new Error(`detalhes ausentes para ${orderId}`); })(),
  acknowledgeEvents: async (_tenantId: string, _credentials: unknown, eventIds: string[]) => { script.acknowledgeCalls?.push(eventIds); },
});

test('iFood polling worker: lease, idempotency, isolation, backoff and the no-credentials guarantee', { skip: !enabled, timeout: 300_000 }, async t => {
  process.env.JWT_SECRET = 'f'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 2).toString('base64');
  const suffix = randomBytes(4).toString('hex');
  const makeTenant = async (label: string) => {
    const tenant = await prisma.tenant.create({ data: { name: `${label} ${suffix}`, slug: `${label}-${suffix}`, status: 'ACTIVE' } });
    const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
    const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'ADMIN', email: `${label}-${suffix}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
    await prisma.auditLog.create({ data: { tenantId: tenant.id, actorUserId: admin.id, action: 'SETUP', entityType: 'Tenant', entityId: tenant.id } });
    const integration = await prisma.integration.create({ data: { tenantId: tenant.id, provider: 'ifood', name: 'iFood', unitId: unit.id, keyHash: `hash-${label}-${suffix}` } });
    await prisma.marketplaceProviderConfig.create({ data: { tenantId: tenant.id, provider: 'ifood', credentialsEnc: null, active: true } });
    return { tenant, unit, integration, admin };
  };
  const A = await makeTenant('polla');
  const B = await makeTenant('pollb');
  const burger = await prisma.product.create({ data: { tenantId: A.tenant.id, unitId: A.unit.id, name: 'X-Burger', price: 25, code: 'BURGER_001' } });
  const productB = await prisma.product.create({ data: { tenantId: B.tenant.id, name: 'Pizza B', price: 40, code: 'BURGER_001' } });
  t.after(async () => {
    await prisma.order.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.webhookLog.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.$disconnect();
  });
  const credsA = { clientId: 'a-id', clientSecret: 'a-secret', merchantId: 'merchant-A' };
  const event = (orderId: string) => ({ id: `evt-${orderId}`, code: 'PLC', orderId, fullCode: 'PLACED', merchantId: 'merchant-A' });
  const detailsOf = (orderId: string) => ({ id: orderId, displayId: '7842', customer: { name: 'Maria' }, delivery: { deliveryAddress: { formattedAddress: 'Rua A' } }, total: { deliveryFee: 5 }, items: [{ externalCode: 'BURGER_001', quantity: 1 }] });
  const run = (provider: IfoodPollProvider, tenantId = A.tenant.id, unitId = A.unit.id, integrationId = A.integration.id, stored: Record<string, string> = credsA) =>
    runIfoodPollCycle(prisma, { tenantId, unitId, integrationId, storedCredentials: stored, source: 'worker', provider });

  await t.test('without credentials nothing is called and no run is recorded (the credentials panel shows what is missing)', async () => {
    const result = await run(scriptedProvider({}), A.tenant.id, A.unit.id, A.integration.id, {});
    assert.equal(result.kind, 'skipped-merchant');
    const row = await prisma.ifoodSyncRun.findUnique({ where: { tenantId_unitId: { tenantId: A.tenant.id, unitId: A.unit.id } } });
    assert.equal(row?.runs ?? 0, 0, 'no history entry for a cycle that never called the provider');
    await prisma.ifoodSyncRun.deleteMany({ where: { tenantId: A.tenant.id } });
  });

  await t.test('a cycle with credentials creates the order exactly once and acknowledges only the processed events', async () => {
    const script: Script = { events: [event('order-x'), { id: 'evt-other', code: 'CFM', orderId: 'order-y', fullCode: 'CONFIRMED', merchantId: 'merchant-A' }], details: { 'order-x': detailsOf('order-x') }, acknowledgeCalls: [] };
    const result = await run(scriptedProvider(script));
    if (result.kind !== 'ran') return assert.fail(result.kind);
    assert.equal(result.status, 'SUCCESS', JSON.stringify({ failed: result.failed, error: result.error }));
    assert.equal(result.created.length, 1);
    assert.deepEqual(script.acknowledgeCalls, [['evt-order-x']], 'only the PLACED event processed is acknowledged');
    const order = await prisma.order.findFirstOrThrow({ where: { tenantId: A.tenant.id }, include: { items: { include: { product: true } } } });
    assert.equal(order.items[0].product.id, burger.id);
    const row = await prisma.ifoodSyncRun.findUniqueOrThrow({ where: { tenantId_unitId: { tenantId: A.tenant.id, unitId: A.unit.id } } });
    assert.equal(row.lastStatus, 'SUCCESS'); assert.equal(row.running, false); assert.equal(row.eventsReceived, 2); assert.equal(row.ordersCreated, 1); assert.equal(row.runs, 1); assert.equal(row.nextAttemptAt, null);
  });
  await t.test('a second cycle over the same event is fully idempotent: duplicate, no second order', async () => {
    const script: Script = { events: [event('order-x')], details: { 'order-x': detailsOf('order-x') }, acknowledgeCalls: [] };
    const result = await run(scriptedProvider(script));
    if (result.kind !== 'ran') return assert.fail(result.kind);
    assert.equal(result.duplicates.length, 1);
    assert.equal(await prisma.order.count({ where: { tenantId: A.tenant.id } }), 1);
  });

  await t.test('the lease admits exactly one active run per company+unit; the second is refused', async () => {
    await prisma.ifoodSyncRun.update({ where: { tenantId_unitId: { tenantId: A.tenant.id, unitId: A.unit.id } }, data: { running: true, runningUntil: new Date(Date.now() + 60_000) } });
    const second = await run(scriptedProvider({}));
    assert.equal(second.kind, 'skipped-lease', 'the second cycle of the same tenant+unit waits for the lease');
    // A different company is not affected by the lease of the other (per-tenant isolation of the lock itself).
    const other = await run(scriptedProvider({ events: [], acknowledgeCalls: [] }), B.tenant.id, B.unit.id, B.integration.id, { clientId: 'b-id', clientSecret: 'b-secret', merchantId: 'merchant-B' });
    assert.equal(other.kind, 'ran');
    await prisma.ifoodSyncRun.update({ where: { tenantId_unitId: { tenantId: A.tenant.id, unitId: A.unit.id } }, data: { running: false, runningUntil: null } });
  });

  await t.test('a full failure records history, increments the streak and schedules the exponential backoff', async () => {
    const script: Script = { pollingError: new Error('polling fora do ar'), acknowledgeCalls: [] };
    const result = await run(scriptedProvider(script));
    if (result.kind !== 'ran') return assert.fail(result.kind);
    assert.equal(result.status, 'FAILED');
    const row = await prisma.ifoodSyncRun.findUniqueOrThrow({ where: { tenantId_unitId: { tenantId: A.tenant.id, unitId: A.unit.id } } });
    assert.equal(row.consecutiveFailures, 1);
    assert.ok(row.nextAttemptAt && row.nextAttemptAt.getTime() > Date.now(), 'the next attempt waits (backoff)');
    // The backoff is honoured by the next cycle even before the lease is touched.
    const skipped = await run(scriptedProvider({ events: [], acknowledgeCalls: [] }));
    assert.equal(skipped.kind, 'skipped-backoff');
    // The waiting time passes (same clock-advance technique as the lease scenario) and success clears it.
    await prisma.ifoodSyncRun.update({ where: { tenantId_unitId: { tenantId: A.tenant.id, unitId: A.unit.id } }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    const recovered = await run(scriptedProvider({ events: [], acknowledgeCalls: [] }));
    if (recovered.kind !== 'ran') return assert.fail(recovered.kind);
    const cleared = await prisma.ifoodSyncRun.findUniqueOrThrow({ where: { tenantId_unitId: { tenantId: A.tenant.id, unitId: A.unit.id } } });
    assert.equal(cleared.consecutiveFailures, 0); assert.equal(cleared.nextAttemptAt, null);
  });

  await t.test('tenant isolation: the poll of company B never touches company A data, even with the same external code', async () => {
    // B ingests its own order with the SAME external code BURGER_001 through its own merchant and unit.
    const scriptB: Script = { events: [{ id: 'evt-b1', code: 'PLC', orderId: 'order-b1', fullCode: 'PLACED', merchantId: 'merchant-B' }], details: { 'order-b1': { id: 'order-b1', displayId: '9001', customer: { name: 'Cliente B' }, delivery: { deliveryAddress: { formattedAddress: 'Rua B' } }, total: { deliveryFee: 0 }, items: [{ externalCode: 'BURGER_001', quantity: 1 }] } }, acknowledgeCalls: [] };
    const result = await run(scriptedProvider(scriptB), B.tenant.id, B.unit.id, B.integration.id, { clientId: 'b-id', clientSecret: 'b-secret', merchantId: 'merchant-B' });
    if (result.kind !== 'ran') return assert.fail(result.kind);
    assert.equal(result.created.length, 1);
    const orderB = await prisma.order.findFirstOrThrow({ where: { tenantId: B.tenant.id }, include: { items: { include: { product: true } } } });
    assert.equal(orderB.items[0].product.id, productB.id, 'B resolves the code inside B');
    assert.equal(await prisma.order.count({ where: { tenantId: A.tenant.id } }), 1, 'A keeps exactly its own order');
  });

  await t.test('the scheduled targets are exactly the tenants with credentials AND merchantId AND an active inbound integration', async () => {
    // Without sealed credentials nobody is scheduled — the worker never calls the provider blind.
    assert.equal((await ifoodPollTargets(prisma)).some(target => target.tenantId === A.tenant.id), false);
    // Sealing COMPLETE credentials (secret + merchantId) makes A eligible…
    await prisma.marketplaceProviderConfig.update({ where: { tenantId_provider: { tenantId: A.tenant.id, provider: 'ifood' } }, data: { credentialsEnc: sealProviderCredentials('ifood', credsA) } });
    assert.ok((await ifoodPollTargets(prisma)).some(target => target.tenantId === A.tenant.id), 'A is now scheduled');
    // …while an incomplete record (no secret/merchantId) never becomes eligible.
    await prisma.marketplaceProviderConfig.update({ where: { tenantId_provider: { tenantId: B.tenant.id, provider: 'ifood' } }, data: { credentialsEnc: sealProviderCredentials('ifood', { clientId: 'b-id' }) } });
    assert.equal((await ifoodPollTargets(prisma)).some(target => target.tenantId === B.tenant.id), false, 'incomplete credentials are not scheduled');
  });
});