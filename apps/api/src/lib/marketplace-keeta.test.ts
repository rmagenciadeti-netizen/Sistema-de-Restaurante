import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import { KeetaProvider, keetaBaseOf, keetaCredentialsOf, keetaEncryptedFields, keetaSignature, mapKeetaOrderPayload, verifyKeetaWebhook, KEETA_API_BASE, KEETA_DEFAULT_CANCELLATION_CODE } from './marketplace-keeta';

const SECRET = 'client-secret-alfa';
// Shape confirmed against the official spec: HMAC-SHA256 of the raw body keyed by the client secret, Base64.
const sign = (body: string) => createHmac('sha256', SECRET).update(body).digest('base64');

test('keeta: the signature is the Base64 HMAC-SHA256 of the body with the client secret', () => {
  const body = JSON.stringify({ eventId: 'evt-1', eventType: 'CREATED', orderId: '783441058793308' });
  assert.equal(keetaSignature(body, SECRET), sign(body));
  assert.notEqual(keetaSignature(body + ' ', SECRET), sign(body), 'the signature depends on the exact bytes');
});

test('keeta: webhook verification accepts only the exact signature (timing-safe)', () => {
  const body = '{"eventId":"evt-1"}';
  assert.equal(verifyKeetaWebhook(body, sign(body), SECRET), true);
  assert.equal(verifyKeetaWebhook(body, sign('{"eventId":"evt-2"}'), SECRET), false);
  assert.equal(verifyKeetaWebhook(body, undefined, SECRET), false);
  assert.equal(verifyKeetaWebhook(body, 'garbage-with-different-length', SECRET), false);
});

test('keeta: base URL follows the stored apiUrl or falls back to the official server', () => {
  assert.equal(keetaBaseOf(keetaCredentialsOf({ clientId: 'a', clientSecret: 'b' })!), KEETA_API_BASE);
  assert.equal(keetaBaseOf(keetaCredentialsOf({ clientId: 'a', clientSecret: 'b', apiUrl: 'https://sandbox.example/api/' })!), 'https://sandbox.example/api');
  assert.equal(keetaBaseOf(keetaCredentialsOf({ clientId: 'a', clientSecret: 'b', apiUrl: 'notaurl' })!), KEETA_API_BASE, 'a non-URL apiUrl never replaces the official server');
});

test('keeta: encrypted personal fields are found wherever they appear', () => {
  const order = { customer: { phone: { number: 'ENC_#MQesaE=#1#' } }, delivery: { deliveryAddress: { formattedAddress: 'ENC_#Aa13fx=#1#', street: 'Rua Domingos de Morais' } } };
  assert.deepEqual(keetaEncryptedFields(order), ['ENC_#MQesaE=#1#', 'ENC_#Aa13fx=#1#']);
  assert.deepEqual(keetaEncryptedFields({ ok: 'plain' }), []);
});

// Official order example from the spec appendix A ("Exemplo de pedido (Brasil)"), trimmed to the mapped fields.
const OFFICIAL_ORDER = {
  id: '783441058793308', type: 'DELIVERY', displayId: '4821', sourceAppId: 'Keeta', category: 'FOOD', createdAt: '2026-10-13T20:41:05Z', lastEvent: 'CREATED', orderTiming: 'INSTANT', preparationStartDateTime: '2026-10-13T20:41:05Z',
  merchant: { id: 'LOJA-SP-001', name: 'Lanchonete Moema' },
  items: [
    { id: 'it-1', index: 0, name: 'Coxinha de frango com catupiry', externalCode: 'PDV-1001', unit: 'UN', quantity: 4, unitPrice: { value: 7.9, currency: 'BRL' }, optionsPrice: { value: 1.0, currency: 'BRL' }, totalPrice: { value: 35.6, currency: 'BRL' }, specialInstructions: 'Bem quentinha, por favor', options: [{ id: 'op-1', name: 'Molho de pimenta', externalCode: 'PDV-9001', unit: 'UN', quantity: 1, unitPrice: { value: 1.0, currency: 'BRL' }, totalPrice: { value: 1.0, currency: 'BRL' } }] },
    { id: 'it-2', index: 1, name: 'Guaraná Antarctica lata 350 ml', externalCode: 'PDV-3005', unit: 'UN', quantity: 2, unitPrice: { value: 6.5, currency: 'BRL' }, totalPrice: { value: 13.0, currency: 'BRL' } },
  ],
  otherFees: [{ name: 'Taxa de entrega', type: 'DELIVERY_FEE', receivedBy: 'MERCHANT', price: { value: 7.99, currency: 'BRL' } }, { name: 'Taxa Keeta', type: 'DELIVERY_FEE', receivedBy: 'KEETA', price: { value: 3.0, currency: 'BRL' } }],
  total: { itemsPrice: { value: 48.6, currency: 'BRL' }, otherFees: { value: 7.99, currency: 'BRL' }, discount: { value: 5.0, currency: 'BRL' }, orderAmount: { value: 51.59, currency: 'BRL' } },
  payments: { prepaid: 51.59, pending: 0, methods: [{ value: 51.59, currency: 'BRL', type: 'PREPAID', method: 'PIX' }] },
  customer: { id: 'cust-90817', name: 'Mariana', phone: { number: '11999998888' }, ordersCountOnMerchant: 3 },
  delivery: { deliveredBy: 'MERCHANT', deliveryAddress: { country: 'BR', state: 'BR-SP', city: 'São Paulo', district: 'Vila Mariana', street: 'Rua Domingos de Morais', number: '100', complement: 'Apto 12', reference: 'Próximo à estação', formattedAddress: 'Rua Domingos de Morais, 100', postalCode: '04010-100', coordinates: { latitude: -23.5874, longitude: -46.6343 } }, estimatedDeliveryDateTime: '2026-10-13T21:25:00Z' },
  sendDelivered: true, sendTracking: true,
};

test('keeta: the official order example maps into the shared inbound payload', () => {
  const payload = mapKeetaOrderPayload(OFFICIAL_ORDER) as Record<string, any>;
  assert.equal(payload.externalId, '783441058793308');
  assert.deepEqual(payload.customer, { name: 'Mariana', phone: '11999998888' });
  assert.match(payload.address, /Rua Domingos de Morais/);
  // Only the MERCHANT fee feeds the restaurant's delivery fee; the platform fee belongs to Keeta.
  assert.equal(payload.deliveryFee, 7.99);
  assert.deepEqual(payload.items.map((item: any) => ({ code: item.code, quantity: item.quantity })), [{ code: 'PDV-1001', quantity: 4 }, { code: 'PDV-3005', quantity: 2 }]);
  assert.match(payload.items[0].notes as string, /Bem quentinha/);
  assert.match(payload.items[0].notes as string, /Molho de pimenta/);
});

test('keeta: takeout orders fall back to counter pickup and platform fees stay out', () => {
  const takeout = { ...OFFICIAL_ORDER, type: 'TAKEOUT', delivery: undefined, otherFees: [{ type: 'DELIVERY_FEE', receivedBy: 'KEETA', price: { value: 3.0 } }] };
  const payload = mapKeetaOrderPayload(takeout as Record<string, any>) as Record<string, any>;
  assert.equal(payload.address, 'Retirada no Balcão');
  assert.equal(payload.deliveryFee, 0);
});

type FakeRoute = { expect: (request: { url: string; method: string; headers: Record<string, string>; body: string }) => { status: number; body?: string } };
const makeHttp = (routes: FakeRoute[], calls: Array<{ url: string; method: string; headers: Record<string, string>; body: string }> = []) => {
  const http = (async (url: string, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[key.toLowerCase()] = value;
    const request = { url, method: init?.method ?? 'GET', headers, body: typeof init?.body === 'string' ? init.body : '' };
    calls.push(request);
    const route = routes[calls.length - 1];
    if (!route) throw new Error(`unexpected call #${calls.length} → ${request.method} ${request.url}`);
    const answer = route.expect(request);
    // undici refuses a Response with a body on 204: the no-content answer carries no body at all.
    return answer.status === 204 ? new Response(null, { status: 204 }) : new Response(answer.body ?? '', { status: answer.status });
  }) as typeof fetch;
  return { http, calls };
};

const CREDENTIALS = keetaCredentialsOf({ clientId: 'cid', clientSecret: SECRET, merchantId: '22815773000169-dbc7e35a-c936-4665-9e13-eb55eb8b6824' })!;

test('keeta: token, polling, order details with batchDecrypt and acknowledgment follow the official contract', async () => {
  const orderWithEnc = { ...OFFICIAL_ORDER, customer: { name: 'Mariana', phone: { number: 'ENC_#MQesaE=#1#' } } };
  const { http, calls: recorded } = makeHttp([
    { expect: request => {
      assert.match(request.url, /\/oauth\/token$/);
      const body = JSON.parse(request.body);
      assert.deepEqual(body, { client_id: 'cid', grant_type: 'app_level_token', client_secret: SECRET });
      assert.equal(request.headers['x-app-signature'], sign(request.body), 'the token request is signed with the client secret');
      return { status: 200, body: JSON.stringify({ access_token: 'TOKEN', token_type: 'bearer', expires_in: 3600 }) };
    } },
    { expect: request => {
      assert.match(request.url, /\/v1\/events:polling$/);
      assert.equal(request.headers.authorization, 'Bearer TOKEN');
      assert.equal(request.headers['x-app-signature'], sign(''), 'body-less requests sign the empty string');
      return { status: 200, body: JSON.stringify([{ eventId: 'evt-1', eventType: 'CREATED', orderId: '783441058793308', orderURL: 'https://open.mykeeta.com/api/open/opendelivery/v1/orders/783441058793308', createdAt: '2026-10-13T20:41:05Z' }]) };
    } },
    { expect: request => { assert.match(request.url, /\/v1\/orders\/783441058793308$/); return { status: 200, body: JSON.stringify(orderWithEnc) }; } },
    { expect: request => {
      assert.match(request.url, /\/v1\/batchDecrypt$/);
      assert.deepEqual(JSON.parse(request.body), { cipherInfos: [{ cipherText: 'ENC_#MQesaE=#1#' }] });
      return { status: 200, body: JSON.stringify({ plainInfos: [{ cipherText: 'ENC_#MQesaE=#1#', plainText: '11999998888', errorCode: 0, errorMsg: 'success' }] }) };
    } },
    { expect: request => {
      assert.match(request.url, /\/v1\/events\/acknowledgment$/);
      assert.deepEqual(JSON.parse(request.body), [{ id: 'evt-1', orderId: '783441058793308', eventType: 'CREATED' }]);
      return { status: 202, body: '' };
    } },
  ]);
  const provider = new KeetaProvider(http, async () => ({ clientId: 'cid', clientSecret: SECRET, merchantId: '22815773000169-dbc7e35a-c936-4665-9e13-eb55eb8b6824' }));
  const events = await provider.pollEvents('tenant-1', CREDENTIALS);
  assert.equal(events.length, 1);
  const details = await provider.orderDetails('tenant-1', CREDENTIALS, events[0].orderId);
  assert.equal((details as any).customer.phone.number, '11999998888', 'the encrypted phone was decrypted via the official batch endpoint');
  await provider.acknowledgeEvents('tenant-1', CREDENTIALS, [{ id: events[0].id, orderId: events[0].orderId, eventType: events[0].eventType }]);
  assert.equal(recorded.length, 5);
});

test('keeta: an empty polling window is 204 and acknowledges nothing', async () => {
  const { http, calls: recorded } = makeHttp([
    { expect: () => ({ status: 200, body: JSON.stringify({ access_token: 'TOKEN', expires_in: 3600 }) }) },
    { expect: () => ({ status: 204 }) },
  ]);
  const provider = new KeetaProvider(http, async () => ({ clientId: 'cid', clientSecret: SECRET }));
  assert.deepEqual(await provider.pollEvents('tenant-1', CREDENTIALS), []);
  await provider.acknowledgeEvents('tenant-1', CREDENTIALS, []);
  assert.equal(recorded.length, 2, 'no acknowledgment call is made for an empty window');
});

test('keeta: confirm, ready and cancellation hit the official endpoints with the official bodies', async () => {
  const { http, calls: recorded } = makeHttp([
    { expect: () => ({ status: 200, body: JSON.stringify({ access_token: 'TOKEN', expires_in: 3600 }) }) },
    { expect: () => ({ status: 202 }) },
    { expect: () => ({ status: 202 }) },
    { expect: () => ({ status: 202 }) },
  ]);
  const provider = new KeetaProvider(http, async () => ({ clientId: 'cid', clientSecret: SECRET }));
  const context = { tenantId: 'tenant-1', payload: { ...OFFICIAL_ORDER, rmOrderCode: 'RM-000001' } };
  await provider.sendStatusUpdate('ORD-1', 'PREPARING', context);
  await provider.sendStatusUpdate('ORD-1', 'READY', context);
  await provider.sendStatusUpdate('ORD-1', 'CANCELLED', context);
  assert.equal(recorded.length, 4);
  // Bodies read from the recording (sendStatusUpdate never throws, so in-test asserts would be swallowed).
  const confirmBody = JSON.parse(recorded[1].body);
  assert.match(recorded[1].url, /\/v1\/orders\/ORD-1\/confirm$/);
  assert.equal(confirmBody.orderExternalCode, 'RM-000001', 'the confirm body carries the RM order code');
  assert.equal(confirmBody.createdAt, '2026-10-13T20:41:05Z');
  assert.match(recorded[2].url, /\/v1\/orders\/ORD-1\/readyForPickup$/);
  assert.equal(recorded[2].body, '', 'readyForPickup has no body per the spec');
  const cancelBody = JSON.parse(recorded[3].body);
  assert.match(recorded[3].url, /\/v1\/orders\/ORD-1\/requestCancellation$/);
  assert.deepEqual(cancelBody, { reason: 'Cancelado pelo estabelecimento no RM Restaurant', code: KEETA_DEFAULT_CANCELLATION_CODE, mode: 'MANUAL' });
});

test('keeta: platform-owned deliveries never call merchant fulfill endpoints; merchant-owned ones do', async () => {
  const { http, calls: recorded } = makeHttp([
    { expect: () => ({ status: 200, body: JSON.stringify({ access_token: 'TOKEN', expires_in: 3600 }) }) },
    { expect: request => { assert.match(request.url, /\/v1\/orders\/ORD-2\/dispatch$/); return { status: 202 }; } },
    { expect: request => { assert.match(request.url, /\/v1\/orders\/ORD-2\/delivered$/); return { status: 202 }; } },
  ]);
  const provider = new KeetaProvider(http, async () => ({ clientId: 'cid', clientSecret: SECRET }));
  const merchantOrder = { ...OFFICIAL_ORDER, id: 'ORD-2' };
  await provider.sendStatusUpdate('ORD-2', 'DISPATCHED', { tenantId: 'tenant-1', payload: merchantOrder });
  await provider.sendStatusUpdate('ORD-2', 'COMPLETED', { tenantId: 'tenant-1', payload: merchantOrder });
  const keetaDelivers = { ...OFFICIAL_ORDER, id: 'ORD-3', delivery: { ...OFFICIAL_ORDER.delivery, deliveredBy: 'KEETA' } };
  await provider.sendStatusUpdate('ORD-3', 'DISPATCHED', { tenantId: 'tenant-1', payload: keetaDelivers });
  assert.equal(recorded.length, 3, 'the Keeta-delivered order makes no fulfill call (token + dispatch + delivered only)');
});

test('keeta: a 401 refreshes the token once and retries the same request', async () => {
  const { http, calls: recorded } = makeHttp([
    { expect: () => ({ status: 200, body: JSON.stringify({ access_token: 'OLD', expires_in: 3600 }) }) },
    { expect: () => ({ status: 401 }) },
    { expect: () => ({ status: 200, body: JSON.stringify({ access_token: 'NEW', expires_in: 3600 }) }) },
    { expect: request => { assert.equal(request.headers.authorization, 'Bearer NEW'); return { status: 200, body: '[]' }; } },
  ]);
  const provider = new KeetaProvider(http, async () => ({ clientId: 'cid', clientSecret: SECRET }));
  const events = await provider.pollEvents('tenant-1', CREDENTIALS);
  assert.deepEqual(events, []);
  assert.equal(recorded.filter(call => call.url.includes('/oauth/token')).length, 2, 'exactly one forced refresh');
});

test('keeta: without credentials nothing is called and nothing is claimed', async () => {
  const calls: unknown[] = [];
  const http = (async () => { calls.push(1); return new Response('', { status: 200 }); }) as typeof fetch;
  const provider = new KeetaProvider(http, async () => null);
  await provider.sendStatusUpdate('ORD-1', 'PREPARING', { tenantId: 'tenant-1', payload: OFFICIAL_ORDER });
  assert.equal(calls.length, 0, 'the partner is never contacted without registered credentials');
});
