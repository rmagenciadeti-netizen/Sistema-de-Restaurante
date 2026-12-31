import test from 'node:test';
import assert from 'node:assert/strict';
import { WhatsappCloudProvider, whatsappProviderFromEnv } from './whatsapp-cloud';
import { classifyDeliveryError } from './delivery-errors';

const templates = { order_ready: { name: 'pedido_pronto', language: 'pt_BR', params: ['customerName', 'orderCode'] } };

test('sends an approved template with ordered body parameters and returns the provider message id', async () => {
  let call: { url: string; init: RequestInit } | undefined;
  const provider = new WhatsappCloudProvider({ token: 'tok', phoneNumberId: '123', templates, fetchImpl: (async (url: string, init: RequestInit) => { call = { url, init }; return new Response(JSON.stringify({ messages: [{ id: 'wamid.X' }] }), { status: 200 }); }) as typeof fetch });
  const result = await provider.send({ id: '1', tenantId: 't', toPhone: '5511999990001', template: 'order_ready', payload: { orderCode: 'P-9', customerName: 'Maria' } });
  assert.equal(result.providerRef, 'wamid.X');
  assert.match(call!.url, /graph\.facebook\.com\/v[\d.]+\/123\/messages$/);
  assert.equal((call!.init.headers as Record<string, string>).authorization, 'Bearer tok');
  const body = JSON.parse(call!.init.body as string);
  assert.equal(body.to, '5511999990001');
  assert.deepEqual(body.template.components[0].parameters.map((p: any) => p.text), ['Maria', 'P-9']);
});

test('unknown templates and API errors are surfaced instead of being treated as sent', async () => {
  const failing = new WhatsappCloudProvider({ token: 't', phoneNumberId: '1', templates, fetchImpl: (async () => new Response(JSON.stringify({ error: { message: 'Invalid token' } }), { status: 401 })) as typeof fetch });
  // Use a valid Brazilian phone number so normalization passes and the API error is tested
  await assert.rejects(failing.send({ id: '1', tenantId: 't', toPhone: '5511999990001', template: 'order_ready', payload: {} }), /401.*Invalid token/);
  await assert.rejects(failing.send({ id: '1', tenantId: 't', toPhone: '5511999990001', template: 'missing', payload: {} }), /TEMPLATE_NOT_CONFIGURED/);
});

test('a message that carries its own text goes as free text, never as a template', async () => {
  let sent: any;
  const provider = new WhatsappCloudProvider({ token: 't', phoneNumberId: '1', templates: {}, fetchImpl: (async (_url: unknown, init: RequestInit) => { sent = JSON.parse(String(init.body)); return new Response(JSON.stringify({ messages: [{ id: 'wamid.free' }] })); }) as typeof fetch });
  assert.deepEqual(await provider.send({ id: '1', tenantId: 't', toPhone: '6692036329', template: 'free_text', payload: { text: 'Feliz aniversário, Maria!' } }), { providerRef: 'wamid.free' });
  assert.deepEqual([sent.type, sent.text.body, sent.to], ['text', 'Feliz aniversário, Maria!', '5566992036329']);
});

test('bad-request and the official 24h window are diagnosed instead of UNKNOWN', () => {
  assert.equal(classifyDeliveryError('bad-request'), 'BAD_REQUEST');
  assert.equal(classifyDeliveryError('WhatsApp API error 400: Re-engagement message (code 131047)'), 'OUTSIDE_WINDOW');
});

test('provider is only created when fully configured', () => {
  assert.equal(whatsappProviderFromEnv({}), null);
  assert.ok(whatsappProviderFromEnv({ WHATSAPP_TOKEN: 'a', WHATSAPP_PHONE_NUMBER_ID: 'b', WHATSAPP_TEMPLATES: JSON.stringify(templates) }));
  assert.throws(() => whatsappProviderFromEnv({ WHATSAPP_TOKEN: 'a', WHATSAPP_PHONE_NUMBER_ID: 'b', WHATSAPP_TEMPLATES: '{bad' }), /valid JSON/);
});
