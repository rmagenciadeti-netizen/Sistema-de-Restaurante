import test from 'node:test';
import assert from 'node:assert/strict';
import { assertWebhookUrl, buildEnvelope, endpointAcceptsEvent, generateWebhookSecret, retryDelaySeconds, signWebhook, verifyWebhookSignature, webhookSignatureHeader, openWebhookSecret, sealWebhookSecret } from './webhooks';

test('signature header verifies with the shared secret and rejects tampering or a different secret', () => {
  const secret = generateWebhookSecret();
  const body = JSON.stringify({ id: 'evt1', type: 'order.created', data: { orderId: 'o1' } });
  const now = 1_800_000_000;
  const header = webhookSignatureHeader(secret, now, body);
  assert.match(header, /^t=1800000000,v1=[0-9a-f]{64}$/);
  assert.equal(verifyWebhookSignature(secret, header, body, now + 30), true);
  assert.equal(verifyWebhookSignature('whsec_outro', header, body, now), false);
  assert.equal(verifyWebhookSignature(secret, header, `${body} `, now), false);
  assert.equal(verifyWebhookSignature(secret, header.replace(/v1=([0-9a-f])/, (_, first) => `v1=${first === '0' ? '1' : '0'}`), body, now), false);
});

test('signature rejects timestamps outside the replay tolerance', () => {
  const secret = generateWebhookSecret();
  const header = webhookSignatureHeader(secret, 1000, '{}');
  assert.equal(verifyWebhookSignature(secret, header, '{}', 1000 + 300), true);
  assert.equal(verifyWebhookSignature(secret, header, '{}', 1000 + 301), false);
  assert.equal(verifyWebhookSignature(secret, 't=abc,v1=00', '{}', 1000), false);
});

test('seals the signing secret at rest and round-trips it', () => {
  process.env.WEBHOOK_ENCRYPTION_KEY = 'a'.repeat(64);
  const secret = generateWebhookSecret();
  const sealed = sealWebhookSecret(secret);
  assert.ok(!sealed.includes(secret));
  assert.equal(openWebhookSecret(sealed), secret);
  assert.throws(() => openWebhookSecret(sealed.slice(0, -2)));
});

test('blocks private, local and non-HTTPS webhook destinations', () => {
  assert.equal(assertWebhookUrl('https://erp.cliente.com.br/rm/hook').hostname, 'erp.cliente.com.br');
  for (const blocked of ['http://erp.cliente.com.br/hook', 'https://localhost/hook', 'https://127.0.0.1/hook', 'https://10.0.0.5/hook', 'https://192.168.1.10/hook', 'https://172.20.1.1/hook', 'https://169.254.169.254/latest', 'https://[::1]/hook', 'https://user:pass@erp.com.br/hook']) {
    assert.throws(() => assertWebhookUrl(blocked), `should block ${blocked}`);
  }
  assert.throws(() => assertWebhookUrl('http://erp.cliente.com.br/hook'));
});

test('envelope carries a unique id and endpoint filters by event list', () => {
  const first = buildEnvelope('order.created', { orderId: 'o1' });
  const second = buildEnvelope('order.created', { orderId: 'o1' });
  assert.notEqual(first.id, second.id);
  assert.equal(first.type, 'order.created');
  assert.equal(buildEnvelope('webhook.test', {}, 'fixed').id, 'fixed');
  assert.equal(endpointAcceptsEvent({ active: true, events: [] }, 'stock.changed'), true);
  assert.equal(endpointAcceptsEvent({ active: true, events: ['order.created'] }, 'order.created'), true);
  assert.equal(endpointAcceptsEvent({ active: true, events: ['order.created'] }, 'stock.changed'), false);
  assert.equal(endpointAcceptsEvent({ active: false, events: [] }, 'order.created'), false);
});

test('retry backoff doubles and caps at one hour', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 10].map(retryDelaySeconds), [10, 20, 40, 80, 160, 320, 640, 3600]);
  assert.equal(signWebhook('s', 1, 'x').length, 64);
});
