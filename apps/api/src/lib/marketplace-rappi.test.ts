import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RappiProvider, mapRappiOrderPayload, rappiCredentialsOf, rappiSignature, verifyRappiWebhook, RAPPI_ORDERS_PATH } from './marketplace-rappi';

const credentials = { apiUrl: 'https://api.rappi.example', clientId: 'client-1', clientSecret: 'secret-1', webhookSecret: 'whsec-1' };

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
function fakeHttp(responses: Array<{ status: number; body?: string }>) {
  const calls: Call[] = [];
  const http = (async (url: string | URL, init?: RequestInit) => {
    const record: Call = { url: String(url), method: init?.method ?? 'GET', headers: (init?.headers ?? {}) as Record<string, string>, body: typeof init?.body === 'string' ? init.body : undefined };
    calls.push(record);
    const next = responses[calls.length - 1] ?? { status: 200, body: '' };
    return new Response(next.body ?? '', { status: next.status });
  }) as unknown as typeof fetch;
  return { http, calls };
}

test('rappi: credentials only exist with apiUrl, clientId and clientSecret', () => {
  assert.ok(rappiCredentialsOf({ apiUrl: 'https://x', clientId: 'a', clientSecret: 'b' }));
  assert.equal(rappiCredentialsOf({ clientId: 'a', clientSecret: 'b' }), null, 'missing apiUrl refuses');
  assert.equal(rappiCredentialsOf({ apiUrl: 'https://x', clientSecret: 'b' }), null, 'missing clientId refuses');
  assert.equal(rappiCredentialsOf(null), null);
});

test('rappi: the webhook signature is HMAC-SHA256 of "{t}.{rawBody}" with the webhook secret', () => {
  const t = '1700000000';
  const body = JSON.stringify({ event: 'NEW_ORDER' });
  const sign = rappiSignature(t, body, credentials.webhookSecret!);
  assert.match(sign, /^[a-f0-9]{64}$/);
  assert.equal(verifyRappiWebhook(body, { 'rappi-signature': `t=${t},sign=${sign}` }, credentials.webhookSecret!), true);
  assert.equal(verifyRappiWebhook(body, { 'x-rappi-signature': `t=${t},sign=${sign}` }, credentials.webhookSecret!), true, 'alternate header name is accepted');
  assert.equal(verifyRappiWebhook(body, { signature: `t=${t},sign=${sign}` }, credentials.webhookSecret!), true, 'third documented alias is accepted');
  assert.equal(verifyRappiWebhook(body, { 'rappi-signature': `t=${t},sign=${'0'.repeat(64)}` }, credentials.webhookSecret!), false, 'wrong signature refuses');
  assert.equal(verifyRappiWebhook(`${body} `, { 'rappi-signature': `t=${t},sign=${sign}` }, credentials.webhookSecret!), false, 'any body change refuses');
  assert.equal(verifyRappiWebhook(body, {}, credentials.webhookSecret!), false, 'missing header refuses');
});

test('rappi: token is requested once per tenant with the official endpoint and used as x-authorization bearer', async () => {
  const { http, calls } = fakeHttp([{ status: 200, body: JSON.stringify({ access_token: 'token-abc' }) }, { status: 200, body: JSON.stringify([]) }]);
  const provider = new RappiProvider(http, () => Promise.resolve(credentials));
  const orders = await provider.newOrders('tenant-1', credentials);
  assert.deepEqual(orders, []);
  assert.equal(calls[0].url, 'https://api.rappi.example/restaurants/auth/v1/token/login/integrations/', 'official token endpoint');
  const authBody = JSON.parse(calls[0].body!);
  assert.equal(authBody.client_id, 'client-1');
  assert.equal(authBody.client_secret, 'secret-1');
  assert.equal(calls[1].url, `https://api.rappi.example${RAPPI_ORDERS_PATH}/orders`, 'official orders polling endpoint');
  assert.equal(calls[1].headers['x-authorization'], 'Bearer token-abc', 'official custom header');
  await provider.newOrders('tenant-1', credentials);
  assert.equal(calls.filter(call => call.url.includes('/token/login')).length, 1, 'the token is cached per tenant');
});

test('rappi: a 401 refreshes the token once and retries the same request', async () => {
  const { http, calls } = fakeHttp([
    { status: 200, body: JSON.stringify({ access_token: 'stale' }) },
    { status: 401, body: '' },
    { status: 200, body: JSON.stringify({ access_token: 'fresh' }) },
    { status: 200, body: JSON.stringify([{ order_id: 'ORD-1' }]) },
  ]);
  const provider = new RappiProvider(http, () => Promise.resolve(credentials));
  const orders = await provider.newOrders('tenant-1', credentials);
  assert.equal(orders.length, 1);
  assert.equal(calls.filter(call => call.url.includes('/token/login')).length, 2, 'token requested again after the 401');
  assert.equal(calls[3].headers['x-authorization'], 'Bearer fresh', 'the retry carries the refreshed token');
});

test('rappi: polling failures are explicit, never silently empty', async () => {
  const { http } = fakeHttp([{ status: 200, body: JSON.stringify({ access_token: 't' }) }, { status: 502, body: 'boom' }]);
  const provider = new RappiProvider(http, () => Promise.resolve(credentials));
  await assert.rejects(() => provider.newOrders('tenant-1', credentials), /502/);
  const { http: http2 } = fakeHttp([{ status: 200, body: JSON.stringify({ access_token: 't' }) }, { status: 200, body: '{"not":"array"}' }]);
  const provider2 = new RappiProvider(http2, () => Promise.resolve(credentials));
  await assert.rejects(() => provider2.newOrders('tenant-1', credentials), /inesperado/);
  const { http: http3 } = fakeHttp([{ status: 200, body: JSON.stringify({ access_token: 't' }) }, { status: 200, body: 'not-json' }]);
  const provider3 = new RappiProvider(http3, () => Promise.resolve(credentials));
  await assert.rejects(() => provider3.newOrders('tenant-1', credentials), /ilegível/);
});

test('rappi: accept (take) and ready-for-pickup hit the official endpoints with the cooking time rounded', async () => {
  const { http, calls } = fakeHttp([{ status: 200, body: JSON.stringify({ access_token: 't' }) }, { status: 200, body: '' }, { status: 200, body: '' }]);
  const provider = new RappiProvider(http, () => Promise.resolve(credentials));
  await provider.takeOrder('tenant-1', credentials, 'ORD/9', 12.4);
  await provider.markReadyForPickup('tenant-1', credentials, 'ORD/9');
  assert.equal(calls[1].method, 'PUT');
  assert.equal(calls[1].url, `https://api.rappi.example${RAPPI_ORDERS_PATH}/orders/ORD%2F9/take/12`, 'cooking time rounded to whole minutes');
  assert.equal(calls[2].method, 'POST');
  assert.equal(calls[2].url, `https://api.rappi.example${RAPPI_ORDERS_PATH}/orders/ORD%2F9/ready-for-pickup`);
});

test('rappi: without credentials no request leaves the server and nothing is claimed', async () => {
  const { http, calls } = fakeHttp([]);
  const provider = new RappiProvider(http, () => Promise.resolve(null));
  await provider.sendStatusUpdate('ORD-1', 'READY', { tenantId: 'tenant-1' });
  assert.equal(calls.length, 0, 'no credential, no call');
});

test('rappi: cancel-after-accept is honestly refused (no invented endpoint is called)', async () => {
  const { http, calls } = fakeHttp([]);
  const provider = new RappiProvider(http, () => Promise.resolve(credentials));
  await provider.sendStatusUpdate('ORD-1', 'CANCELLED', { tenantId: 'tenant-1' });
  assert.equal(calls.length, 0, 'the published API has no cancel endpoint: nothing is invented or called');
});

test('rappi: the official order example maps into the shared inbound payload (items by sku, delivery fee converted once from cents)', () => {
  const payload = {
    order_id: 'ORD-42',
    customer: { name: 'Maria', phone: '+5511999999999' },
    delivery_method: 'delivery',
    delivery_information: { complete_address: 'Rua X, 100' },
    totals: { charges: { shipping: 790 } },
    items: [
      { sku: 'BURGER_001', quantity: 2, comments: 'sem cebola', subitems: [{ name: 'Bacon', quantity: 1 }] },
      { sku: 'SODA_300', quantity: 1 },
    ],
  };
  const mapped = mapRappiOrderPayload(payload) as { externalId: string; customer: { name: string }; address: string; deliveryFee: number; items: Array<{ code: string; quantity: number; notes?: string }> };
  assert.equal(mapped.externalId, 'ORD-42');
  assert.equal(mapped.customer.name, 'Maria');
  assert.equal(mapped.address, 'Rua X, 100');
  assert.equal(mapped.deliveryFee, 7.9, 'smallest currency unit converted once (the 28900 = 289.00 rule)');
  assert.equal(mapped.items[0].code, 'BURGER_001', 'items matched by our sku');
  assert.equal(mapped.items[0].notes, 'sem cebola | Bacon', 'comments and subitems stay as item notes');
  assert.equal(mapped.items[1].notes, undefined);
});

test('rappi: takeout orders keep the counter-pickup address and carry no delivery fee', () => {
  const mapped = mapRappiOrderPayload({ order_id: 'ORD-7', delivery_method: 'takeout', customer: { name: 'João' }, items: [{ sku: 'A', quantity: 1 }] }) as { address: string; deliveryFee: number };
  assert.equal(mapped.address, 'Retirada no Balcão');
  assert.equal(mapped.deliveryFee, 0);
});