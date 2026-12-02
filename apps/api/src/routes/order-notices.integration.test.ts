import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { saveSettingsSection } from '../lib/settings';
import { setAiProvider } from '../lib/ai-provider';
import { placeStoreOrder } from '../lib/store-order';
import { WhatsappSessionManager } from '../lib/whatsapp-sessions';
import { emptyStats, type TransportHandlers, type TransportStats, type WaTransport } from '../lib/whatsapp-transport';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Its own file: its own process, its own rate limiter.
const enabled = process.env.RUN_DB_TESTS === '1';
const suffix = () => randomBytes(4).toString('hex');

class FakeTransport implements WaTransport {
  handlers!: TransportHandlers; sent: { jid: string; text: string; messageId?: string }[] = []; private ids = 0;
  async start(handlers: TransportHandlers) { this.handlers = handlers; }
  async sendText(jid: string, text: string, options?: { messageId?: string }) { this.sent.push({ jid, text, messageId: options?.messageId }); return options?.messageId ?? `out-${this.sent.length}`; }
  newMessageId() { this.ids += 1; return `NOTICE${this.ids}`; }
  async resolveJid(digits: string) { return `${digits}@s.whatsapp.net`; }
  async stop() { /* nothing to close */ }
  stats(): TransportStats { return emptyStats(); }
}
async function waitFor<T>(check: () => Promise<T | null | false | undefined>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const value = await check(); if (value) return value; if (Date.now() > end) throw new Error('waitFor timeout'); await new Promise(resolve => setTimeout(resolve, 25)); }
}

test('digital menu: every step of the order reaches the phone registered on it, even from a customer who never wrote to the restaurant', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'n'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 6).toString('base64');
  process.env.WHATSAPP_BATCH_WAIT_MS = '0';
  setAiProvider(undefined);
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, route: string, token?: string, body?: unknown) => {
    const response = await fetch(base + route, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: (response.status === 204 ? null : await response.json().catch(() => null)) as any };
  };
  const id = suffix();
  const tenant = await prisma.tenant.create({ data: { name: `Cardápio ${id}`, slug: `cardapio-${id}`, status: 'ACTIVE' } });
  const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  const user = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Gerente', email: `gerente-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const admin = signAccessToken({ userId: user.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN });
  const pizza = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pizza Calabresa', price: 40 } });
  const soda = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Coca-Cola 2L', price: 9.9 } });
  await saveSettingsSection(prisma, tenant.id, 'store', { allowBuyWhenClosed: true });
  const fulfillment = (extra: object = {}) => saveSettingsSection(prisma, tenant.id, 'fulfillment', { allowDelivery: true, allowPickup: true, deliveryFeeMode: 'SINGLE', singleFee: 10, estimatedTime: true, deliveryMinutes: 50, pickupMinutes: 30, ...extra });
  await fulfillment();
  await saveSettingsSection(prisma, tenant.id, 'whatsapp', { botEnabled: true, autoMessagesEnabled: true, replyDelaySeconds: 0, humanizeTyping: false });
  const lockId = `lock-notices-${id}`;
  let fake!: FakeTransport;
  const manager = new WhatsappSessionManager(prisma, { lockId, tenantIds: [tenant.id], identity: { pid: 7001, host: 'test' }, factory: () => { fake = new FakeTransport(); return fake; }, sleep: async () => undefined, log: () => undefined });
  t.after(async () => {
    await manager.stop();
    await prisma.whatsappManager.deleteMany({ where: { id: lockId } });
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.order.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });
  await prisma.whatsappSession.upsert({ where: { tenantId: tenant.id }, create: { tenantId: tenant.id, desired: 'CONNECTED' }, update: { desired: 'CONNECTED' } });
  await manager.tick();
  fake.handlers.onOpen({ phone: '5566900007777', name: 'Cantina' });
  await waitFor(async () => (await prisma.whatsappSession.findUnique({ where: { tenantId: tenant.id } }))?.status === 'CONNECTED' && true);

  const MARIA = '(66) 99912-3456'; const MARIA_JID = '5566999123456@s.whatsapp.net';
  const place = (extra: object = {}) => call('POST', `/public/store/${tenant.slug}/orders`, undefined, { fulfillment: 'DELIVERY', customer: { name: 'Maria Silva', phone: MARIA }, address: 'Rua das Flores, 123 - Centro', notes: 'Tocar a campainha', items: [{ productId: pizza.id, quantity: 2 }, { productId: soda.id, quantity: 1, notes: 'gelada' }], ...extra });
  const orderOf = (placed: { body: any }) => prisma.order.findFirstOrThrow({ where: { tenantId: tenant.id, code: placed.body.code } });
  const queued = (orderId: string) => prisma.whatsappMessage.findMany({ where: { tenantId: tenant.id, orderId }, orderBy: { createdAt: 'asc' } });
  const setStatus = (orderId: string, status: string) => call('PATCH', `/orders/${orderId}/status`, admin, { status });
  const lastSent = () => fake.sent[fake.sent.length - 1];
  let first: { id: string; label: string };

  await t.test('the order placed in the digital menu is announced with its details to the phone on the order, though nobody ever wrote to the restaurant', async () => {
    assert.equal(await prisma.whatsappConversation.count({ where: { tenantId: tenant.id } }), 0, 'no conversation exists: this customer never started one');
    const placed = await place();
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    assert.equal(placed.body.whatsappUpdates, true, 'the confirmation can promise the updates: messages are on and the number is connected');
    const order = await orderOf(placed); first = { id: order.id, label: `#${placed.body.number}` };
    const rows = await queued(order.id);
    assert.deepEqual(rows.map(row => [row.template, row.toPhone, row.status]), [['order_received', '66999123456', 'QUEUED']]);
    assert.deepEqual(await manager.processOutbox(), { sent: 1, failed: 0 });
    assert.equal(fake.sent.length, 1); assert.equal(lastSent().jid, MARIA_JID, 'sent to the number typed at checkout, with the country code and checked on WhatsApp');
    const text = lastSent().text;
    for (const part of [`Recebemos seu pedido *${first.label}* no Cardápio ${id}`, '*Entrega* — Rua das Flores, 123 - Centro', '⏱️ Previsão: cerca de 50 min', '• 2x Pizza Calabresa — Obs.: Tocar a campainha', '• 1x Coca-Cola 2L — gelada', 'Taxa de entrega: R$ 10,00', '*Total:* R$ 99,90']) assert.ok(text.includes(part), `${part}\n---\n${text}`);
    const conversation = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid: MARIA_JID } });
    assert.equal(conversation.phone, '5566999123456');
    const history = await prisma.whatsappChatMessage.findMany({ where: { conversationId: conversation.id } });
    assert.deepEqual(history.map(row => [row.direction, row.source, row.status]), [['OUT', 'AUTO', 'SENT']], 'the notice is in the conversation history, and the customer wrote nothing');
  });

  await t.test('each update of the order is sent as it happens, in order, to the same number', async () => {
    assert.equal((await setStatus(first.id, 'PREPARING')).status, 200);
    assert.deepEqual(await manager.processOutbox(), { sent: 1, failed: 0 });
    assert.equal(lastSent().text, `Maria, seu pedido *${first.label}* já está em preparo! 👨‍🍳\n⏱️ Previsão: cerca de 50 min`);
    assert.equal((await setStatus(first.id, 'READY')).status, 200);
    await manager.processOutbox();
    assert.equal(lastSent().text, `Maria, seu pedido *${first.label}* está pronto! ✅ Assim que o entregador sair, avisamos você por aqui.`);
    const dispatched = await call('POST', `/delivery/orders/${first.id}/dispatch`, admin, { courierName: 'João' });
    assert.equal(dispatched.status, 200, JSON.stringify(dispatched.body));
    await manager.processOutbox();
    assert.equal(lastSent().text, `Maria, seu pedido *${first.label}* saiu para entrega com João. 🛵\n📍 Rua das Flores, 123 - Centro`);
    assert.equal((await setStatus(first.id, 'COMPLETED')).status, 200);
    await manager.processOutbox();
    const done = lastSent().text;
    assert.ok(done.startsWith(`Pedido *${first.label}* finalizado. Obrigado, Maria! 💛`) && done.includes('• 2x Pizza Calabresa') && done.includes('*Total:* R$ 99,90'), done);
    assert.equal(fake.sent.length, 5); assert.ok(fake.sent.every(entry => entry.jid === MARIA_JID));
    assert.deepEqual((await queued(first.id)).map(row => [row.template, row.status]), [['order_received', 'SENT'], ['order_preparing', 'SENT'], ['order_ready', 'SENT'], ['order_out_for_delivery', 'SENT'], ['order_completed', 'SENT']]);
    const history = await prisma.whatsappChatMessage.findMany({ where: { tenantId: tenant.id, conversation: { jid: MARIA_JID } } });
    assert.equal(history.filter(row => row.direction === 'OUT' && row.source === 'AUTO').length, 5, 'every update is in the conversation history');
    assert.equal(history.filter(row => row.direction === 'IN').length, 0);
  });

  await t.test('when the customer asks, the robot answers with the live status of that same order', async () => {
    const second = await place(); assert.equal(second.status, 201);
    const order = await orderOf(second); assert.equal((await setStatus(order.id, 'PREPARING')).status, 200);
    await manager.processOutbox();
    const before = fake.sent.length;
    fake.handlers.onMessage({ jid: MARIA_JID, phone: '5566999123456', name: 'Maria', text: 'cadê meu pedido?', id: `ask-${suffix()}`, timestamp: Math.floor(Date.now() / 1000) });
    const answer = await waitFor(async () => fake.sent.slice(before).find(entry => entry.text.includes('Status:')));
    assert.ok(answer.text.includes(`Pedido *#${second.body.number}*`) && answer.text.includes('*Em preparo*'), answer.text);
    assert.equal(answer.jid, MARIA_JID);
  });

  await t.test('a pickup order says so, and a cancelled one is told too', async () => {
    const placed = await place({ fulfillment: 'TAKEAWAY', address: undefined, customer: { name: 'João Pedro', phone: '66988001122' } });
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    const order = await orderOf(placed); const label = `#${placed.body.number}`; const JOAO = '5566988001122@s.whatsapp.net';
    await manager.processOutbox();
    const received = lastSent();
    assert.equal(received.jid, JOAO);
    assert.ok(received.text.includes('*Retirada no local*') && received.text.includes('⏱️ Previsão: cerca de 30 min') && received.text.includes('*Total:* R$ 89,90') && !received.text.includes('Taxa de entrega'), received.text);
    assert.equal((await setStatus(order.id, 'CANCELLED')).status, 200);
    await manager.processOutbox();
    assert.equal(lastSent().text, `João, seu pedido *${label}* (R$ 89,90) foi cancelado. Se precisar de ajuda, responda esta mensagem.`);
  });

  await t.test('the total in the message is the final one: free delivery removes the fee before the customer is told', async () => {
    await fulfillment({ freeDeliveryMin: 50 });
    const placed = await place({ customer: { name: 'Ana Lima', phone: '66977005544' } });
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    assert.equal(Number(placed.body.deliveryFee), 0);
    await manager.processOutbox();
    const text = lastSent().text;
    assert.ok(text.includes('*Total:* R$ 89,90') && !text.includes('Taxa de entrega'), text);
    await fulfillment({ freeDeliveryMin: 0 });
  });

  await t.test('the restaurant decides: a message it turned off is not sent, a customer who asked to stop receives nothing, all messages off sends nothing', async () => {
    await prisma.whatsappAutoMessage.create({ data: { tenantId: tenant.id, key: 'order_preparing', enabled: false, body: '{{nome}}, em preparo.' } });
    const quiet = await place({ customer: { name: 'Carlos Dias', phone: '66966004433' } }); const quietOrder = await orderOf(quiet);
    await setStatus(quietOrder.id, 'PREPARING'); await setStatus(quietOrder.id, 'READY');
    assert.deepEqual((await queued(quietOrder.id)).map(row => row.template), ['order_received', 'order_ready'], 'the disabled step is skipped, the others are not');
    await prisma.whatsappAutoMessage.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.whatsappConversation.create({ data: { tenantId: tenant.id, jid: '5566955003322@s.whatsapp.net', phone: '5566955003322', optOut: true } });
    const stopped = await place({ customer: { name: 'Rita Souza', phone: '66955003322' } }); const stoppedOrder = await orderOf(stopped);
    await setStatus(stoppedOrder.id, 'PREPARING');
    assert.equal((await queued(stoppedOrder.id)).length, 0);
    await saveSettingsSection(prisma, tenant.id, 'whatsapp', { botEnabled: true, autoMessagesEnabled: false, replyDelaySeconds: 0, humanizeTyping: false });
    const off = await place({ customer: { name: 'Bia Costa', phone: '66944002211' } }); await setStatus((await orderOf(off)).id, 'PREPARING');
    assert.equal(await prisma.whatsappMessage.count({ where: { tenantId: tenant.id, toPhone: '66944002211' } }), 0);
    assert.equal(off.body.whatsappUpdates, false, 'with the messages off the confirmation promises nothing');
    await saveSettingsSection(prisma, tenant.id, 'whatsapp', { botEnabled: true, autoMessagesEnabled: true, replyDelaySeconds: 0, humanizeTyping: false });
  });

  await t.test('the confirmation only promises updates the restaurant can really send: not with the number logged out, not with a connection that stopped reporting', async () => {
    const session = (data: object) => prisma.whatsappSession.update({ where: { tenantId: tenant.id }, data });
    await session({ status: 'LOGGED_OUT' });
    assert.equal((await place({ customer: { name: 'Gil Matos', phone: '66900112233' } })).body.whatsappUpdates, false);
    await session({ status: 'CONNECTED', heartbeatAt: new Date(Date.now() - 10 * 60_000) });
    assert.equal((await place({ customer: { name: 'Gil Matos', phone: '66900112233' } })).body.whatsappUpdates, false);
    await session({ status: 'CONNECTED', heartbeatAt: new Date() });
    assert.equal((await place({ customer: { name: 'Gil Matos', phone: '66900112233' } })).body.whatsappUpdates, true);
  });

  await t.test('who is never messaged: customers of a marketplace order (the marketplace tells them) and, with the PDV switch off, customers of orders typed in by staff', async () => {
    const marketplace = await place({ customer: { name: 'Davi Alves', phone: '66933001100' } }); const marketplaceOrder = await orderOf(marketplace);
    await prisma.externalOrder.create({ data: { tenantId: tenant.id, source: 'ifood', externalId: `ext-${id}`, orderId: marketplaceOrder.id } });
    await setStatus(marketplaceOrder.id, 'PREPARING'); await setStatus(marketplaceOrder.id, 'READY');
    assert.deepEqual((await queued(marketplaceOrder.id)).map(row => row.template), ['order_received'], 'only what was queued before the order was known to come from a marketplace');
    await saveSettingsSection(prisma, tenant.id, 'pdv', { whatsappNotify: false });
    const typed = await call('POST', '/orders', admin, { unitId: unit.id, channel: 'TAKEAWAY', customerName: 'Eva Reis', customerPhone: '66922009988', items: [{ productId: pizza.id, quantity: 1 }] });
    assert.equal(typed.status, 201, JSON.stringify(typed.body));
    for (const status of ['PREPARING', 'READY', 'COMPLETED']) assert.equal((await setStatus(typed.body.id, status)).status, 200);
    assert.equal(await prisma.whatsappMessage.count({ where: { tenantId: tenant.id, orderId: typed.body.id } }), 0, 'the PDV switch "Avisar cliente por WhatsApp" silences every step of the orders staff types in');
    await saveSettingsSection(prisma, tenant.id, 'pdv', { whatsappNotify: true });
    const notified = await call('POST', '/orders', admin, { unitId: unit.id, channel: 'TAKEAWAY', customerName: 'Eva Reis', customerPhone: '66922009988', items: [{ productId: pizza.id, quantity: 1 }] });
    await setStatus(notified.body.id, 'PREPARING');
    assert.deepEqual((await queued(notified.body.id)).map(row => row.template), ['order_received', 'order_preparing']);
  });

  await t.test('an order the WhatsApp attendant took already confirmed itself in the chat: no "received" copy, but the later steps are still told', async () => {
    const taken = await placeStoreOrder(prisma, { tenantId: tenant.id, unitId: unit.id, fulfillment: 'TAKEAWAY', customer: { name: 'Fábio Neto', phone: '66911002200' }, items: [{ productId: soda.id, quantity: 1 }], origin: { provider: 'WHATSAPP', label: 'WHATSAPP_AGENT', notifyCustomer: false } });
    assert.equal(await prisma.whatsappMessage.count({ where: { tenantId: tenant.id, orderId: taken.id } }), 0);
    await setStatus(taken.id, 'PREPARING');
    assert.deepEqual((await queued(taken.id)).map(row => row.template), ['order_preparing']);
  });
});
