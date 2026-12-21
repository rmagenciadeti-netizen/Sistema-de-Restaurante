import assert from 'node:assert/strict';
import test from 'node:test';
import { CieloEcommerceProvider, createCieloProviderFromEnv } from './providers-cielo';

// fetch stub: records every call and answers by handler.
type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
const jsonResponse = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function stubFetch(handler: (call: Call) => Response) {
  const calls: Call[] = [];
  const impl = (async (url: any, init?: any) => {
    const call: Call = { url: String(url), method: init?.method ?? 'GET', headers: init?.headers ?? {}, body: init?.body };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return { calls, fetch: impl };
}
const config = { merchantId: '00000000-0000-0000-0000-000000000001', merchantKey: 'MERCHANTKEYMERCHANTKEYMERCHANTKEY', environment: 'SANDBOX' as const };

const cielo = (stub: typeof globalThis.fetch) => new CieloEcommerceProvider(stub, config);

test('Cielo PIX createCharge: official payload (Cielo2), MerchantId/Key headers, amount in cents, sanitized MerchantOrderId', async () => {
  const stub = stubFetch(() => jsonResponse(201, { MerchantOrderId: 'abc123', Payment: { PaymentId: 'pay-1', QrCodeString: '000201…', SentOrderId: 'txid-1', Status: 12, ReturnMessage: 'QRCode gerado com sucesso' } }));
  const result = await cielo(stub.fetch).createCharge({ chargeId: '6f1c2f9e-1111-2222-3333-abcdefabcdef', method: 'PIX', amount: '45.70', description: 'Pedido 12' });
  const call = stub.calls[0];
  assert.equal(call.url, 'https://apisandbox.cieloecommerce.cielo.com.br/1/sales');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers.MerchantId, config.merchantId);
  assert.equal(call.headers.MerchantKey, config.merchantKey);
  const body = JSON.parse(call.body!);
  assert.equal(body.MerchantOrderId, '6f1c2f9e111122223333abcdefabcdef'.slice(0, 25), 'uuid sanitized to alphanumerics, official 25-char limit');
  assert.equal(body.Payment.Type, 'Pix');
  assert.equal(body.Payment.Provider, 'Cielo2', 'the official Cielo2 provider for new Pix integrations');
  assert.equal(body.Payment.Amount, 4570, 'Amount is an integer in cents');
  assert.equal(body.Payment.QrCode.Expiration, 3600);
  assert.equal(result.externalRef, 'pay-1');
  assert.equal(result.qrPayload, '000201…', 'the copy-and-paste code goes to the charge');
});

test('Cielo createCharge refuses card methods (no card data in the charge flow) and never calls the API', async () => {
  const stub = stubFetch(() => jsonResponse(201, {}));
  await assert.rejects(() => cielo(stub.fetch).createCharge({ chargeId: 'c1', method: 'CREDIT_CARD', amount: '10.00', description: 'x' }), /apenas cobranças PIX/);
  assert.equal(stub.calls.length, 0);
});

test('Cielo createCharge surfaces provider refusals as errors (the route marks the charge FAILED)', async () => {
  const stub = stubFetch(() => jsonResponse(400, { Message: 'invalid amount' }));
  await assert.rejects(() => cielo(stub.fetch).createCharge({ chargeId: 'c1', method: 'PIX', amount: '10.00', description: 'x' }), /recusou a criação da cobrança \(400\)/);
});

test('Cielo webhooks are unsigned: parseWebhook always returns null (money state only via authenticated query)', () => {
  const stub = stubFetch(() => jsonResponse(200, {}));
  const instance = cielo(stub.fetch);
  assert.equal(instance.parseWebhook({ 'content-type': 'application/json' }, Buffer.from('{"PaymentId":"x","Status":2}')), null);
  assert.equal(instance.parseWebhook({}, Buffer.alloc(0)), null);
  assert.equal(stub.calls.length, 0, 'no request is needed to reject an unauthenticated webhook');
});
test('Cielo query: PAID only for the official status 2, pending stays pending, unknown status is never invented', async () => {
  const paid = stubFetch(() => jsonResponse(200, { MerchantOrderId: 'x', Payment: { PaymentId: 'pay-1', Status: 2, Amount: 4570, EndToEndId: 'E010…' } }));
  assert.deepEqual(await cielo(paid.fetch).query('pay-1'), { externalRef: 'pay-1', status: 'PAID' });
  assert.equal(paid.calls[0].url, 'https://apiquerysandbox.cieloecommerce.cielo.com.br/1/sales/pay-1', 'queries use the OFFICIAL apiquery host, not the sales host');
  assert.equal(paid.calls[0].headers.MerchantKey, config.merchantKey);
  const pending = stubFetch(() => jsonResponse(200, { Payment: { PaymentId: 'pay-1', Status: 12 } }));
  assert.equal(await cielo(pending.fetch).query('pay-1'), null, 'official 12 = pending, even after QR expiry');
  const unknown = stubFetch(() => jsonResponse(200, { Payment: { PaymentId: 'pay-1', Status: 99 } }));
  assert.equal(await cielo(unknown.fetch).query('pay-1'), null, 'unmapped official statuses never become money');
  const missing = stubFetch(() => jsonResponse(404, { Message: 'not found' }));
  assert.equal(await cielo(missing.fetch).query('pay-1'), null, 'a missing sale keeps the charge pending');
  const refused = stubFetch(() => jsonResponse(500, { Message: 'boom' }));
  await assert.rejects(() => cielo(refused.fetch).query('pay-1'), /Consulta Cielo falhou \(500\)/);
});

test('Cielo factory: registered only with both credentials; environment defaults to SANDBOX and honours PRODUCTION', () => {
  const previous = { id: process.env.CIELO_MERCHANT_ID, key: process.env.CIELO_MERCHANT_KEY, env: process.env.CIELO_ENVIRONMENT };
  try {
    delete process.env.CIELO_MERCHANT_ID; delete process.env.CIELO_MERCHANT_KEY; delete process.env.CIELO_ENVIRONMENT;
    assert.equal(createCieloProviderFromEnv(), null, 'no credentials: no adapter is registered (501 stays)');
    process.env.CIELO_MERCHANT_ID = '00000000-0000-0000-0000-000000000009'; process.env.CIELO_MERCHANT_KEY = 'KEYVALUEKEYVALUEKEYVALUEKEYVAL';
    const sandbox = createCieloProviderFromEnv();
    assert.ok(sandbox instanceof CieloEcommerceProvider);
    assert.equal(sandbox!.name, 'cielo');
    process.env.CIELO_ENVIRONMENT = 'production';
    assert.ok(createCieloProviderFromEnv() instanceof CieloEcommerceProvider, 'PRODUCTION is honoured case-insensitively');
  } finally {
    if (previous.id === undefined) delete process.env.CIELO_MERCHANT_ID; else process.env.CIELO_MERCHANT_ID = previous.id;
    if (previous.key === undefined) delete process.env.CIELO_MERCHANT_KEY; else process.env.CIELO_MERCHANT_KEY = previous.key;
    if (previous.env === undefined) delete process.env.CIELO_ENVIRONMENT; else process.env.CIELO_ENVIRONMENT = previous.env;
  }
});