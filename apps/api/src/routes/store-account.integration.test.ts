import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { saveSettingsSection } from '../lib/settings';
import { accessCode } from '../lib/account-code';
import { signCustomerToken } from '../lib/store-account';
import { WhatsappSessionManager } from '../lib/whatsapp-sessions';
import { emptyStats, type TransportHandlers, type TransportStats, type WaTransport } from '../lib/whatsapp-transport';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Its own file: its own process, its own rate limiter.
const enabled = process.env.RUN_DB_TESTS === '1';
const suffix = () => randomBytes(4).toString('hex');

class FakeTransport implements WaTransport {
  handlers!: TransportHandlers; sent: { jid: string; text: string }[] = [];
  async start(handlers: TransportHandlers) { this.handlers = handlers; }
  async sendText(jid: string, text: string, options?: { messageId?: string }) { this.sent.push({ jid, text }); return options?.messageId ?? `out-${this.sent.length}`; }
  newMessageId() { return `CODE${this.sent.length + 1}`; }
  async resolveJid(digits: string) { return `${digits}@s.whatsapp.net`; }
  async stop() { /* nothing to close */ }
  stats(): TransportStats { return emptyStats(); }
}
async function waitFor<T>(check: () => Promise<T | null | false | undefined>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const value = await check(); if (value) return value; if (Date.now() > end) throw new Error('waitFor timeout'); await new Promise(resolve => setTimeout(resolve, 25)); }
}

test('virtual store account: code by WhatsApp, own data only, VIP class, cashback as coupon', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'v'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 4).toString('base64');
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, route: string, token?: string, body?: unknown) => {
    const response = await fetch(base + route, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: (response.status === 204 ? null : await response.json().catch(() => null)) as any };
  };
  const id = suffix();
  const makeTenant = async (label: string) => {
    const tenant = await prisma.tenant.create({ data: { name: `${label} ${id}`, slug: `${label.toLowerCase()}-${id}`, status: 'ACTIVE' } });
    const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
    const user = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Gerente', email: `gerente-${label.toLowerCase()}-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
    return { tenant, unit, staff: signAccessToken({ userId: user.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN }) };
  };
  const A = await makeTenant('Conta'); const B = await makeTenant('Outra'); const C = await makeTenant('Zap');
  const lockId = `lock-account-${id}`;
  let fake!: FakeTransport;
  const manager = new WhatsappSessionManager(prisma, { lockId, tenantIds: [C.tenant.id], identity: { pid: 7002, host: 'test' }, factory: () => { fake = new FakeTransport(); return fake; }, sleep: async () => undefined, log: () => undefined });
  t.after(async () => {
    await manager.stop();
    await prisma.whatsappManager.deleteMany({ where: { id: lockId } });
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.order.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id, C.tenant.id] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [A.tenant.id, B.tenant.id, C.tenant.id] } } });
    await prisma.$disconnect();
  });

  const slugA = A.tenant.slug; const slugB = B.tenant.slug;
  const phones = { maria: `119${id.replace(/\D/g, '').padEnd(4, '7').slice(0, 4)}6666`, joao: `119${id.replace(/\D/g, '').padEnd(4, '5').slice(0, 4)}5555`, stranger: '11900000000' };
  const maria = await prisma.customer.create({ data: { tenantId: A.tenant.id, name: 'Maria Silva', phone: phones.maria, loyaltyPoints: 250 } });
  const joao = await prisma.customer.create({ data: { tenantId: A.tenant.id, name: 'João', phone: phones.joao } });
  const pedro = await prisma.customer.create({ data: { tenantId: A.tenant.id, name: 'Pedro', phone: '11955554444' } });
  const ana = await prisma.customer.create({ data: { tenantId: A.tenant.id, name: 'Ana', phone: '11955553333' } });
  const mariaOfB = await prisma.customer.create({ data: { tenantId: B.tenant.id, name: 'Outra Maria', phone: phones.maria, loyaltyPoints: 7 } });
  const CODE = id.toUpperCase(); // order codes are upper case in the real system
  const sale = (tenantId: string, unitId: string, customerId: string, code: string, total: number, status: 'COMPLETED' | 'OPEN' = 'COMPLETED') => prisma.order.create({ data: { tenantId, unitId, customerId, code, channel: 'TAKEAWAY', status, subtotal: total, total } });
  for (let index = 0; index < 5; index += 1) await sale(A.tenant.id, A.unit.id, maria.id, `M${CODE}${index}`, 200);
  await sale(A.tenant.id, A.unit.id, pedro.id, `P${CODE}`, 10);
  await sale(A.tenant.id, A.unit.id, ana.id, `N${CODE}`, 10);
  await sale(B.tenant.id, B.unit.id, mariaOfB.id, `B${CODE}`, 30);
  const product = await prisma.product.create({ data: { tenantId: A.tenant.id, name: 'Artesanal', price: 30 } });
  const connect = (tenantId: string) => prisma.whatsappSession.upsert({ where: { tenantId }, create: { tenantId, desired: 'CONNECTED', status: 'CONNECTED', heartbeatAt: new Date() }, update: { desired: 'CONNECTED', status: 'CONNECTED', heartbeatAt: new Date() } });
  const codes = (tenantId: string) => prisma.whatsappMessage.findMany({ where: { tenantId, template: 'account_code' }, orderBy: { createdAt: 'asc' } });
  const login = async (slug: string, phone: string, tenantId: string, customerPhone = phone) => (await call('POST', `/public/store/${slug}/account/session`, undefined, { phone, code: accessCode(tenantId, customerPhone) }));

  await t.test('the code is offered only when WhatsApp can deliver it, and asking never reveals who is a customer', async () => {
    assert.deepEqual((await call('GET', `/public/store/${slugA}/account/availability`)).body, { codeByWhatsapp: false });
    assert.deepEqual([(await call('POST', `/public/store/${slugA}/account/code`, undefined, { phone: phones.maria })).status, (await call('POST', `/public/store/${slugA}/account/code`, undefined, { phone: phones.maria })).body.message], [503, 'CODE_CHANNEL_UNAVAILABLE']);
    assert.equal((await codes(A.tenant.id)).length, 0, 'nothing is queued while the channel is down');
    await connect(A.tenant.id);
    assert.deepEqual((await call('GET', `/public/store/${slugA}/account/availability`)).body, { codeByWhatsapp: true });
    assert.equal((await call('POST', `/public/store/${slugA}/account/code`, undefined, { phone: 'abc' })).status, 400);
    assert.equal((await call('GET', `/public/store/nao-existe/account/availability`)).status, 404);

    const known = await call('POST', `/public/store/${slugA}/account/code`, undefined, { phone: phones.maria });
    const unknown = await call('POST', `/public/store/${slugA}/account/code`, undefined, { phone: phones.stranger });
    assert.deepEqual([known.status, unknown.status], [202, 202]);
    assert.deepEqual(known.body, unknown.body, 'same answer for a customer and for a stranger');
    const queued = await codes(A.tenant.id);
    assert.equal(queued.length, 1, 'only the real customer gets a message');
    assert.equal(queued[0].toPhone, phones.maria);
    assert.deepEqual(queued[0].payload, { restaurante: A.tenant.name, codigo: accessCode(A.tenant.id, phones.maria) });
    assert.equal(accessCode(A.tenant.id, phones.maria) === accessCode(B.tenant.id, phones.maria), false, 'the same phone has another code at another restaurant');
    // three requests per phone every 15 minutes (the first one is above)
    for (let again = 0; again < 2; again += 1) assert.equal((await call('POST', `/public/store/${slugA}/account/code`, undefined, { phone: phones.maria })).status, 202);
    assert.equal((await call('POST', `/public/store/${slugA}/account/code`, undefined, { phone: phones.maria })).body.message, 'TOO_MANY_CODES');
  });

  await t.test('a wrong code never opens the account and five wrong tries lock the phone, even for the right code', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await call('POST', `/public/store/${slugA}/account/session`, undefined, { phone: phones.joao, code: '000000' === accessCode(A.tenant.id, phones.joao) ? '111111' : '000000' });
      assert.deepEqual([wrong.status, wrong.body.message], [401, 'INVALID_CODE']);
    }
    assert.equal((await login(slugA, phones.joao, A.tenant.id)).status, 429, 'locked, even with the right code');
    assert.equal((await call('POST', `/public/store/${slugA}/account/session`, undefined, { phone: phones.stranger, code: accessCode(A.tenant.id, phones.stranger) })).status, 401, 'a code for a phone that is no customer opens nothing');
    assert.equal((await call('POST', `/public/store/${slugA}/account/session`, undefined, { phone: phones.maria, code: accessCode(B.tenant.id, phones.maria) })).status, 401, 'the code of another restaurant is worth nothing');
    assert.equal((await call('POST', `/public/store/${slugA}/account/session`, undefined, { phone: phones.maria, code: '12' })).status, 400);
  });

  let mariaToken = '';
  await t.test('the account shows the customer, the VIP class, the cashback and the orders — only their own', async () => {
    const session = await login(slugA, phones.maria, A.tenant.id);
    assert.equal(session.status, 200);
    mariaToken = session.body.token;
    const account = await call('GET', `/public/store/${slugA}/account`, mariaToken);
    assert.equal(account.status, 200);
    assert.deepEqual([account.body.customer.name, account.body.customer.phone, account.body.customer.document, account.body.customer.hasDocument], ['Maria Silva', phones.maria, null, false]);
    assert.deepEqual([account.body.segment.key, account.body.segment.label, account.body.segment.orders, account.body.segment.spent], ['VIP', 'Cliente VIP', 5, 1000]);
    assert.match(account.body.segment.rule, /5 ou mais pedidos/);
    assert.deepEqual(account.body.loyalty, { enabled: true, points: 250, cashback: 12.5, minRedeemPoints: 100, canRedeem: true, missingPoints: 0, valuePerPoint: 0.05, couponValidDays: 30 });
    assert.equal(account.body.orders.length, 5);
    assert.equal(account.body.orders[0].state, 'COMPLETED');
    const first = account.body.orders[0];
    assert.equal((await call('GET', `/public/store/${slugA}/orders/${first.code}?token=${first.trackingToken}`)).status, 200, 'the link of each order opens its tracking');
    assert.deepEqual(account.body.coupons, []);

    // someone else's records never appear
    const other = await call('GET', `/public/store/${slugB}/account`, signCustomerToken(B.tenant.id, mariaOfB.id));
    assert.deepEqual([other.status, other.body.customer.name, other.body.loyalty.points, other.body.orders.length, other.body.segment.orders], [200, 'Outra Maria', 7, 1, 1]);
    assert.equal(JSON.stringify(other.body).includes(`M${CODE}`), false);
    const joaoView = await call('GET', `/public/store/${slugA}/account`, signCustomerToken(A.tenant.id, joao.id));
    assert.deepEqual([joaoView.body.segment.key, joaoView.body.segment.orders, joaoView.body.orders.length, joaoView.body.loyalty.canRedeem], ['INACTIVE', 0, 0, false]);

    // what is not a customer session is refused
    assert.equal((await call('GET', `/public/store/${slugA}/account`)).status, 401);
    assert.equal((await call('GET', `/public/store/${slugA}/account`, 'garbage')).status, 401);
    assert.equal((await call('GET', `/public/store/${slugA}/account`, A.staff)).status, 401, 'a staff token is not a customer');
    assert.equal((await call('GET', `/public/store/${slugB}/account`, mariaToken)).status, 401, 'the token of one restaurant does not open another');
    assert.equal((await call('GET', `/customers`, mariaToken)).status, 401, 'a customer token opens no staff route');
  });

  await t.test('the customer corrects their own data: CPF validated and shown masked, the phone stays', async () => {
    assert.equal((await call('PATCH', `/public/store/${slugA}/account`, mariaToken, { document: '123.456.789-00' })).body.message, 'INVALID_DOCUMENT');
    const changed = await call('PATCH', `/public/store/${slugA}/account`, mariaToken, { name: 'Maria S. Souza', document: '529.982.247-25', address: 'Rua das Flores, 10', phone: '11000000000' });
    assert.equal(changed.status, 200);
    assert.deepEqual([changed.body.customer.name, changed.body.customer.document, changed.body.customer.hasDocument, changed.body.customer.address], ['Maria S. Souza', '***.***.***-25', true, 'Rua das Flores, 10']);
    const stored = await prisma.customer.findUniqueOrThrow({ where: { id: maria.id } });
    assert.deepEqual([stored.document, stored.phone], ['52998224725', phones.maria]);
    assert.equal(JSON.stringify(changed.body).includes('52998224725'), false, 'the full CPF is never sent back');
    assert.equal((await call('PATCH', `/public/store/${slugA}/account`, mariaToken, { document: null })).body.customer.hasDocument, false);
    assert.equal((await call('PATCH', `/public/store/${slugA}/account`, mariaToken, { name: 'x' })).status, 400);
  });

  await t.test('cashback becomes a single-use coupon that the checkout accepts', async () => {
    assert.equal((await call('POST', `/public/store/${slugA}/account/redeem`, mariaToken, { points: 50 })).body.message, 'BELOW_MINIMUM');
    assert.equal((await call('POST', `/public/store/${slugA}/account/redeem`, mariaToken, { points: 5000 })).body.message, 'INSUFFICIENT');
    assert.equal((await call('POST', `/public/store/${slugA}/account/redeem`, undefined, { points: 100 })).status, 401);
    const redeemed = await call('POST', `/public/store/${slugA}/account/redeem`, mariaToken, { points: 200 });
    assert.equal(redeemed.status, 201);
    assert.match(redeemed.body.coupon.code, /^FID-[0-9A-F]{8}$/);
    assert.deepEqual([Number(redeemed.body.coupon.value), redeemed.body.balance, redeemed.body.account.loyalty.points, redeemed.body.account.loyalty.canRedeem], [10, 50, 50, false]);
    assert.deepEqual(redeemed.body.account.coupons.map((coupon: any) => coupon.code), [redeemed.body.coupon.code]);
    const entry = await prisma.loyaltyEntry.findFirstOrThrow({ where: { tenantId: A.tenant.id, customerId: maria.id, type: 'REDEEM' } });
    assert.deepEqual([entry.points, entry.actorUserId, entry.couponCode], [-200, null, redeemed.body.coupon.code]);
    const quote = await call('POST', `/public/store/${slugA}/quote`, undefined, { fulfillment: 'TAKEAWAY', items: [{ productId: product.id, quantity: 2 }], couponCode: redeemed.body.coupon.code });
    assert.equal(quote.status, 200);
    assert.deepEqual([Number(quote.body.discount), quote.body.coupon.code], [10, redeemed.body.coupon.code]);
    assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: maria.id } })).loyaltyPoints, 50);
  });

  await t.test('the code really arrives on the customer WhatsApp, in words, and opens the account — even with the automatic messages switched off', async () => {
    await prisma.customer.create({ data: { tenantId: C.tenant.id, name: 'Carla', phone: '66999123456' } });
    await saveSettingsSection(prisma, C.tenant.id, 'whatsapp', { botEnabled: false, autoMessagesEnabled: false });
    await prisma.whatsappSession.upsert({ where: { tenantId: C.tenant.id }, create: { tenantId: C.tenant.id, desired: 'CONNECTED' }, update: { desired: 'CONNECTED' } });
    await manager.tick();
    fake.handlers.onOpen({ phone: '5566900007777', name: 'Cantina' });
    await waitFor(async () => (await prisma.whatsappSession.findUnique({ where: { tenantId: C.tenant.id } }))?.status === 'CONNECTED' && true);
    assert.deepEqual((await call('GET', `/public/store/${C.tenant.slug}/account/availability`)).body, { codeByWhatsapp: true });
    assert.equal((await call('POST', `/public/store/${C.tenant.slug}/account/code`, undefined, { phone: '(66) 99912-3456' })).status, 202);
    assert.deepEqual(await manager.processOutbox(), { sent: 1, failed: 0 });
    assert.equal(fake.sent[0].jid, '5566999123456@s.whatsapp.net');
    const code = /\*(\d{6})\*/.exec(fake.sent[0].text)?.[1];
    assert.ok(code, fake.sent[0].text);
    assert.match(fake.sent[0].text, new RegExp(`Zap ${id}.*\\*${code}\\*[\\s\\S]*10 minutos`));
    const session = await call('POST', `/public/store/${C.tenant.slug}/account/session`, undefined, { phone: '66999123456', code });
    assert.equal(session.status, 200);
    assert.equal((await call('GET', `/public/store/${C.tenant.slug}/account`, session.body.token)).body.customer.name, 'Carla');
    // a code that waited too long in the queue is not sent any more
    await call('POST', `/public/store/${C.tenant.slug}/account/code`, undefined, { phone: '66999123456' });
    await prisma.whatsappMessage.updateMany({ where: { tenantId: C.tenant.id, template: 'account_code', status: 'QUEUED' }, data: { createdAt: new Date(Date.now() - 11 * 60_000) } });
    assert.deepEqual(await manager.processOutbox(), { sent: 0, failed: 1 });
    assert.equal(fake.sent.length, 1);
  });
});
