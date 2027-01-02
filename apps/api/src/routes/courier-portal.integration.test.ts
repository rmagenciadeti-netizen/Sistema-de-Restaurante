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
  const openSse = async (path: string, token?: string) => {
    const controller = new AbortController();
    const response = await fetch(base + path, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: controller.signal });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const readNext = async (wanted: string, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const separator = buffer.indexOf('\n\n');
        if (separator >= 0) {
          const frame = buffer.slice(0, separator); buffer = buffer.slice(separator + 2);
          if (!frame || frame.startsWith(':')) continue;
          let type = 'message'; let data = '';
          for (const line of frame.split('\n')) {
            if (line.startsWith('event: ')) type = line.slice(7);
            else if (line.startsWith('data: ')) data += line.slice(6);
          }
          if (type !== wanted) continue;
          return JSON.parse(data) as any;
        }
        if (Date.now() >= deadline) throw new Error(`Tempo esgotado aguardando evento SSE ${wanted}`);
        const chunk = await new Promise<{ done: boolean; value?: Uint8Array }>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`Tempo esgotado aguardando evento SSE ${wanted}`)), Math.max(1, deadline - Date.now()));
          reader.read().then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
        });
        if (chunk.done) throw new Error('Conexão SSE encerrada antes do evento esperado.');
        buffer += decoder.decode(chunk.value, { stream: true });
      }
    };
    const close = async () => { controller.abort(); await reader.cancel().catch(() => undefined); };
    return { response, readNext, close };
  };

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

  await t.test('tempo real: cliente, entregador e restaurante recebem localização por SSE', async () => {
    const current = await prisma.deliveryJob.findUnique({ where: { id: job.id } });
    assert.ok(current?.trackingToken);
    assert.equal((await call('GET', `/couriers/${courier.id}/live`, undefined, adminB)).status, 404);
    assert.equal((await call('GET', '/public/courier/track/abcdef/stream')).status, 404);
    assert.equal((await call('GET', '/public/courier/invalido/stream')).status, 404);

    const streams: { close: () => Promise<void> }[] = [];
    try {
      const track = await openSse(`/public/courier/track/${current!.trackingToken}/stream`); streams.push(track);
      assert.equal(track.response.status, 200);
      assert.match(track.response.headers.get('content-type') ?? '', /text\/event-stream/);
      const initialTrack = await track.readNext('track');
      assert.equal(initialTrack.location.latitude, -23.5505);

      const panel = await openSse(`/public/courier/${token}/stream`); streams.push(panel);
      assert.equal(panel.response.status, 200);
      const initialPanel = await panel.readNext('panel');
      assert.equal(initialPanel.jobs[0].id, job.id);

      const live = await openSse(`/couriers/${courier.id}/live`, adminA); streams.push(live);
      assert.equal(live.response.status, 200);
      const initialLive = await live.readNext('live');
      assert.equal(initialLive.courier.id, courier.id);

      const board = await openSse('/delivery/stream', adminA); streams.push(board);
      assert.equal(board.response.status, 200);
      await board.readNext('ready');

      const moved = { ...fix(), latitude: -23.5605, longitude: -46.6433 };
      assert.equal((await call('POST', `/public/courier/${token}/jobs/${job.id}/location`, moved)).status, 200);

      const updatedTrack = await track.readNext('track');
      assert.equal(updatedTrack.location.latitude, -23.5605);
      const updatedPanel = await panel.readNext('panel');
      assert.equal(updatedPanel.jobs[0].courierLatitude, -23.5605);
      const updatedLive = await live.readNext('live');
      assert.equal(updatedLive.location.latitude, -23.5605);
      const updatedBoard = await board.readNext('delivery');
      assert.equal(updatedBoard.jobId, job.id);
      assert.equal(updatedBoard.eventType, 'courier-location');
    } finally {
      await Promise.all(streams.map(stream => stream.close()));
    }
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
