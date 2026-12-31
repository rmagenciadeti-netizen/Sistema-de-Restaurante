import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1), like the other *.integration tests.
const enabled = process.env.RUN_DB_TESTS === '1';

test('RM Entregador: link seguro, GPS obrigatório, rastreamento e acompanhamento', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'e'.repeat(32);
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
  };
  const suffix = randomBytes(4).toString('hex');
  const tenantA = await prisma.tenant.create({ data: { name: `Entregador A ${suffix}`, slug: `entregador-a-${suffix}`, status: 'ACTIVE' } });
  const tenantB = await prisma.tenant.create({ data: { name: `Entregador B ${suffix}`, slug: `entregador-b-${suffix}`, status: 'ACTIVE' } });
  const unitA = await prisma.unit.create({ data: { tenantId: tenantA.id, name: 'Matriz' } });
  const adminOf = async (tenantId: string, label: string) => {
    const user = await prisma.user.create({ data: { tenantId, name: 'Admin', email: `admin-${label}-${suffix}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
    return signAccessToken({ userId: user.id, tenantId, unitId: null, role: UserRole.ADMIN });
  };
  const adminA = await adminOf(tenantA.id, 'a');
  const adminB = await adminOf(tenantB.id, 'b');
  const courier = await prisma.courier.create({ data: { tenantId: tenantA.id, unitId: unitA.id, name: 'João Entregador' } });
  const order = await prisma.order.create({ data: { tenantId: tenantA.id, unitId: unitA.id, code: `ENT-${suffix}`, customerName: 'Maria', subtotal: 40, deliveryFee: 5, total: 45 } });
  const job = await prisma.deliveryJob.create({ data: { tenantId: tenantA.id, unitId: unitA.id, orderId: order.id, address: 'Rua Exemplo, 123' } });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    const ids = [tenantA.id, tenantB.id];
    await prisma.courierLocation.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.deliveryJob.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.order.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.courier.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });
  const fix = () => ({ latitude: -23.5505, longitude: -46.6333, accuracy: 12, capturedAt: new Date().toISOString() });

  const link = await call('POST', `/couriers/${courier.id}/access-link`, { expiresInDays: 3 }, adminA);
  assert.equal(link.status, 200);
  assert.match(link.body.link, /\/entregador\/[a-f0-9]{64}$/);
  const token = String(link.body.link).split('/entregador/')[1];
  assert.equal((await call('POST', `/couriers/${courier.id}/access-link`, {}, adminB)).status, 404);

  await t.test('painel do entregador lista entregas disponíveis e não abre com link inválido', async () => {
    const panel = await call('GET', `/public/courier/${token}`);
    assert.equal(panel.status, 200);
    assert.equal(panel.body.courier.name, 'João Entregador');
    assert.equal(panel.body.jobs.length, 1);
    assert.equal(panel.body.jobs[0].status, 'PENDING');
    assert.equal((await call('GET', '/public/courier/invalido')).status, 404);
  });

  await t.test('aceitar exige GPS válido e gera link de acompanhamento', async () => {
    assert.equal((await call('POST', `/public/courier/${token}/jobs/${job.id}/accept`, {})).status, 422);
    const weak = await call('POST', `/public/courier/${token}/jobs/${job.id}/accept`, { ...fix(), accuracy: 300 });
    assert.equal(weak.status, 422);
    const accepted = await call('POST', `/public/courier/${token}/jobs/${job.id}/accept`, fix());
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.job.courierId, courier.id);
    assert.ok(accepted.body.job.trackingToken);
    const again = await call('POST', `/public/courier/${token}/jobs/${job.id}/accept`, fix());
    assert.equal(again.status, 200);
    assert.equal(again.body.job.trackingToken, accepted.body.job.trackingToken);
  });

  await t.test('rastreamento do restaurante e do cliente mostra localização recente', async () => {
    assert.equal((await call('POST', `/public/courier/${token}/jobs/${job.id}/location`, fix())).status, 200);
    const tracked = await call('GET', `/couriers/${courier.id}/location`, undefined, adminA);
    assert.equal(tracked.status, 200);
    assert.equal(tracked.body.location.fresh, true);
    assert.equal(tracked.body.jobs.length, 1);
    assert.match(tracked.body.jobs[0].trackingLink, /\/acompanhar\/[a-f0-9]{48}$/);
    const current = await prisma.deliveryJob.findUnique({ where: { id: job.id } });
    const publicTrack = await call('GET', `/public/courier/track/${current!.trackingToken}`);
    assert.equal(publicTrack.status, 200);
    assert.equal(publicTrack.body.orderCode, order.code);
    assert.equal(publicTrack.body.location.latitude, -23.5505);
    assert.equal((await call('GET', '/public/courier/track/abcdef')).status, 404);
  });

  await t.test('situações seguem a ordem e exigem GPS; entrega encerra o job', async () => {
    assert.equal((await call('POST', `/public/courier/${token}/jobs/${job.id}/status`, { status: 'DELIVERED', ...fix() })).status, 409);
    const picked = await call('POST', `/public/courier/${token}/jobs/${job.id}/status`, { status: 'PICKED_UP', ...fix() });
    assert.equal(picked.status, 200);
    assert.equal(picked.body.job.status, 'PICKED_UP');
    const arrived = await call('POST', `/public/courier/${token}/jobs/${job.id}/status`, { status: 'ARRIVED', ...fix() });
    assert.equal(arrived.status, 200);
    assert.equal(arrived.body.job.status, 'PICKED_UP');
    assert.ok(arrived.body.job.arrivedAt);
    assert.equal((await call('POST', `/public/courier/${token}/jobs/${job.id}/status`, { status: 'ARRIVED', ...fix() })).status, 409);
    assert.equal((await call('POST', `/public/courier/${token}/jobs/${job.id}/status`, { status: 'DELIVERED' })).status, 422);
    const delivered = await call('POST', `/public/courier/${token}/jobs/${job.id}/status`, { status: 'DELIVERED', ...fix() });
    assert.equal(delivered.status, 200);
    assert.equal(delivered.body.job.status, 'DELIVERED');
    assert.ok(delivered.body.job.deliveredAt);
    assert.equal((await call('POST', `/public/courier/${token}/jobs/${job.id}/status`, { status: 'FAILED', reason: 'Cliente ausente', ...fix() })).status, 409);
  });

  await t.test('revogar o link bloqueia o acesso do entregador', async () => {
    assert.equal((await call('POST', `/couriers/${courier.id}/access-revoke`, {}, adminA)).status, 200);
    assert.equal((await call('GET', `/public/courier/${token}`)).status, 404);
    assert.equal((await call('POST', `/public/courier/${token}/availability`, { available: true })).status, 404);
  });
});
