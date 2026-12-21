import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { paymentProviders } from '../lib/providers';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Own file/process: own API rate-limit budget.
const enabled = process.env.RUN_DB_TESTS === '1';

test('payments charge sync: only an authenticated provider consultation books money, once, with the excess flagged', { skip: !enabled, timeout: 180_000 }, async t => {
  process.env.JWT_SECRET = 'f'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 4).toString('base64');
  process.env.FISCAL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.RM_RESTAURANT_URL = 'https://restaurant.example';
  process.env.RM_ADMIN_URL = 'https://admin.example';
  // Scripted provider: answers exactly what each subtest needs, without network.
  const script = new Map<string, 'PAID' | 'EXPIRED' | 'PENDING'>();
  const stubProvider = {
    name: 'fakepay-sync',
    createCharge: async (request: { chargeId: string }) => ({ externalRef: `ref-${request.chargeId.slice(0, 8)}` }),
    parseWebhook: () => null,
    query: async (externalRef: string) => {
      const answer = script.get(externalRef);
      return answer === 'PAID' || answer === 'EXPIRED' ? { externalRef, status: answer } : null;
    },
  } as any;
  paymentProviders.register(stubProvider);
  const noQueryProvider = { name: 'fakepay-noquery', createCharge: async (request: { chargeId: string }) => ({ externalRef: `nq-${request.chargeId.slice(0, 8)}` }), parseWebhook: () => null } as any;
  paymentProviders.register(noQueryProvider);
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await response.text();
    return { status: response.status, body: (response.status === 204 || !text ? null : JSON.parse(text)) as any, text };
  };
  const suffix = randomBytes(4).toString('hex');
  const makeTenant = async (label: string) => {
    const tenant = await prisma.tenant.create({ data: { name: `${label} ${suffix}`, slug: `${label}-${suffix}`.toLowerCase(), status: 'ACTIVE' } });
    const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
    const tokens = {} as Record<'ADMIN' | 'CASHIER', string>;
    for (const role of [UserRole.ADMIN, UserRole.CASHIER] as const) {
      const user = await prisma.user.create({ data: { tenantId: tenant.id, name: role, email: `${role}-${label}-${suffix}@test.local`, passwordHash: 'x', role } });
      tokens[role] = signAccessToken({ userId: user.id, tenantId: tenant.id, unitId: null, role });
    }
    return { tenant, unit, tokens };
  };
  const A = await makeTenant('chgs'); const B = await makeTenant('chgx');
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    paymentProviders.clear();
    const ids = [A.tenant.id, B.tenant.id];
    await prisma.payment.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.order.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });
  const admin = A.tokens.ADMIN; const cashier = A.tokens.CASHIER;
  const product = await prisma.product.create({ data: { tenantId: A.tenant.id, name: 'Prato sync', price: 50 } });
  const newOrder = async () => (await call('POST', '/orders', admin, { channel: 'POS', unitId: A.unit.id, items: [{ productId: product.id, quantity: 1 }] })).body.id as string;
  const charge = async (provider = 'fakepay-sync') => (await call('POST', '/payments/charges', cashier, { orderId: await newOrder(), provider, method: 'PIX' })).body as { id: string; externalRef: string; status: string };

  await t.test('a pending charge stays pending while the provider reports nothing; money is booked exactly once when PAID', async () => {
    const first = await charge();
    assert.equal(first.status, 'PENDING', JSON.stringify(first));
    assert.ok(String(first.externalRef).startsWith('ref-'), 'the provider reference was stored');
    script.set(first.externalRef, 'PENDING');
    assert.deepEqual((await call('POST', `/payments/charges/${first.id}/sync`, cashier)).body, { result: 'pending' });
    script.set(first.externalRef, 'PAID');
    const paid = await call('POST', `/payments/charges/${first.id}/sync`, cashier);
    assert.equal(paid.body.result, 'paid', paid.text);
    const chargeRow = await prisma.paymentCharge.findUniqueOrThrow({ where: { id: first.id } });
    assert.equal(chargeRow.status, 'PAID');
    const payments = await prisma.payment.findMany({ where: { reference: `fakepay-sync:${first.externalRef}` } });
    assert.equal(payments.length, 1); assert.equal(Number(payments[0].amount), 50);
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: A.tenant.id, action: 'PAYMENT_CHARGE_PAID' } });
    assert.ok(audit); assert.equal((audit!.metadata as any).via, 'sync');
    // Idempotency: a synced charge is closed; repeating the consultation cannot book money twice.
    assert.equal((await call('POST', `/payments/charges/${first.id}/sync`, cashier)).status, 409);
    assert.equal(await prisma.payment.count({ where: { reference: `fakepay-sync:${first.externalRef}` } }), 1);
  });

  await t.test('an official non-paid outcome closes the charge without money; another company cannot touch the charge', async () => {
    const second = await charge();
    script.set(second.externalRef, 'EXPIRED');
    const updated = await call('POST', `/payments/charges/${second.id}/sync`, cashier);
    assert.equal(updated.body.result, 'updated', updated.text);
    assert.equal((await prisma.paymentCharge.findUniqueOrThrow({ where: { id: second.id } })).status, 'EXPIRED');
    assert.equal(await prisma.payment.count({ where: { reference: `fakepay-sync:${second.externalRef}` } }), 0);
    // Tenant isolation: B's admin gets 404 for A's charge id.
    const foreign = await call('POST', `/payments/charges/${second.id}/sync`, B.tokens.ADMIN);
    assert.equal(foreign.status, 404);
  });

  await t.test('providers without authenticated consultation answer 501 (no silent trust in unsigned notifications)', async () => {
    const plain = await charge('fakepay-noquery');
    assert.ok(String(plain.externalRef).startsWith('nq-'));
    const sync = await call('POST', `/payments/charges/${plain.id}/sync`, cashier);
    assert.equal(sync.status, 501);
    assert.equal((await prisma.paymentCharge.findUniqueOrThrow({ where: { id: plain.id } })).status, 'PENDING');
  });
});