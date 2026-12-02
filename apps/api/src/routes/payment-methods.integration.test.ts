import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { saveSettingsSection } from '../lib/settings';
import { crc16 } from '../lib/pix';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Its own file: its own process, its own rate limiter.
const enabled = process.env.RUN_DB_TESTS === '1';
const suffix = () => randomBytes(4).toString('hex');
const CPF = '52998224725';

// A BR Code read back: the [id, value] pairs of its first level.
function brFields(code: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (let at = 0; at < code.length;) { const length = Number(code.slice(at + 2, at + 4)); result[code.slice(at, at + 2)] = code.slice(at + 4, at + 4 + length); at += 4 + length; }
  return result;
}

test('payment methods: the digital menu and the system share one list, edited in one place, and the payments of the system know what the customer chose', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'p'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64');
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
    await saveSettingsSection(prisma, tenant.id, 'company', { tradeName: `Casa ${label}`, city: 'Sinop' });
    await saveSettingsSection(prisma, tenant.id, 'fulfillment', { allowDelivery: true, allowPickup: true, deliveryFeeMode: 'SINGLE', singleFee: 5 });
    const product = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Refrigerante', price: 10 } });
    return { tenant, unit, product, slug: tenant.slug, admin: signAccessToken({ userId: user.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN }) };
  };
  const A = await makeTenant('Casa'); const B = await makeTenant('Padrao');
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.order.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.$disconnect();
  });
  const customer = { name: 'Maria Silva', phone: '11977776666', document: CPF };
  const place = (T: typeof A, extra: object) => call('POST', `/public/store/${T.slug}/orders`, undefined, { fulfillment: 'TAKEAWAY', customer, items: [{ productId: T.product.id, quantity: 1 }], ...extra });
  const menu = async (T: typeof A) => (await call('GET', `/public/store/${T.slug}`)).body.paymentMethods as any[];
  const track = (T: typeof A, placed: { body: any }) => call('GET', `/public/store/${T.slug}/orders/${placed.body.code}?token=${placed.body.trackingToken}`);
  const rowOf = (T: typeof A, placed: { body: any }) => prisma.order.findFirstOrThrow({ where: { tenantId: T.tenant.id, code: placed.body.code } });

  await t.test('while the restaurant has registered nothing, the digital menu offers the same usual methods the cash register shows, and an order accepts them', async () => {
    const options = (await call('GET', '/payment-methods/options', B.admin)).body.items;
    const offered = await menu(B);
    assert.deepEqual(offered.map(method => method.name), ['Dinheiro', 'PIX', 'Cartão de crédito', 'Cartão de débito', 'Vale', 'Outro']);
    assert.deepEqual(offered.map(method => method.id), options.map((option: any) => option.id), 'the menu and the system read the same list');
    assert.deepEqual(offered.map(method => method.id), ['default-CASH', 'default-PIX', 'default-CREDIT_CARD', 'default-DEBIT_CARD', 'default-VOUCHER', 'default-OTHER']);
    assert.equal(await prisma.paymentMethodConfig.count({ where: { tenantId: B.tenant.id } }), 0, 'nothing is written just because the menu was read');
    const placed = await place(B, { paymentMethodId: 'default-CASH', changeFor: 50 });
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    const row = await rowOf(B, placed);
    assert.deepEqual([row.paymentMethodId, row.paymentLabel, row.paymentEquivalent, Number(row.paymentChangeFor)], ['default-CASH', 'Dinheiro', 'CASH', 50], 'the order keeps how the customer will pay and the change to bring');
    assert.equal((await place(B, { paymentMethodId: 'default-PIX', changeFor: 50 })).status, 201);
    assert.equal(Number((await rowOf(B, await place(B, { paymentMethodId: 'default-PIX', changeFor: 50 }))).paymentChangeFor ?? 0), 0, 'change is only kept for cash');
    assert.equal((await place(B, { paymentMethodId: 'default-NOPE' })).body.message, 'PAYMENT_METHOD_UNAVAILABLE');
    assert.equal((await place(B, { paymentMethodId: 'not-a-method' })).body.message, 'PAYMENT_METHOD_UNAVAILABLE');
  });

  let cash: any; let pix: any; let card: any; let counter: any;
  await t.test('what the digital menu shows of each method is edited in the system\'s own payment method form: where it is offered, its message and the Pix key', async () => {
    cash = (await call('POST', '/payment-methods', A.admin, { name: 'Dinheiro', equivalent: 'CASH', allowChange: true, storeDelivery: false, sortOrder: 1 })).body;
    pix = (await call('POST', '/payment-methods', A.admin, { name: 'Pix da casa', equivalent: 'PIX', requireDocument: true, storeNote: '  Pague pelo QR Code  ', pixKey: ' 529.982.247-25 ', sortOrder: 2 })).body;
    card = (await call('POST', '/payment-methods', A.admin, { name: 'Cartão na maquininha', equivalent: 'CREDIT_CARD', storeNote: 'Levamos a maquininha', sortOrder: 3 })).body;
    counter = (await call('POST', '/payment-methods', A.admin, { name: 'Só no balcão', equivalent: 'OTHER', showStore: false, sortOrder: 4 })).body;
    assert.deepEqual([cash.storeDelivery, cash.storePickup, pix.storeNote, pix.pixKey, card.pixKey, counter.showStore], [false, true, 'Pague pelo QR Code', '52998224725', null, false], 'saved the way the digital menu and the bank need');

    const offered = await menu(A);
    assert.deepEqual(offered.map(method => [method.name, method.delivery, method.pickup, method.note, method.payOnline]), [
      ['Dinheiro', false, true, '', false], ['Pix da casa', true, true, 'Pague pelo QR Code', true], ['Cartão na maquininha', true, true, 'Levamos a maquininha', false],
    ], 'only what is shown in the store, in the configured order, with its message; Pix with a key pays online');
    assert.equal(JSON.stringify(offered).includes('52998224725'), false, 'the key is never in the menu');
    assert.deepEqual((await call('GET', '/payment-methods/options', A.admin)).body.items.map((option: any) => [option.name, option.storeDelivery, option.payOnline]), [['Dinheiro', false, false], ['Pix da casa', true, true], ['Cartão na maquininha', true, false], ['Só no balcão', true, false]], 'the cash register reads the same configuration');

    // where it is offered decides what an order may use, for the quote and for the order
    const cart = { items: [{ productId: A.product.id, quantity: 1 }], paymentMethodId: cash.id };
    assert.deepEqual((await call('POST', `/public/store/${A.slug}/quote`, undefined, { fulfillment: 'DELIVERY', ...cart })).body.problems.map((problem: any) => problem.code), ['PAYMENT_METHOD_UNAVAILABLE']);
    assert.deepEqual((await call('POST', `/public/store/${A.slug}/quote`, undefined, { fulfillment: 'TAKEAWAY', ...cart })).body.problems, []);
    assert.equal((await place(A, { fulfillment: 'DELIVERY', address: 'Rua A, 1', paymentMethodId: cash.id })).body.message, 'PAYMENT_METHOD_UNAVAILABLE', 'cash is not offered for delivery');
    assert.equal((await place(A, { paymentMethodId: counter.id })).body.message, 'PAYMENT_METHOD_UNAVAILABLE', 'a method hidden from the store cannot be used');
    assert.equal((await place(A, { paymentMethodId: B.tenant.id })).body.message, 'PAYMENT_METHOD_UNAVAILABLE');
    // the methods of another restaurant are not usable here
    const foreign = (await call('POST', '/payment-methods', B.admin, { name: 'Pix de outra casa', equivalent: 'PIX' })).body;
    assert.equal((await place(A, { paymentMethodId: foreign.id })).body.message, 'PAYMENT_METHOD_UNAVAILABLE');
    assert.deepEqual((await menu(B)).map(method => method.name), ['Pix de outra casa'], 'registering its own method replaces the usual ones');
  });

  await t.test('editing a method is safe: a change touches only what it names, keys are checked, and the Pix key goes away with the Pix kind', async () => {
    // the old activate / deactivate button sent only {active}; it must not reset the kind, the flags or the digital menu options
    assert.equal((await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { active: false })).status, 200);
    assert.deepEqual((await menu(A)).map(method => method.name), ['Dinheiro', 'Cartão na maquininha'], 'deactivated: out of the menu');
    assert.equal((await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { active: true })).status, 200);
    const after = await prisma.paymentMethodConfig.findUniqueOrThrow({ where: { id: pix.id } });
    assert.deepEqual([after.equivalent, after.requireDocument, after.storeNote, after.pixKey, after.storeDelivery, after.storePickup, after.showStore, after.sortOrder], ['PIX', true, 'Pague pelo QR Code', '52998224725', true, true, true, 2], 'nothing else changed');
    const cashAfter = await prisma.paymentMethodConfig.findUniqueOrThrow({ where: { id: cash.id } });
    assert.deepEqual([cashAfter.allowChange, cashAfter.storeDelivery], [true, false]);

    assert.equal((await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { pixKey: '11999998888' })).body.message, 'Chave Pix inválida. Use CPF, CNPJ, e-mail, telefone com +55 e DDD ou chave aleatória.');
    assert.equal((await call('PATCH', `/payment-methods/${card.id}`, A.admin, { pixKey: 'contato@casa.com' })).body.message, 'A chave Pix só vale para formas de pagamento equivalentes a PIX.');
    assert.equal((await call('POST', '/payment-methods', A.admin, { name: 'Pix ruim', equivalent: 'PIX', pixKey: 'x' })).status, 400);
    assert.equal((await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { storeNote: 'x'.repeat(201) })).status, 400);
    assert.equal((await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { storeNote: '   ' })).body.storeNote, null, 'an empty message means none');
    assert.equal((await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { pixKey: '+55 66 99912-3456' })).body.pixKey, '+5566999123456');
    assert.equal((await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { pixKey: '' })).body.pixKey, null, 'an empty key means none');
    assert.equal((await menu(A)).find(method => method.id === pix.id).payOnline, false, 'without a key Pix is only informed');
    await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { pixKey: 'contato@casa.com' });
    assert.equal((await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { equivalent: 'OTHER' })).body.pixKey, null, 'a method that stops being Pix loses its key');
    await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { equivalent: 'PIX', pixKey: '529.982.247-25' });
    assert.equal((await call('PATCH', `/payment-methods/${pix.id}`, B.admin, { name: 'Invadida' })).status, 404, 'another restaurant cannot edit it');
  });

  let paidOrder: { body: any }; let orderId = '';
  await t.test('the order carries the chosen method to the system screens, and the customer sees it follow the payments the cash flow registers', async () => {
    paidOrder = await place(A, { paymentMethodId: pix.id, items: [{ productId: A.product.id, quantity: 2 }] });
    assert.equal(paidOrder.body.total === undefined, false, JSON.stringify(paidOrder.body));
    const row = await rowOf(A, paidOrder); orderId = row.id;
    assert.deepEqual([row.paymentMethodId, row.paymentLabel, row.paymentEquivalent, row.paymentChangeFor], [pix.id, 'Pix da casa', 'PIX', null]);
    const listed = (await call('GET', `/orders?q=${encodeURIComponent(paidOrder.body.code)}`, A.admin)).body.items.find((item: any) => item.id === orderId);
    assert.deepEqual([listed.paymentLabel, listed.paymentEquivalent], ['Pix da casa', 'PIX'], 'the order screens receive how the customer will pay');
    const cashOrder = await place(A, { paymentMethodId: cash.id, changeFor: 100 });
    assert.equal(Number((await rowOf(A, cashOrder)).paymentChangeFor), 100);
    assert.equal((await place(A, { paymentMethodId: cash.id, changeFor: 5 })).body.message, 'CHANGE_BELOW_TOTAL');

    const first = await track(A, paidOrder);
    assert.deepEqual(first.body.payment, { label: 'Pix da casa', equivalent: 'PIX', changeFor: null, status: 'PENDING', paid: 0, remaining: 20 });
    assert.deepEqual([first.body.pix.ready, first.body.pix.amount], [true, 20]);
    const top = brFields(first.body.pix.code);
    assert.equal(first.body.pix.code.slice(-4), crc16(first.body.pix.code.slice(0, -4)));
    assert.deepEqual([top['54'], brFields(top['26'])['01'], top['59']], ['20.00', '52998224725', 'CASA CASA'], 'the value, the key of the method and the restaurant');

    // the restaurant receives part of it in the cash screen, choosing the method from the system's list
    const part = await call('POST', '/cash/payments', A.admin, { orderId, method: 'PIX', methodId: pix.id, amount: 8 });
    assert.equal(part.status, 201, JSON.stringify(part.body));
    assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: part.body.payment.id } })).methodLabel, 'Pix da casa', 'the payment keeps the name of the method it was received with');
    const partial = await track(A, paidOrder);
    assert.deepEqual([partial.body.payment.status, partial.body.payment.paid, partial.body.payment.remaining], ['PARTIAL', 8, 12]);
    assert.equal(partial.body.pix.amount, 12, 'the code now asks only for what is left');
    assert.equal(brFields(partial.body.pix.code)['54'], '12.00');
    // a stale or mismatching method never makes the payment fail: it just has no name
    const noName = await call('POST', '/cash/payments', A.admin, { orderId, method: 'PIX', methodId: cash.id, amount: 2 });
    assert.equal(noName.status, 201);
    assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: noName.body.payment.id } })).methodLabel, null);
    assert.equal((await call('POST', '/cash/payments', A.admin, { orderId, method: 'PIX', methodId: 'default-CASH', amount: 1 })).status, 201);
    const rest = await call('POST', '/cash/payments', A.admin, { orderId, method: 'PIX', methodId: pix.id, amount: 9 });
    assert.equal(rest.status, 201);
    const done = await track(A, paidOrder);
    assert.deepEqual([done.body.payment.status, done.body.payment.remaining, done.body.pix], ['PAID', 0, null], 'paid: the customer is told, and the code is gone');
    const shown = (await call('GET', `/orders?q=${encodeURIComponent(paidOrder.body.code)}`, A.admin)).body.items.find((item: any) => item.id === orderId);
    assert.deepEqual(Object.fromEntries(shown.payments.map((payment: any) => [Number(payment.amount), payment.methodLabel])), { 8: 'Pix da casa', 2: null, 1: null, 9: 'Pix da casa' }, 'the order screens show the configured name of each payment');
    // another restaurant cannot receive money on this order
    assert.equal((await call('POST', '/cash/payments', B.admin, { orderId, method: 'PIX', amount: 1 })).status, 404);
  });

  await t.test('the delivery board tells the courier how the customer will pay and what is already paid', async () => {
    const delivery = await place(A, { fulfillment: 'DELIVERY', address: 'Rua das Flores, 10', paymentMethodId: pix.id });
    const row = await rowOf(A, delivery);
    const job = async () => (await call('GET', '/delivery', A.admin)).body.items.find((item: any) => item.orderId === row.id);
    const before = await job();
    assert.deepEqual([before.order.paymentLabel, before.order.paymentEquivalent, before.order.payments], ['Pix da casa', 'PIX', []]);
    assert.equal((await call('POST', '/cash/payments', A.admin, { orderId: row.id, method: 'PIX', methodId: pix.id, amount: 5 })).status, 201);
    const after = await job();
    assert.deepEqual(after.order.payments.map((payment: any) => [Number(payment.amount), payment.methodLabel]), [[5, 'Pix da casa']]);
    assert.equal((await call('GET', '/delivery', B.admin)).body.items.some((item: any) => item.orderId === row.id), false, 'another restaurant never sees it');
  });

  await t.test('the payment edit of an order uses the system\'s methods too: the kind is the accounting one, the name is the configured one', async () => {
    const first = (await call('GET', `/orders?q=${encodeURIComponent(paidOrder.body.code)}`, A.admin)).body.items.find((item: any) => item.id === orderId).payments.find((payment: any) => Number(payment.amount) === 8);
    const edited = await call('PATCH', `/orders/${orderId}`, A.admin, { payments: [{ id: first.id, method: 'CREDIT_CARD', methodId: card.id }] });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    const stored = await prisma.payment.findUniqueOrThrow({ where: { id: first.id } });
    assert.deepEqual([stored.method, stored.methodLabel], ['CREDIT_CARD', 'Cartão na maquininha']);
    const audited = await prisma.auditLog.findFirstOrThrow({ where: { tenantId: A.tenant.id, action: 'PAYMENT_METHOD_CHANGED', entityId: first.id }, orderBy: { createdAt: 'desc' } });
    assert.deepEqual((audited.metadata as any), { orderId, from: 'Pix da casa', to: 'Cartão na maquininha' });
    // picking only a kind (an older screen) keeps the name while the kind is the same, and drops it when the kind changes
    const same = await call('PATCH', `/orders/${orderId}`, A.admin, { payments: [{ id: first.id, method: 'CREDIT_CARD' }] });
    assert.equal(same.status, 200);
    assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: first.id } })).methodLabel, 'Cartão na maquininha');
    assert.equal((await call('PATCH', `/orders/${orderId}`, A.admin, { payments: [{ id: first.id, method: 'DEBIT_CARD' }] })).status, 200);
    assert.deepEqual((await prisma.payment.findUniqueOrThrow({ where: { id: first.id } })).methodLabel, null);
  });
});
