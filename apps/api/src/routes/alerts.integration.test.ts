import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';

// Central Global de Atendimento e Alertas (GET /alerts/feed): the same data the RM Central de Comando derives, served on ANY screen through components/alert-center.tsx.
// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Covers presence of every alert kind, tenant isolation, unit scope and the `since` cursor
// (a reconnect never replays confirmed prints; pending alerts always come back in full).
const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');

test('Alert feed: every pending event on any screen, isolated per tenant, without replaying old prints', { skip: !enabled, timeout: 120_000 }, async t => {
  process.env.JWT_SECRET = 'a'.repeat(32);
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const api = async (method: string, path: string, token: string) => { const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}` } }); return { status: r.status, body: (r.status === 204 ? null : await r.json().catch(() => null)) as any }; };

  const id = sfx();
  const tenant = await prisma.tenant.create({ data: { name: `Alertas A ${id}`, slug: `alertas-a-${id}`, status: 'ACTIVE' } });
  const other = await prisma.tenant.create({ data: { name: `Alertas B ${id}`, slug: `alertas-b-${id}`, status: 'ACTIVE' } });
  const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  await prisma.unit.create({ data: { tenantId: other.id, name: 'Matriz' } });
  const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Dona', email: `dona-${id}@t.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const token = signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN });
  const adminOther = await prisma.user.create({ data: { tenantId: other.id, name: 'Outro', email: `outro-${id}@t.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const tokenOther = signAccessToken({ userId: adminOther.id, tenantId: other.id, unitId: null, role: UserRole.ADMIN });
  t.after(async () => {
    // Kill keep-alive sockets the test opened, then close the server and the pool. The imported app keeps real-service handles alive, so this
    // file's process ends with an explicit exit once cleanup completed (same honest cleanup, no dangling runner).
    server.closeAllConnections?.();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.tenant.deleteMany({ where: { id: { in: [tenant.id, other.id] } } });
    await prisma.$disconnect();
    setTimeout(() => process.exit(0), 500).unref();
  });

  const table = await prisma.restaurantTable.create({ data: { tenantId: tenant.id, unitId: unit.id, label: 'A1', seats: 4, qrToken: `qr-${id}` } });
  const waiterCall = await prisma.tableRequest.create({ data: { tenantId: tenant.id, unitId: unit.id, tableId: table.id, type: 'WAITER', note: 'Só a conta, por favor' } });
  const heldOrder = await prisma.order.create({ data: { tenantId: tenant.id, unitId: unit.id, code: `QR-${id}`, channel: 'TAKEAWAY', status: 'OPEN', holdReason: 'QR_CONFIRMATION', customerName: 'Cliente QR', subtotal: 30, total: 30 } });
  await prisma.whatsappConversation.create({ data: { tenantId: tenant.id, jid: `5511${id}@s.whatsapp.net`, phone: `5511${id.slice(0, 8)}`, name: 'Cliente WhatsApp', handoff: true } });
  await prisma.printJob.create({ data: { tenantId: tenant.id, unitId: unit.id, orderId: heldOrder.id, content: 'ticket', status: 'FAILED', attempts: 1, error: 'Impressora offline' } });
  await prisma.printJob.create({ data: { tenantId: tenant.id, unitId: unit.id, orderId: heldOrder.id, content: 'ticket', status: 'PRINTED', printedAt: new Date(Date.now() - 3_600_000) } });

  await t.test('todos os alertas pendentes vêm no mesmo feed, com o contexto real de cada um', async () => {
    const feed = await api('GET', '/alerts/feed', token);
    assert.equal(feed.status, 200);
    assert.equal(feed.body.waiterCalls.length, 1);
    assert.deepEqual([feed.body.waiterCalls[0].type, feed.body.waiterCalls[0].table, feed.body.waiterCalls[0].note], ['WAITER', 'A1', 'Só a conta, por favor']);
    assert.ok(Number.isFinite(feed.body.waiterCalls[0].waitingMinutes));
    assert.equal(feed.body.pendingOrders.length, 1);
    assert.equal(feed.body.pendingOrders[0].holdReason, 'QR_CONFIRMATION');
    assert.equal(feed.body.humanHandoffs.length, 1);
    assert.deepEqual([feed.body.humanHandoffs[0].name, feed.body.humanHandoffs[0].unread], ['Cliente WhatsApp', 0]);
    assert.equal(feed.body.printFailures.length, 1);
    assert.equal(feed.body.printFailures[0].error, 'Impressora offline');
    assert.equal(feed.body.printedSince.length, 0, 'without `since` nothing is replayed as a confirmed print');
  });

  await t.test('resolver a chamada a tira do feed; alertas pendentes continuam; cursor `since` devolve só impressões novas', async () => {
    const before = await api('GET', '/alerts/feed', token);
    const done = await api('POST', `/table-requests/${waiterCall.id}/done`, token);
    assert.equal(done.status, 204);
    const after = await api('GET', '/alerts/feed', token);
    assert.equal(after.body.waiterCalls.length, 0, 'a handled call is not pending anymore');
    assert.equal(after.body.pendingOrders.length, before.body.pendingOrders.length, 'unrelated pending alerts never disappear');
    // a reconnect that passes the last serverTime must not replay the old PRINTED job, but a fresh one is delivered
    const printed = await prisma.printJob.create({ data: { tenantId: tenant.id, unitId: unit.id, orderId: heldOrder.id, content: 'ticket', status: 'PRINTED', printedAt: new Date() } });
    const reconnected = await api('GET', `/alerts/feed?since=${encodeURIComponent(before.body.serverTime)}`, token);
    assert.equal(reconnected.body.printedSince.length, 1);
    assert.equal(reconnected.body.printedSince[0].id, printed.id);
    assert.ok(reconnected.body.waiterCalls.every((item: any) => item.id !== waiterCall.id));
  });

  await t.test('isolamento: outro restaurante nunca vê os alertas deste', async () => {
    const otherFeed = await api('GET', '/alerts/feed', tokenOther);
    assert.equal(otherFeed.status, 200);
    assert.deepEqual([otherFeed.body.waiterCalls.length, otherFeed.body.pendingOrders.length, otherFeed.body.humanHandoffs.length, otherFeed.body.printFailures.length], [0, 0, 0, 0]);
    const scoped = await api('GET', '/alerts/feed', signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: unit.id, role: UserRole.ADMIN }));
    assert.equal(scoped.status, 200);
    assert.equal(scoped.body.waiterCalls.length, 0, 'the resolved call stays resolved for the unit scope');
    assert.ok(scoped.body.printFailures.length >= 1, 'failures of the unit still appear');
  });
});