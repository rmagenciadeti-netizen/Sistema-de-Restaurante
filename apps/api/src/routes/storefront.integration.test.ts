import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { saveSettingsSection } from '../lib/settings';
import { clearBestSellerCache } from '../lib/store-catalog';
import { crc16 } from '../lib/pix';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Its own file: its own process, its own rate limiter.
const enabled = process.env.RUN_DB_TESTS === '1';
const suffix = () => randomBytes(4).toString('hex');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 7)]);
const CPF = '52998224725';
// A BR Code read back: the [id, value] pairs of its first level.
function brFields(code: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (let at = 0; at < code.length;) { const length = Number(code.slice(at + 2, at + 4)); result[code.slice(at, at + 2)] = code.slice(at + 4, at + 4 + length); at += 4 + length; }
  return result;
}

test('virtual store: one menu for store and tables, real prices and stock, exact quote, manual acceptance and order tracking', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'v'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 4).toString('base64');
  const { app, customerBudget } = await import('../index');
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
    const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz', serviceFeePercent: 10 } });
    const user = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Gerente', email: `gerente-${label.toLowerCase()}-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
    return { tenant, unit, admin: signAccessToken({ userId: user.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN }) };
  };
  const A = await makeTenant('Vitrine'); const B = await makeTenant('Outra');
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.order.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.$disconnect();
  });

  const hamburgers = await prisma.productCategory.create({ data: { tenantId: A.tenant.id, name: 'Hambúrgueres' } });
  const drinks = await prisma.productCategory.create({ data: { tenantId: A.tenant.id, name: 'Bebidas' } });
  const burger = await prisma.product.create({ data: { tenantId: A.tenant.id, categoryId: hamburgers.id, name: 'Artesanal', price: 30, favorite: true, stockControlled: true, stockQuantity: 100, description: 'Pão brioche' } });
  await prisma.productImage.create({ data: { productId: burger.id, contentType: 'image/png', data: PNG } });
  const soda = await prisma.product.create({ data: { tenantId: A.tenant.id, categoryId: drinks.id, name: 'Refrigerante', price: 7 } });
  const pizza = await prisma.product.create({ data: { tenantId: A.tenant.id, name: 'Pizza', price: 40 } });
  const limited = await prisma.product.create({ data: { tenantId: A.tenant.id, name: 'Lote pequeno', price: 9, stockControlled: true, stockQuantity: 8 } });
  const lastOnes = await prisma.product.create({ data: { tenantId: A.tenant.id, name: 'Últimas unidades', price: 11, stockControlled: true, stockQuantity: 2 } });
  const rare = await prisma.product.create({ data: { tenantId: A.tenant.id, categoryId: drinks.id, name: 'Edição limitada', price: 12, stockControlled: true, stockQuantity: 0 } });
  const venueOnly = await prisma.product.create({ data: { tenantId: A.tenant.id, name: 'Só no salão', price: 5, localOnly: true } });
  const byWeight = await prisma.product.create({ data: { tenantId: A.tenant.id, name: 'Self-service', price: 60, soldByWeight: true } });
  const foreign = await prisma.product.create({ data: { tenantId: B.tenant.id, name: 'Produto de outra loja', price: 1 } });
  await prisma.productUnitPrice.create({ data: { tenantId: A.tenant.id, productId: pizza.id, unitId: A.unit.id, price: 35 } });
  await prisma.promotion.create({ data: { tenantId: A.tenant.id, name: 'Pizza em dobro de sabor', type: 'PERCENT', value: 10, startsAt: new Date(Date.now() - 60_000), products: { create: { productId: pizza.id } } } });
  const table = await prisma.restaurantTable.create({ data: { tenantId: A.tenant.id, unitId: A.unit.id, label: '05', qrToken: randomBytes(24).toString('base64url') } });
  await saveSettingsSection(prisma, A.tenant.id, 'company', { legalName: 'Razão Social Secreta LTDA', tradeName: 'Vitrine Gourmet', document: '12345678000190', slogan: 'Sabor de verdade', phone: '1133334444', whatsapp: '11988887777', address: 'Av. Principal', number: '1234', district: 'Centro', city: 'Sua Cidade', state: 'SP', responsibleName: 'Dono Secreto' });
  await saveSettingsSection(prisma, A.tenant.id, 'store', { headline: 'Sabor Incomparável!', subtitle: 'Peça agora', about: 'Somos uma casa de família.', brandColor: '#d4a017' });
  await saveSettingsSection(prisma, A.tenant.id, 'fulfillment', { allowDelivery: true, allowPickup: true, allowDineIn: true, deliveryFeeMode: 'ZONES', minDelivery: 20, freeDeliveryMin: 100, estimatedTime: true, pickupMinutes: 25, deliveryMinutes: 45 });
  const center = await prisma.deliveryZone.create({ data: { tenantId: A.tenant.id, unitId: null, name: 'Centro', fee: 5, minOrder: 30, estimatedMinutes: 35, neighborhoods: ['Centro'] } });
  const pix = await prisma.paymentMethodConfig.create({ data: { tenantId: A.tenant.id, name: 'PIX', equivalent: 'PIX', requireDocument: true } });
  const cash = await prisma.paymentMethodConfig.create({ data: { tenantId: A.tenant.id, name: 'Dinheiro', equivalent: 'CASH', allowChange: true, sortOrder: 1 } });
  const hidden = await prisma.paymentMethodConfig.create({ data: { tenantId: A.tenant.id, name: 'Só no balcão', equivalent: 'OTHER', showStore: false, sortOrder: 2 } });
  await prisma.coupon.create({ data: { tenantId: A.tenant.id, code: 'DEZ', type: 'PERCENT', value: 10 } });
  await prisma.coupon.create({ data: { tenantId: A.tenant.id, code: 'GRANDE', type: 'FIXED', value: 15, minOrder: 80 } });
  await prisma.coupon.create({ data: { tenantId: A.tenant.id, code: 'VENCIDO', type: 'FIXED', value: 5, validUntil: new Date(Date.now() - 86_400_000) } });
  const slug = A.tenant.slug;
  const customer = { name: 'Maria Silva', phone: '11977776666' };
  const cart = (productId: string, quantity = 1) => [{ productId, quantity }];

  await t.test('the public menu carries the restaurant profile, real prices, stock and photos — and nothing private', async () => {
    const store = await call('GET', `/public/store/${slug}`);
    assert.equal(store.status, 200);
    assert.deepEqual([store.body.restaurant.name, store.body.restaurant.tagline, store.body.restaurant.about, store.body.restaurant.phone, store.body.restaurant.whatsapp], ['Vitrine Gourmet', 'Sabor Incomparável!', 'Somos uma casa de família.', '1133334444', '11988887777']);
    assert.equal(store.body.restaurant.address, 'Av. Principal, 1234 - Centro - Sua Cidade/SP');
    assert.deepEqual([store.body.brandColor, store.body.subtitle], ['#d4a017', 'Peça agora']);
    assert.deepEqual(store.body.loyalty, { enabled: true, pointsPerReal: 1, valuePerPoint: 0.05, minRedeemPoints: 100, cashbackPercent: 5 });
    const text = JSON.stringify(store.body);
    for (const secret of ['Razão Social Secreta', '12345678000190', 'Dono Secreto', 'cost']) assert.equal(text.includes(secret), false, `${secret} must not be public`);
    const products = store.body.categories.flatMap((category: any) => category.products);
    const byName = (name: string) => products.find((product: any) => product.name === name);
    assert.equal(byName('Só no salão'), undefined, 'venue-only products are not sold online');
    assert.equal(byName('Produto de outra loja'), undefined, 'another restaurant never leaks in');
    assert.ok(byName('Self-service'), 'weighed products are sold by the store');
    assert.deepEqual([byName('Pizza').price, byName('Pizza').promoPrice, byName('Pizza').promoName], ['35', '31.50', 'Pizza em dobro de sabor'], 'unit price first, then the promotion on top of it');
    assert.deepEqual(byName('Edição limitada').stock, { soldOut: true, max: 0, left: null });
    assert.deepEqual(byName('Artesanal').stock, { soldOut: false, max: 20, left: null }, 'plenty in stock: capped at the line limit, the exact stock stays private');
    assert.deepEqual(byName('Lote pequeno').stock, { soldOut: false, max: 8, left: null });
    assert.deepEqual(byName('Últimas unidades').stock, { soldOut: false, max: 2, left: 2 }, 'running low: the customer is told how many are left');
    assert.equal(byName('Refrigerante').stock.max, 20);
    assert.ok(byName('Artesanal').imageVersion);
    const names = store.body.categories.map((category: any) => category.name);
    assert.deepEqual(names, ['Bebidas', 'Hambúrgueres', 'Outros'], 'alphabetical, uncategorised products last');
    const shelves = (order: string[]) => saveSettingsSection(prisma, A.tenant.id, 'store', { headline: 'Sabor Incomparável!', subtitle: 'Peça agora', about: 'Somos uma casa de família.', brandColor: '#d4a017', categoryOrder: order });
    await shelves([hamburgers.id, B.tenant.id]);
    const ordered = await call('GET', `/public/store/${slug}`);
    assert.deepEqual(ordered.body.categories.map((category: any) => category.name), ['Hambúrgueres', 'Bebidas', 'Outros'], 'the restaurant chooses its shelves; ids that are not categories of the menu are ignored and "Outros" still closes it');
    await shelves([]);
    assert.equal(lastOnes.stockQuantity.toString(), '2');
    const hamburgerGroup = store.body.categories.find((category: any) => category.name === 'Hambúrgueres');
    assert.deepEqual([hamburgerGroup.imageProductId, hamburgerGroup.imageVersion !== null], [burger.id, true], 'the category picture is the photo of its own product');
    assert.equal(store.body.categories.find((category: any) => category.name === 'Bebidas').imageProductId, null);
    assert.deepEqual(store.body.paymentMethods.map((method: any) => [method.name, method.requireDocument]), [['PIX', true], ['Dinheiro', false]], 'only methods shown on the store, in the configured order');
    void hidden;
  });

  await t.test('best sellers come from real orders of the last 30 days and never from cancelled ones', async () => {
    const sale = (code: string, status: 'COMPLETED' | 'CANCELLED', quantity: number) => prisma.order.create({ data: { tenantId: A.tenant.id, unitId: A.unit.id, code, channel: 'POS', status, subtotal: 7 * quantity, total: 7 * quantity, items: { create: [{ productId: soda.id, quantity, unitPrice: 7, total: 7 * quantity }] } } });
    clearBestSellerCache();
    assert.equal((await call('GET', `/public/store/${slug}`)).body.categories.flatMap((category: any) => category.products).some((product: any) => product.bestSeller), false, 'no sales, no badge');
    await sale(`BS-${id}-1`, 'COMPLETED', 2); await sale(`BS-${id}-2`, 'CANCELLED', 50);
    clearBestSellerCache();
    assert.equal((await call('GET', `/public/store/${slug}`)).body.categories.flatMap((category: any) => category.products).some((product: any) => product.bestSeller), false, 'fewer than 3 units sold is not a trend');
    await sale(`BS-${id}-3`, 'COMPLETED', 3);
    clearBestSellerCache();
    const products = (await call('GET', `/public/store/${slug}`)).body.categories.flatMap((category: any) => category.products);
    assert.deepEqual(products.filter((product: any) => product.bestSeller).map((product: any) => product.name), ['Refrigerante']);
  });

  await t.test('the QR table opens the same menu with the same prices, plus what only a table can have', async () => {
    const store = (await call('GET', `/public/store/${slug}`)).body;
    const menu = await call('GET', `/public/tables/${table.qrToken}/menu`);
    assert.equal(menu.status, 200);
    assert.deepEqual([menu.body.table, menu.body.restaurant, menu.body.profile.slug, menu.body.serviceFeePercent, menu.body.brandColor], ['05', 'Vitrine Gourmet', slug, '10', '#d4a017']);
    const tableProducts = menu.body.categories.flatMap((category: any) => category.products);
    const storeProducts = store.categories.flatMap((category: any) => category.products);
    for (const product of tableProducts.filter((item: any) => storeProducts.some((other: any) => other.id === item.id))) {
      const same = storeProducts.find((other: any) => other.id === product.id);
      assert.deepEqual([product.price, product.promoPrice, product.stock.soldOut], [same.price, same.promoPrice, same.stock.soldOut], `${product.name} costs the same everywhere`);
    }
    assert.ok(tableProducts.some((product: any) => product.name === 'Só no salão'), 'venue-only products stay on the table menu');
    assert.equal(tableProducts.some((product: any) => product.name === 'Self-service'), false, 'weighed products need a scale');
    assert.equal(tableProducts.some((product: any) => product.id === foreign.id), false);
    assert.equal(JSON.stringify(menu.body).includes('cost'), false);
  });

  await t.test('the quote is the order: same totals for every kind of cart, and the problems are explained instead of thrown', async () => {
    const scenarios: { name: string; body: Record<string, unknown>; expect?: string[] }[] = [
      { name: 'pickup', body: { fulfillment: 'TAKEAWAY', items: [{ productId: soda.id, quantity: 3 }] } },
      { name: 'delivery in a zone with the zone fee', body: { fulfillment: 'DELIVERY', deliveryZoneId: center.id, items: [{ productId: burger.id, quantity: 2 }] } },
      { name: 'delivery that earns free delivery', body: { fulfillment: 'DELIVERY', deliveryZoneId: center.id, items: [{ productId: burger.id, quantity: 4 }] } },
      { name: 'percent coupon', body: { fulfillment: 'TAKEAWAY', couponCode: 'dez', items: [{ productId: burger.id, quantity: 2 }] } },
      { name: 'fixed coupon over its minimum with delivery', body: { fulfillment: 'DELIVERY', deliveryZoneId: center.id, couponCode: 'GRANDE', items: [{ productId: burger.id, quantity: 3 }] } },
      { name: 'promotion and unit price on a pizza', body: { fulfillment: 'TAKEAWAY', items: [{ productId: pizza.id, quantity: 2 }] } },
      { name: 'weighed product', body: { fulfillment: 'TAKEAWAY', items: [{ productId: byWeight.id, quantity: 1, weightKg: 0.35 }] } },
    ];
    for (const [index, scenario] of scenarios.entries()) {
      const quote = await call('POST', `/public/store/${slug}/quote`, undefined, scenario.body);
      assert.equal(quote.status, 200, scenario.name);
      assert.equal(quote.body.ok, true, `${scenario.name}: ${JSON.stringify(quote.body.problems)}`);
      const placed = await call('POST', `/public/store/${slug}/orders`, undefined, { ...scenario.body, customer: { ...customer, phone: `1197000${index}000` }, ...(scenario.body.fulfillment === 'DELIVERY' ? { address: 'Rua A, 10 - Centro' } : {}) });
      assert.equal(placed.status, 201, `${scenario.name}: ${JSON.stringify(placed.body)}`);
      assert.equal(Number(placed.body.total), Number(quote.body.total), `${scenario.name}: the order costs what the quote said`);
      assert.equal(Number(placed.body.deliveryFee), Number(quote.body.deliveryFee), `${scenario.name}: same delivery fee`);
      const order = await prisma.order.findFirstOrThrow({ where: { tenantId: A.tenant.id, code: placed.body.code } });
      assert.equal(Number(order.discount), Number(quote.body.discount), `${scenario.name}: same discount`);
    }
    const free = (await call('POST', `/public/store/${slug}/quote`, undefined, scenarios[2].body)).body;
    assert.deepEqual([free.freeDelivery, free.deliveryFee, free.baseDeliveryFee, free.freeDeliveryRemaining], [true, '0.00', '5.00', null]);
    const near = (await call('POST', `/public/store/${slug}/quote`, undefined, scenarios[1].body)).body;
    assert.deepEqual([near.freeDelivery, near.deliveryFee, near.freeDeliveryRemaining], [false, '5.00', 40], 'tells how much is missing for free delivery');
    const pizzaLine = (await call('POST', `/public/store/${slug}/quote`, undefined, scenarios[5].body)).body.lines[0];
    assert.deepEqual([pizzaLine.name, pizzaLine.unitPrice, pizzaLine.total], ['Pizza', '31.50', '63.00']);
  });

  await t.test('the quote explains what stops the order', async () => {
    const problems = async (body: Record<string, unknown>) => ((await call('POST', `/public/store/${slug}/quote`, undefined, body)).body.problems as { code: string }[]).map(problem => problem.code);
    assert.deepEqual(await problems({ fulfillment: 'DELIVERY', items: cart(burger.id, 2) }), ['DELIVERY_ZONE_REQUIRED']);
    assert.deepEqual(await problems({ fulfillment: 'DELIVERY', deliveryZoneId: center.id, items: cart(soda.id, 2) }), ['BELOW_DELIVERY_MINIMUM', 'BELOW_DELIVERY_MINIMUM'], 'the zone minimum (R$ 30) and the store minimum (R$ 20) are both checked');
    assert.deepEqual(await problems({ fulfillment: 'TAKEAWAY', items: cart(rare.id) }), ['INSUFFICIENT_STOCK']);
    assert.deepEqual(await problems({ fulfillment: 'TAKEAWAY', items: cart(limited.id, 9) }), ['INSUFFICIENT_STOCK'], 'only 8 left');
    assert.deepEqual(await problems({ fulfillment: 'TAKEAWAY', items: [{ productId: limited.id, quantity: 5 }, { productId: limited.id, quantity: 4 }] }), ['INSUFFICIENT_STOCK'], 'two lines of the same product are added up');
    assert.deepEqual(await problems({ fulfillment: 'TAKEAWAY', couponCode: 'VENCIDO', items: cart(soda.id) }), ['COUPON_UNAVAILABLE']);
    assert.deepEqual(await problems({ fulfillment: 'TAKEAWAY', couponCode: 'NAOEXISTE', items: cart(soda.id) }), ['COUPON_UNAVAILABLE']);
    const minimum = (await call('POST', `/public/store/${slug}/quote`, undefined, { fulfillment: 'TAKEAWAY', couponCode: 'GRANDE', items: cart(soda.id, 2) })).body;
    assert.deepEqual(minimum.problems, [{ code: 'COUPON_MIN_ORDER', minOrder: 80 }]);
    assert.deepEqual(await problems({ fulfillment: 'TAKEAWAY', items: cart(venueOnly.id) }), ['PRODUCTS_UNAVAILABLE']);
    assert.deepEqual(await problems({ fulfillment: 'TAKEAWAY', items: cart(foreign.id) }), ['PRODUCTS_UNAVAILABLE'], 'another restaurant\'s product is unavailable here');
    assert.deepEqual(await problems({ fulfillment: 'TAKEAWAY', paymentMethodId: hidden.id, items: cart(soda.id) }), ['PAYMENT_METHOD_UNAVAILABLE']);
    assert.equal((await call('POST', `/public/store/${slug}/quote`, undefined, { fulfillment: 'TAKEAWAY', paymentMethodId: pix.id, items: cart(soda.id) })).body.documentRequired, true);
    assert.equal((await call('POST', `/public/store/${slug}/quote`, undefined, { fulfillment: 'PICKUP', items: cart(soda.id) })).status, 400);
    assert.equal((await call('POST', `/public/store/nao-existe/quote`, undefined, { fulfillment: 'TAKEAWAY', items: cart(soda.id) })).status, 404);
    assert.equal((await call('POST', `/public/store/${B.tenant.slug}/quote`, undefined, { fulfillment: 'TAKEAWAY', items: cart(soda.id) })).body.problems[0].code, 'PRODUCTS_UNAVAILABLE', 'a quote never prices another restaurant\'s products');
    assert.equal(await prisma.order.count({ where: { tenantId: A.tenant.id, code: { startsWith: 'P-' }, createdAt: { gt: new Date(Date.now() - 1) } } }), 0, 'quoting creates nothing');
  });

  await t.test('stock sold out meanwhile is a 409 the store can explain, and the stock is spent by the order', async () => {
    const before = await prisma.product.findUniqueOrThrow({ where: { id: burger.id } });
    const order = await call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'TAKEAWAY', customer, items: cart(burger.id, 1) });
    assert.equal(order.status, 201);
    assert.equal(Number((await prisma.product.findUniqueOrThrow({ where: { id: burger.id } })).stockQuantity), Number(before.stockQuantity) - 1);
    const sold = await call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'TAKEAWAY', customer, items: cart(rare.id, 1) });
    assert.deepEqual([sold.status, sold.body.message], [409, 'INSUFFICIENT_STOCK']);
    const tableSold = await call('POST', `/public/tables/${table.qrToken}/orders`, undefined, { items: cart(rare.id, 1) });
    assert.deepEqual([tableSold.status, tableSold.body.message], [409, 'INSUFFICIENT_STOCK'], 'the table gets the same answer');
  });

  await t.test('CPF is validated and kept only on customers the store itself creates; a payment method can require it', async () => {
    const pickup = { fulfillment: 'TAKEAWAY', items: cart(soda.id) };
    assert.deepEqual((await call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, customer: { ...customer, phone: '11911110001', document: '123.456.789-00' } })).body.message, 'INVALID_DOCUMENT');
    const withCpf = await call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, customer: { ...customer, phone: '11911110002', document: '529.982.247-25' } });
    assert.equal(withCpf.status, 201);
    assert.equal((await prisma.customer.findFirstOrThrow({ where: { tenantId: A.tenant.id, phone: '11911110002' } })).document, CPF);
    await prisma.customer.create({ data: { tenantId: A.tenant.id, name: 'Cliente Antigo', phone: '11911110003' } });
    assert.equal((await call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, customer: { name: 'Invasor', phone: '11911110003', document: CPF } })).status, 201);
    const existing = await prisma.customer.findFirstOrThrow({ where: { tenantId: A.tenant.id, phone: '11911110003' } });
    assert.deepEqual([existing.name, existing.document], ['Cliente Antigo', null], 'an anonymous order never rewrites an existing customer');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId: A.tenant.id, action: 'STORE_ORDER_DETAILS', entityId: (await prisma.order.findFirstOrThrow({ where: { tenantId: A.tenant.id, code: withCpf.body.code } })).id } });
    assert.equal((audit.metadata as any).document, CPF, 'the staff sees the CPF the customer asked for on the invoice');
    assert.equal((await call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, paymentMethodId: pix.id, customer })).body.message, 'DOCUMENT_REQUIRED');
    assert.equal((await call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, paymentMethodId: pix.id, customer: { ...customer, document: CPF } })).status, 201);
    assert.equal((await call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, paymentMethodId: hidden.id, customer })).body.message, 'PAYMENT_METHOD_UNAVAILABLE');
  });

  await t.test('change for cash must cover the total, and a retried checkout returns the same order', async () => {
    const pickup = { fulfillment: 'TAKEAWAY', customer: { ...customer, phone: '11922220001' }, items: cart(soda.id, 2), paymentMethodId: cash.id };
    assert.equal((await call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, changeFor: 10 })).body.message, 'CHANGE_BELOW_TOTAL');
    const enough = await call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, changeFor: 20 });
    assert.equal(enough.status, 201);
    const once = await call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, requestId: 'checkout-0001-abcd' });
    const again = await call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, requestId: 'checkout-0001-abcd' });
    assert.deepEqual([once.status, again.status, again.body.duplicate, again.body.code], [201, 200, true, once.body.code]);
    assert.equal(await prisma.order.count({ where: { tenantId: A.tenant.id, code: once.body.code } }), 1);
    const raced = await Promise.all([1, 2, 3].map(() => call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, customer: { ...customer, phone: '11922220002' }, requestId: 'checkout-0002-race' })));
    assert.equal(new Set(raced.map(result => result.body.code)).size, 1, 'parallel taps create one order');
    const otherPhone = await call('POST', `/public/store/${slug}/orders`, undefined, { ...pickup, customer: { ...customer, phone: '11922220009' }, requestId: 'checkout-0001-abcd' });
    assert.notEqual(otherPhone.body.code, once.body.code, 'the key only means something together with the phone that made it');
  });

  await t.test('the customer follows the order with the link from the confirmation or with their phone, and nobody else can', async () => {
    const placed = await call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'DELIVERY', deliveryZoneId: center.id, address: 'Rua das Flores, 99 - Centro', customer: { ...customer, phone: '11933330001' }, items: [{ productId: burger.id, quantity: 2, notes: 'sem cebola' }] });
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    const track = (code: string, query: string, slugToUse = slug) => call('GET', `/public/store/${slugToUse}/orders/${code}?${query}`);
    const first = await track(placed.body.code, `token=${placed.body.trackingToken}`);
    assert.equal(first.status, 200);
    assert.deepEqual([first.body.state, first.body.finished, first.body.address, first.body.steps.map((step: any) => step.state)], ['RECEIVED', false, 'Rua das Flores, 99 - Centro', ['current', 'todo', 'todo', 'todo', 'todo']]);
    assert.deepEqual(first.body.items.map((item: any) => [item.name, Number(item.quantity), item.notes]), [['Artesanal', 2, 'sem cebola']]);
    assert.equal(first.body.estimatedAt !== null, true, 'the store promises the time it is configured to');
    assert.equal(JSON.stringify(first.body).includes('Razão Social'), false);
    assert.equal((await track(placed.body.code.toLowerCase(), 'phone=(11) 93333-0001')).status, 200, 'the phone that placed the order works, with or without formatting');
    assert.equal((await track(placed.body.code, 'phone=11999990000')).status, 404, 'another phone does not');
    assert.equal((await track(placed.body.code, 'token=x'.padEnd(40, 'x'))).status, 404);
    assert.equal((await track(placed.body.code, '')).status, 404, 'no proof, no order');
    assert.equal((await track(placed.body.code, `token=${placed.body.trackingToken}`, B.tenant.slug)).status, 404, 'the link opens only the store that issued it');
    const orderId = (await prisma.order.findFirstOrThrow({ where: { tenantId: A.tenant.id, code: placed.body.code } })).id;
    for (const [status, state] of [['PREPARING', 'PREPARING'], ['READY', 'READY']] as const) {
      assert.equal((await call('PATCH', `/orders/${orderId}/status`, A.admin, { status })).status, 200);
      assert.equal((await track(placed.body.code, `token=${placed.body.trackingToken}`)).body.state, state);
    }
    const courier = await prisma.courier.create({ data: { tenantId: A.tenant.id, name: 'Zé Moto' } });
    const dispatched = await call('POST', `/delivery/orders/${orderId}/dispatch`, A.admin, { courierId: courier.id });
    assert.equal(dispatched.status, 200, JSON.stringify(dispatched.body));
    await prisma.deliveryJob.update({ where: { id: dispatched.body.id }, data: { status: 'PICKED_UP' } });
    const out = await track(placed.body.code, `token=${placed.body.trackingToken}`);
    assert.deepEqual([out.body.state, out.body.courierName, out.body.steps.map((step: any) => step.state)], ['OUT_FOR_DELIVERY', 'Zé Moto', ['done', 'done', 'done', 'current', 'todo']]);
    assert.equal((await call('PATCH', `/delivery/${dispatched.body.id}/status`, A.admin, { status: 'DELIVERED' })).status, 200);
    const done = await track(placed.body.code, `token=${placed.body.trackingToken}`);
    assert.deepEqual([done.body.state, done.body.finished, done.body.steps.every((step: any) => step.state === 'done')], ['DELIVERED', true, true]);
  });

  await t.test('without automatic acceptance the order waits for the restaurant: kitchen sees it only after accepting; refusing gives everything back', async () => {
    await saveSettingsSection(prisma, A.tenant.id, 'store', { headline: 'Sabor Incomparável!', subtitle: 'Peça agora', about: 'Somos uma casa de família.', brandColor: '#d4a017', autoAccept: false });
    const stockBefore = Number((await prisma.product.findUniqueOrThrow({ where: { id: burger.id } })).stockQuantity);
    const coupon = await prisma.coupon.findFirstOrThrow({ where: { tenantId: A.tenant.id, code: 'DEZ' } });
    const first = await call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'TAKEAWAY', customer: { ...customer, phone: '11944440001' }, couponCode: 'DEZ', items: cart(burger.id, 2) });
    const second = await call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'DELIVERY', deliveryZoneId: center.id, address: 'Rua Nova, 5', customer: { ...customer, phone: '11944440002' }, items: cart(burger.id, 2) });
    assert.deepEqual([first.body.awaitingAcceptance, second.body.awaitingAcceptance, first.body.autoAccept], [true, true, false]);
    const state = async (code: string, token: string) => (await call('GET', `/public/store/${slug}/orders/${code}?token=${token}`)).body.state;
    assert.equal(await state(first.body.code, first.body.trackingToken), 'AWAITING_ACCEPTANCE');
    const kitchen = await call('GET', '/production/kds', A.admin);
    assert.equal(JSON.stringify(kitchen.body).includes(first.body.code), false, 'a held order is invisible to the kitchen');
    const pending = await call('GET', '/table-requests/pending-orders', A.admin);
    const row = pending.body.items.find((item: any) => item.code === first.body.code);
    assert.deepEqual([row.channel, row.holdReason, row.customerName, row.items[0].name], ['TAKEAWAY', 'STORE_CONFIRMATION', 'Maria Silva', 'Artesanal']);
    assert.equal(pending.body.items.find((item: any) => item.code === second.body.code).address, 'Rua Nova, 5');
    const firstOrder = await prisma.order.findFirstOrThrow({ where: { tenantId: A.tenant.id, code: first.body.code } });
    assert.equal(Number((await prisma.product.findUniqueOrThrow({ where: { id: burger.id } })).stockQuantity), stockBefore - 4);
    // Accepting sends it to the kitchen.
    assert.equal((await call('POST', `/orders/${firstOrder.id}/release`, A.admin)).status, 200);
    assert.equal(await state(first.body.code, first.body.trackingToken), 'RECEIVED');
    assert.equal(JSON.stringify((await call('GET', '/production/kds', A.admin)).body).includes(first.body.code), true);
    // Refusing cancels and gives back stock and the coupon use.
    const usedBefore = (await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount;
    const secondOrder = await prisma.order.findFirstOrThrow({ where: { tenantId: A.tenant.id, code: second.body.code } });
    assert.equal((await call('POST', `/table-requests/pending-orders/${secondOrder.id}/refuse`, A.admin, { reason: 'Sem entregador' })).status, 204);
    assert.equal(await state(second.body.code, second.body.trackingToken), 'REFUSED');
    assert.equal(Number((await prisma.product.findUniqueOrThrow({ where: { id: burger.id } })).stockQuantity), stockBefore - 2, 'the refused order returned its two burgers');
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount, usedBefore, 'only the refused order had no coupon, so nothing to return');
    assert.equal((await call('POST', `/table-requests/pending-orders/${secondOrder.id}/refuse`, A.admin)).status, 409, 'cannot be decided twice');
    // A refused order that used a coupon gives the use back.
    const third = await call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'TAKEAWAY', customer: { ...customer, phone: '11944440003' }, couponCode: 'DEZ', items: cart(soda.id, 1) });
    const usedWithThird = (await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount;
    assert.equal(usedWithThird, usedBefore + 1);
    const thirdOrder = await prisma.order.findFirstOrThrow({ where: { tenantId: A.tenant.id, code: third.body.code } });
    assert.equal((await call('POST', `/table-requests/pending-orders/${thirdOrder.id}/refuse`, A.admin)).status, 204);
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount, usedBefore);
    // Isolation: the other restaurant's staff cannot see or decide these orders.
    assert.equal((await call('GET', '/table-requests/pending-orders', B.admin)).body.items.length, 0);
    assert.equal((await call('POST', `/table-requests/pending-orders/${thirdOrder.id}/refuse`, B.admin)).status, 409);
    await saveSettingsSection(prisma, A.tenant.id, 'store', { headline: 'Sabor Incomparável!', subtitle: 'Peça agora', about: 'Somos uma casa de família.', brandColor: '#d4a017' });
  });

  await t.test('an order paid by Pix gets the Pix code of the restaurant, with its own total, only after the restaurant accepted it', async () => {
    const storeTexts = { headline: 'Sabor Incomparável!', subtitle: 'Peça agora', about: 'Somos uma casa de família.', brandColor: '#d4a017' };
    const track = (placed: { body: any }) => call('GET', `/public/store/${slug}/orders/${placed.body.code}?token=${placed.body.trackingToken}`);
    const order = (extra: object) => call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'TAKEAWAY', customer: { ...customer, phone: '11955550001', document: CPF }, items: cart(soda.id, 3), ...extra });
    // no key yet: Pix is only informed
    await saveSettingsSection(prisma, A.tenant.id, 'store', { ...storeTexts, autoAccept: true });
    const without = await order({ paymentMethodId: pix.id });
    assert.equal(without.status, 201, JSON.stringify(without.body));
    assert.equal((await track(without)).body.pix, null, 'without a key there is no code');
    const methodOf = async (id: string) => (await call('GET', `/public/store/${slug}`)).body.paymentMethods.find((method: any) => method.id === id);
    assert.equal((await methodOf(pix.id)).payOnline, false, 'the store knows Pix is only informed');
    // an invalid key is refused when the payment method is saved, a valid one is kept in the way the bank wants it
    assert.equal((await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { pixKey: '11999998888' })).status, 400);
    assert.equal((await call('PATCH', `/payment-methods/${cash.id}`, A.admin, { pixKey: '529.982.247-25' })).status, 400, 'a Pix key only belongs to a method equivalent to PIX');
    assert.equal((await call('PATCH', `/payment-methods/${pix.id}`, A.admin, { pixKey: ' 529.982.247-25 ' })).status, 200);
    assert.equal((await prisma.paymentMethodConfig.findUniqueOrThrow({ where: { id: pix.id } })).pixKey, '52998224725');
    assert.equal((await methodOf(pix.id)).payOnline, true);
    assert.equal(JSON.stringify((await call('GET', `/public/store/${slug}`)).body).includes('52998224725'), false, 'the key is never in the public menu');
    const paid = await order({ paymentMethodId: pix.id });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    const view = await track(paid);
    assert.equal(view.status, 200);
    const code: string = view.body.pix.code;
    const total = Number(paid.body.total);
    assert.equal(total, 21, 'three soft drinks at R$ 7,00');
    assert.deepEqual([view.body.pix.ready, view.body.pix.amount], [true, total], 'the value shown is the order total');
    assert.equal(code.slice(-4), crc16(code.slice(0, -4)), 'the code is sealed by its CRC');
    const top = brFields(code);
    assert.deepEqual([top['54'], top['53'], top['58']], ['21.00', '986', 'BR'], 'the value inside the code is the order total, in reais');
    assert.deepEqual(brFields(top['26']), { '00': 'br.gov.bcb.pix', '01': '52998224725' }, 'the key was saved the way the bank wants it');
    assert.deepEqual([top['59'], brFields(top['62'])['05']], ['VITRINE GOURMET', paid.body.code.replace(/[^A-Za-z0-9]/g, '')], 'the restaurant and the order code are on the payer receipt');
    // another way to pay, no code
    const cashOrder = await order({ paymentMethodId: cash.id });
    assert.equal((await track(cashOrder)).body.pix, null, 'only orders paid by Pix get a Pix code');
    // waiting for acceptance: no code until the restaurant accepts
    await saveSettingsSection(prisma, A.tenant.id, 'store', { ...storeTexts, autoAccept: false });
    const held = await order({ paymentMethodId: pix.id });
    assert.equal(held.body.awaitingAcceptance, true);
    assert.deepEqual((await track(held)).body.pix, { ready: false }, 'not before the restaurant accepts: the customer is only told the code is coming');
    const heldId = (await prisma.order.findFirstOrThrow({ where: { tenantId: A.tenant.id, code: held.body.code } })).id;
    assert.equal((await call('POST', `/orders/${heldId}/release`, A.admin)).status, 200);
    assert.match((await track(held)).body.pix.code, /^00020101021126/, 'after accepting, the customer can pay');
    // an order that ended no longer offers a code
    assert.equal((await call('PATCH', `/orders/${heldId}/status`, A.admin, { status: 'CANCELLED' })).status, 200);
    assert.equal((await track(held)).body.pix, null);
    await saveSettingsSection(prisma, A.tenant.id, 'store', { ...storeTexts, autoAccept: true });
  });

  // Last of the ones that follow orders: it uses up the failed-tries budget of this address on purpose.
  await t.test('guessing order codes is slowed down after ten wrong tries, even for someone who then has the right proof', async () => {
    const placed = await call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'TAKEAWAY', customer: { ...customer, phone: '11955550001' }, items: cart(soda.id) });
    assert.equal((await call('GET', `/public/store/${slug}/orders/${placed.body.code}?token=${placed.body.trackingToken}`)).status, 200);
    for (let attempt = 0; attempt < 10; attempt += 1) assert.ok([404, 429].includes((await call('GET', `/public/store/${slug}/orders/P-NOPE0000?phone=11900000000`)).status));
    assert.equal((await call('GET', `/public/store/${slug}/orders/${placed.body.code}?token=${placed.body.trackingToken}`)).status, 429);
  });

  await t.test('customer-facing paths have their own rate-limit budgets and the strict one stays for the rest', () => {
    assert.equal(customerBudget('GET', `/store/${slug}`), 'read');
    assert.equal(customerBudget('GET', `/tables/${table.qrToken}/menu`), 'read');
    assert.equal(customerBudget('POST', `/store/${slug}/quote`), 'quote');
    assert.equal(customerBudget('GET', `/store/${slug}/orders/P-ABC`), 'track');
    assert.equal(customerBudget('GET', `/tables/${table.qrToken}/orders`), 'track');
    assert.equal(customerBudget('GET', `/courier/track/${'a'.repeat(48)}`), 'track');
    assert.equal(customerBudget('GET', `/courier/${'b'.repeat(64)}/stream`), 'track');
    assert.equal(customerBudget('POST', `/store/${slug}/orders`), 'write');
    assert.equal(customerBudget('POST', `/tables/${table.qrToken}/orders`), 'write');
    assert.equal(customerBudget('POST', `/store/${slug}/account/code`), 'account');
    for (const [method, path] of [['POST', '/leads'], ['POST', `/tables/${table.qrToken}/requests`], ['GET', `/store/${slug}/image/LOGO`], ['GET', `/store/${slug}/products/x/image`]]) assert.equal(customerBudget(method, path), null, `${method} ${path}`);
  });
});
