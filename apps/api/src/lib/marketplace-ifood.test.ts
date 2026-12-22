import assert from 'node:assert/strict';
import test from 'node:test';
import { IFOOD_API_BASE, IfoodProvider, ifoodCredentialsOf } from './marketplace-ifood';

// fetch stub: records every call (url, method, headers, body) and answers by handler.
type Call = { url: string; method: string; authorization?: string; contentType?: string; body?: string };
const jsonResponse = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function stubFetch(handler: (call: Call) => Response) {
  const calls: Call[] = [];
  const impl = (async (url: any, init?: any) => {
    const call: Call = { url: String(url), method: init?.method ?? 'GET', authorization: init?.headers?.Authorization, contentType: init?.headers?.['Content-Type'], body: init?.body };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return { calls, fetch: impl };
}
const creds = { clientId: 'id-123', clientSecret: 'secret-456' };
const loader = (values: Record<string, string> | null) => async () => values;
const tokenResponse = () => jsonResponse(200, { accessToken: 'tok-1', expiresInSeconds: 3600 });

test('iFood adapter: token requested once per tenant (cache) and statuses hit the official endpoints in order', async () => {
  const stub = stubFetch(call => call.url.includes('/authentication/') ? tokenResponse() : jsonResponse(202, { status: 'ACCEPTED' }));
  const provider = new IfoodProvider(stub.fetch, loader(creds));
  await provider.sendStatusUpdate('order-1', 'PREPARING', { tenantId: 't1' });
  await provider.sendStatusUpdate('order-1', 'READY', { tenantId: 't1' });
  const tokenCalls = stub.calls.filter(call => call.url.includes('/authentication/'));
  assert.equal(tokenCalls.length, 1, 'the access token is cached per tenant');
  assert.equal(tokenCalls[0].method, 'POST');
  assert.equal(tokenCalls[0].contentType, 'application/x-www-form-urlencoded');
  assert.match(String(tokenCalls[0].body), /grantType=client_credentials/);
  assert.match(String(tokenCalls[0].body), /clientId=id-123/);
  assert.match(String(tokenCalls[0].body), /clientSecret=secret-456/);
  const orderCalls = stub.calls.filter(call => !call.url.includes('/authentication/'));
  assert.deepEqual(orderCalls.map(call => call.url), [
    `${IFOOD_API_BASE}/order/v1.0/orders/order-1/confirm`,
    `${IFOOD_API_BASE}/order/v1.0/orders/order-1/startPreparation`,
    `${IFOOD_API_BASE}/order/v1.0/orders/order-1/readyToPickup`,
  ], 'PREPARING maps to confirm→startPreparation and READY to readyToPickup, per the official flow');
  assert.equal(orderCalls[0].authorization, 'Bearer tok-1');
  assert.equal(orderCalls[2].authorization, 'Bearer tok-1', 'reused token, no re-authentication');
});

test('iFood adapter: COMPLETED sends nothing (CONCLUDED is emitted by iFood) and unknown statuses are a no-op', async () => {
  const stub = stubFetch(() => jsonResponse(202, {}));
  const provider = new IfoodProvider(stub.fetch, loader(creds));
  await provider.sendStatusUpdate('order-2', 'COMPLETED', { tenantId: 't1' });
  await provider.sendStatusUpdate('order-2', 'INVENTED_STATUS', { tenantId: 't1' });
  assert.equal(stub.calls.length, 0, 'no request at all: not even a token is fetched, since neither status maps to an official action');
});

test('iFood adapter: 401 refreshes the token once and retries the same request exactly once', async () => {
  let orderCalls = 0;
  const stub = stubFetch(call => {
    if (call.url.includes('/authentication/')) return jsonResponse(200, { accessToken: `tok-${stub.calls.length}`, expiresInSeconds: 3600 });
    orderCalls++;
    return orderCalls === 1 ? new Response('expired token', { status: 401 }) : jsonResponse(202, { status: 'ACCEPTED' });
  });
  const provider = new IfoodProvider(stub.fetch, loader(creds));
  await provider.sendStatusUpdate('order-3', 'DISPATCHED', { tenantId: 't1' });
  const dispatches = stub.calls.filter(call => call.url.endsWith('/dispatch'));
  assert.equal(dispatches.length, 2, 'first attempt expired (401), retried once');
  assert.equal(JSON.parse(dispatches[1].body!).deliveredBy, 'MERCHANT', 'dispatch carries the official deliveredBy: MERCHANT body');
  assert.match(dispatches[1].authorization!, /^Bearer tok-\d+$/);
  assert.notEqual(dispatches[0].authorization, dispatches[1].authorization, 'the retry used a freshly issued token');
});
test('iFood adapter: without credentials nothing is sent and no request leaves the server', async () => {
  const stub = stubFetch(() => jsonResponse(202, {}));
  const provider = new IfoodProvider(stub.fetch, loader(null));
  await provider.sendStatusUpdate('order-4', 'PREPARING', { tenantId: 't1' });
  await provider.sendStatusUpdate('order-4', 'CANCELLED', { tenantId: 't1' });
  assert.equal(stub.calls.length, 0, 'aguardando credenciais: nenhuma chamada à API do iFood');
});

test('iFood adapter: incomplete credentials (secret missing) behave exactly like no credentials', async () => {
  assert.equal(ifoodCredentialsOf({ clientId: 'a' }), null);
  assert.equal(ifoodCredentialsOf(null), null);
  const stub = stubFetch(() => jsonResponse(202, {}));
  const provider = new IfoodProvider(stub.fetch, loader({ clientId: 'a' }));
  await provider.sendStatusUpdate('order-5', 'READY', { tenantId: 't1' });
  assert.equal(stub.calls.length, 0);
});

test('iFood adapter: cancellation fetches the official reason list and uses the configured code (default 501)', async () => {
  const stub = stubFetch(call => {
    if (call.url.includes('/authentication/')) return tokenResponse();
    if (call.url.includes('/cancellationReasons')) return jsonResponse(200, { reasons: [{ code: '503', description: 'ITEM INDISPONÍVEL' }, { code: '501', description: 'PROBLEMAS DE SISTEMA' }] });
    return jsonResponse(202, {});
  });
  const configured = new IfoodProvider(stub.fetch, loader({ ...creds, cancellationReason: '503' }));
  await configured.sendStatusUpdate('order-6', 'CANCELLED', { tenantId: 't1' });
  const request1 = stub.calls.filter(call => call.url.includes('/requestCancellation')).at(-1)!;
  assert.equal(request1.method, 'POST');
  assert.equal(JSON.parse(request1.body!).reason, '503');
  const fallback = new IfoodProvider(stub.fetch, loader(creds));
  await fallback.sendStatusUpdate('order-7', 'CANCELLED', { tenantId: 't1' });
  const request2 = stub.calls.filter(call => call.url.includes('/requestCancellation')).at(-1)!;
  assert.equal(JSON.parse(request2.body!).reason, '501', 'official default code: PROBLEMAS DE SISTEMA');
  const reasons = stub.calls.filter(call => call.url.includes('/cancellationReasons'));
  assert.equal(reasons.length, 2, 'each cancellation consults the official per-order list first');
});

test('iFood adapter: empty official reason list cancels nothing (no invented reason is ever sent)', async () => {
  const stub = stubFetch(call => {
    if (call.url.includes('/authentication/')) return tokenResponse();
    if (call.url.includes('/cancellationReasons')) return jsonResponse(200, { reasons: [] });
    return jsonResponse(202, {});
  });
  const provider = new IfoodProvider(stub.fetch, loader(creds));
  await provider.sendStatusUpdate('order-8', 'CANCELLED', { tenantId: 't1' });
  assert.equal(stub.calls.filter(call => call.url.includes('/requestCancellation')).length, 0);
});

test('iFood catalog sync: official Catalog v2.0 batch endpoints by externalCode, with price and availability', async () => {
  const stub = stubFetch(call => call.url.includes('/authentication/') ? tokenResponse() : jsonResponse(202, { batchId: 'batch-1', url: '/v2.0/merchants/m1/batch/batch-1' }));
  const provider = new IfoodProvider(stub.fetch, loader({ ...creds, merchantId: 'merchant-1' }));
  await provider.syncProduct({ code: 'BURGER_001', price: '27.90', active: true }, { tenantId: 't1' });
  const calls = stub.calls.filter(call => call.url.includes('/catalog/'));
  assert.deepEqual(calls.map(call => call.url), [
    `${IFOOD_API_BASE}/catalog/v2.0/merchants/merchant-1/products/price`,
    `${IFOOD_API_BASE}/catalog/v2.0/merchants/merchant-1/products/status`,
  ], 'official Catalog v2.0 paths, addressed by the merchantId from the sealed credentials');
  assert.equal(calls[0].method, 'PATCH');
  assert.deepEqual(JSON.parse(calls[0].body!), [{ externalCode: 'BURGER_001', price: { value: 27.9 }, resources: ['ITEM'] }]);
  assert.deepEqual(JSON.parse(calls[1].body!), [{ externalCode: 'BURGER_001', status: 'AVAILABLE', resources: ['ITEM'] }]);
  const provider2 = new IfoodProvider(stub.fetch, loader({ ...creds, merchantId: 'merchant-1' }));
  await provider2.syncProduct({ code: 'BURGER_001', price: '27.90', active: false }, { tenantId: 't1' });
  const last = stub.calls.filter(call => call.url.includes('/products/status')).at(-1)!;
  assert.equal(JSON.parse(last.body!)[0].status, 'UNAVAILABLE', 'inactive products become officially unavailable');
});

test('iFood polling: official polling endpoint, event normalization and acknowledgment of exactly the processed ids', async () => {
  const stub = stubFetch(call => {
    if (call.url.includes('/authentication/')) return tokenResponse();
    if (call.url.includes('/events/acknowledgment')) return jsonResponse(202, { status: 'ACCEPTED' });
    if (call.url.includes(':polling')) return jsonResponse(200, [
      { id: 'evt-1', code: 'PLC', orderId: 'order-a', fullCode: 'PLACED', merchantId: 'merchant-1', salesChannel: 'IFOOD', createdAt: '2026-12-20T12:00:00Z' },
      { id: 'evt-2', code: 'CFM', orderId: 'order-b', fullCode: 'CONFIRMED', merchantId: 'merchant-1' },
      { id: 'evt-3', code: 'CAN', orderId: 'order-c', fullCode: 'CANCELLED' },
      { id: 'evt-bad' },
    ]);
    return jsonResponse(202, {});
  });
  const provider = new IfoodProvider(stub.fetch, loader(creds));
  const events = await provider.pollEvents('t1', ifoodCredentialsOf(creds)!);
  assert.equal(events.length, 3, 'malformed events are dropped, not invented');
  assert.deepEqual(events.map(event => event.id), ['evt-1', 'evt-2', 'evt-3']);
  assert.equal(stub.calls.find(call => call.url.includes(':polling'))!.url, `${IFOOD_API_BASE}/order/v1.0/orders:polling`, 'official polling path');
  await provider.acknowledgeEvents('t1', ifoodCredentialsOf(creds)!, ['evt-1', 'evt-3']);
  const ack = stub.calls.find(call => call.url.includes('/events/acknowledgment'))!;
  assert.equal(ack.method, 'POST');
  assert.deepEqual(JSON.parse(ack.body!).eventIds, ['evt-1', 'evt-3'], 'only the processed events are acknowledged');
  await provider.acknowledgeEvents('t1', ifoodCredentialsOf(creds)!, []);
  assert.equal(stub.calls.filter(call => call.url.includes('/events/acknowledgment')).length, 1, 'nothing to acknowledge: no call');
});

test('iFood polling: an empty poll (204) means zero events, and a provider failure throws for the caller to log', async () => {
  const empty = stubFetch(call => call.url.includes('/authentication/') ? tokenResponse() : new Response(null, { status: 204 }));
  assert.deepEqual(await new IfoodProvider(empty.fetch, loader(creds)).pollEvents('t1', ifoodCredentialsOf(creds)!), []);
  const failing = stubFetch(call => call.url.includes('/authentication/') ? tokenResponse() : new Response('boom', { status: 500 }));
  await assert.rejects(() => new IfoodProvider(failing.fetch, loader(creds)).pollEvents('t1', ifoodCredentialsOf(creds)!), /polling falhou \(500\)/);
});

test('iFood order details: official details endpoint by orderId', async () => {
  const stub = stubFetch(call => {
    if (call.url.includes('/authentication/')) return tokenResponse();
    return jsonResponse(200, { id: 'order-a', displayId: '7842', status: 'CONFIRMED' });
  });
  const details = await new IfoodProvider(stub.fetch, loader(creds)).orderDetails('t1', ifoodCredentialsOf(creds)!, 'order-a');
  assert.equal(details.displayId, '7842');
  assert.equal(stub.calls.find(call => call.url.includes('/order/v1.0/orders/order-a'))!.method, 'GET');
});

test('iFood catalog sync without merchantId sends nothing (no invented merchant addressing)', async () => {
  const stub = stubFetch(() => jsonResponse(202, {}));
  const provider = new IfoodProvider(stub.fetch, loader(creds));
  await provider.syncProduct({ code: 'X', price: '1.00', active: true }, { tenantId: 't1' });
  assert.equal(stub.calls.length, 0);
  const provider2 = new IfoodProvider(stub.fetch, loader(null));
  await provider2.syncProduct({ code: 'X', price: '1.00', active: true }, { tenantId: 't1' });
  assert.equal(stub.calls.length, 0, 'no credentials: no catalog call either');
});

test('iFood catalog sync failures are logged, never thrown (product save is not blocked)', async () => {
  const stub = stubFetch(call => call.url.includes('/authentication/') ? tokenResponse() : jsonResponse(500, { message: 'boom' }));
  const provider = new IfoodProvider(stub.fetch, loader({ ...creds, merchantId: 'merchant-1' }));
  await assert.doesNotReject(() => provider.syncProduct({ code: 'X', price: '1.00', active: true }, { tenantId: 't1' }));
  assert.equal(stub.calls.filter(call => call.url.includes('/catalog/')).length, 2, 'both catalog operations are attempted independently');
});

test('iFood adapter: a provider failure is logged, never thrown (sales flow is not blocked)', async () => {
  const stub = stubFetch(call => call.url.includes('/authentication/') ? new Response('boom', { status: 500 }) : jsonResponse(202, {}));
  const provider = new IfoodProvider(stub.fetch, loader(creds));
  await assert.doesNotReject(() => provider.sendStatusUpdate('order-9', 'READY', { tenantId: 't1' }));
});

test('iFood adapter: 409/400 answers are accepted as already-processed (idempotency), without retry storms', async () => {
  const stub = stubFetch(call => call.url.includes('/authentication/') ? tokenResponse() : jsonResponse(409, { code: 'ALREADY', message: 'order already confirmed' }));
  const provider = new IfoodProvider(stub.fetch, loader(creds));
  await assert.doesNotReject(() => provider.sendStatusUpdate('order-10', 'PREPARING', { tenantId: 't1' }));
  assert.equal(stub.calls.filter(call => call.url.includes('/confirm')).length, 1, 'no blind retry after 409');
  assert.equal(stub.calls.filter(call => call.url.includes('/startPreparation')).length, 0, 'startPreparation is only sent after a confirmed accept');
});