import test from 'node:test';
import assert from 'node:assert/strict';
import { canCourierSetStatus, isCourierToken, isTrackingToken, locationIsFresh, newCourierToken, newTrackingToken, validateGpsFix } from './courier-portal';
import { publishLive, sseFrame, subscribeLive, type LiveEvent } from './live-events';

const now = new Date('2026-12-31T18:00:00.000Z');
const fix = (extra: Record<string, unknown> = {}) => ({ latitude: -23.55, longitude: -46.63, accuracy: 15, capturedAt: now.toISOString(), ...extra });

test('GPS fix válido e recente é aceito', () => {
  const result = validateGpsFix(fix(), now);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.fix.accuracy, 15);
});

test('GPS recusa sem precisão, precisão fraca, coordenadas inválidas, leitura velha e futura', () => {
  assert.equal(validateGpsFix({ latitude: -23.55, longitude: -46.63, capturedAt: now.toISOString() }, now).ok, false);
  assert.equal(validateGpsFix(fix({ accuracy: 150 }), now).ok, false);
  assert.equal(validateGpsFix(fix({ latitude: 91 }), now).ok, false);
  assert.equal(validateGpsFix(fix({ capturedAt: new Date(now.getTime() - 5 * 60_000).toISOString() }), now).ok, false);
  assert.equal(validateGpsFix(fix({ capturedAt: new Date(now.getTime() + 60_000).toISOString() }), now).ok, false);
  assert.equal(validateGpsFix({}, now).ok, false);
});

test('transições permitidas do entregador', () => {
  assert.equal(canCourierSetStatus('ASSIGNED', 'PICKED_UP'), true);
  assert.equal(canCourierSetStatus('PENDING', 'PICKED_UP'), false);
  assert.equal(canCourierSetStatus('PICKED_UP', 'ARRIVED'), true);
  assert.equal(canCourierSetStatus('PICKED_UP', 'ARRIVED', now), false);
  assert.equal(canCourierSetStatus('PICKED_UP', 'DELIVERED'), true);
  assert.equal(canCourierSetStatus('ASSIGNED', 'DELIVERED'), false);
  assert.equal(canCourierSetStatus('PICKED_UP', 'FAILED'), true);
  assert.equal(canCourierSetStatus('DELIVERED', 'FAILED'), false);
  assert.equal(canCourierSetStatus('CANCELLED', 'PICKED_UP'), false);
});

test('tokens e validade de localização', () => {
  const token = newCourierToken();
  assert.equal(isCourierToken(token), true);
  assert.equal(isCourierToken('curto'), false);
  const track = newTrackingToken();
  assert.equal(isTrackingToken(track), true);
  assert.equal(locationIsFresh(now, now), true);
  assert.equal(locationIsFresh(new Date(now.getTime() - 5 * 60_000), now), false);
  assert.equal(locationIsFresh(null, now), false);
});

test('eventos ao vivo: frame SSE, deduplicação de canais e cancelamento', () => {
  const received: LiveEvent[] = [];
  const unsubscribe = subscribeLive(['courier:c1', 'track:t1'], event => { received.push(event); });
  const published = publishLive(['courier:c1', 'courier:c1'], { type: 'courier-location', data: { jobId: 'j1' }, tenantId: 'tenant-1' });
  assert.ok(published);
  assert.equal(received.length, 1);
  assert.equal(received[0].type, 'courier-location');
  assert.equal(received[0].tenantId, 'tenant-1');
  const frame = sseFrame('panel', { ok: true }, received[0].id, received[0].at);
  assert.match(frame, new RegExp(`^id: ${received[0].id}\\nevent: panel\\ndata: `));
  assert.match(frame, /"ok":true/);
  assert.match(frame, /\n\n$/);
  publishLive('other', { type: 'ignored' });
  assert.equal(received.length, 1);
  unsubscribe();
  publishLive('courier:c1', { type: 'after-unsubscribe' });
  assert.equal(received.length, 1);
});

test('pedidos publicam criação, mudança de status e cancelamento no painel, entregadores e acompanhamento', async () => {
  const { publishOrderChange } = await import('./courier-live');
  const { deliverLiveEvent, liveBusPeers } = await import('./live-events');
  const received: LiveEvent[] = [];
  const unsubscribe = subscribeLive(['tenant:tenant-1:delivery', 'tenant:tenant-1:couriers', 'track:tok-1'], event => { received.push(event); });
  publishOrderChange({ tenantId: 'tenant-1', unitId: 'unit-1', type: 'order-created', orderId: 'o1', orderCode: 'A1', status: 'OPEN', jobId: 'j1', trackingToken: 'tok-1', total: 42.5 });
  publishOrderChange({ tenantId: 'tenant-1', type: 'order-status', orderId: 'o1', orderCode: 'A1', status: 'PREPARING', jobId: 'j1' });
  publishOrderChange({ tenantId: 'tenant-1', type: 'order-cancelled', orderId: 'o1', orderCode: 'A1', status: 'CANCELLED' });
  assert.deepEqual(received.map(event => event.type), ['order-created', 'order-status', 'order-cancelled']);
  assert.equal(received[0].data.status, 'OPEN');
  assert.equal(received[0].data.trackingToken, 'tok-1');
  assert.equal(received[0].unitId, 'unit-1');
  unsubscribe();
  const relayed: LiveEvent[] = [];
  const stopRelay = subscribeLive(['track:tok-2'], event => { relayed.push(event); });
  const delivered = deliverLiveEvent('track:tok-2', { type: 'order-status', data: { status: 'DELIVERED' }, tenantId: 'tenant-1' });
  assert.ok(delivered);
  assert.equal(relayed.length, 1);
  stopRelay();
  const previous = process.env.LIVE_BUS_PEERS;
  process.env.LIVE_BUS_PEERS = 'https://api-a.example.com/, https://api-b.example.com';
  assert.deepEqual(liveBusPeers(), ['https://api-a.example.com', 'https://api-b.example.com']);
  if (previous === undefined) delete process.env.LIVE_BUS_PEERS; else process.env.LIVE_BUS_PEERS = previous;
});
