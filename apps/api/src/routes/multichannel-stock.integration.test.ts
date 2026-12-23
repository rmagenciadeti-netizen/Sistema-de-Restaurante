import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { ProductStockOrigin, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { saveSettingsSection } from '../lib/settings';
import { loadBotEnv } from '../lib/whatsapp-bot';
import { loadAgentMenu } from '../lib/whatsapp-agent/tools/menu';
import { placeOrder } from '../lib/whatsapp-agent/tools/orders';
import { emptyMemory } from '../lib/whatsapp-agent/memory';
import type { ToolContext } from '../lib/whatsapp-agent/types';
import { consumeOrderProductStock, reverseOrderProductStock } from '../lib/order-inventory';
import { serializable } from '../lib/serializable';

// Homologação obrigatória do Escopo Mestre Multicanal + Estoque Centralizado + RM Vendedor IA + POS Maquininha (§15).
const enabled = process.env.RUN_DB_TESTS === '1';

test('multichannel distribution + single central stock + RM Vendedor IA + POS Maquininha homologation', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'm'.repeat(32);
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async <T = any>(method: string, route: string, token?: string, body?: unknown) => {
    const response = await fetch(base + route, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: (response.status === 204 ? null : await response.json().catch(() => null)) as T };
  };

  const tag = randomBytes(5).toString('hex');
  const tenantIds: string[] = [];
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.order.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    await prisma.$disconnect();
  });

  async function makeTenant(label: string) {
    const tenant = await prisma.tenant.create({ data: { name: `${label} ${tag}`, slug: `${label.toLowerCase()}-${tag}`, status: 'ACTIVE' } });
    tenantIds.push(tenant.id);
    const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
    const admin = await prisma.user.create({ data: { tenantId: tenant.id, unitId: unit.id, name: 'Admin', email: `admin-${label.toLowerCase()}-${tag}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
    const table = await prisma.restaurantTable.create({ data: { tenantId: tenant.id, unitId: unit.id, label: 'M1', qrToken: `qr-${label.toLowerCase()}-${tag}-token` } });
    const posDevice = await prisma.posDevice.create({ data: { tenantId: tenant.id, unitId: unit.id, provider: 'Stone', name: 'Maquininha 01', serial: `SN-${tag}` } });
    await saveSettingsSection(prisma, tenant.id, 'fulfillment', { allowDelivery: true, allowPickup: true, allowDineIn: true, deliveryFeeMode: 'SINGLE', singleFee: 5 });
    await saveSettingsSection(prisma, tenant.id, 'hours', { mode: 'OPEN', timezone: 'America/Sao_Paulo', weekly: [] });
    return { tenant, unit, adminId: admin.id, admin: signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: unit.id, role: UserRole.ADMIN }), table, posDevice };
  }

  const A = await makeTenant('MulticanalA');
  const B = await makeTenant('MulticanalB');
  const slug = A.tenant.slug;
  const qr = A.table.qrToken;

  const waCtx = async (allowOrders: boolean, messageId = `msg-${randomBytes(3).toString('hex')}`, text = 'sim pode confirmar') => {
    const env = await loadBotEnv(prisma, A.tenant.id);
    env.settings.whatsapp.agent.allowOrders = allowOrders;
    const memory = emptyMemory();
    const ctx: ToolContext = {
      db: prisma, env, agent: env.settings.whatsapp.agent, now: new Date(), dryRun: false,
      tenantId: A.tenant.id, unitId: A.unit.id, conversationId: `conv-${tag}`, messageId, inboundText: text,
      customer: { phone: '11988887777', name: 'Cliente WhatsApp' }, memory, saveMemory: async () => {},
    };
    return ctx;
  };

  await t.test('publication: four independent channel switches work individually, together and never disable each other', async () => {
    const created = await call('POST', '/products', A.admin, {
      name: 'Pastel de Frango', price: 12, stockControlled: true, stockMin: 5, initialStock: 100,
      availableDigitalMenu: true, availableVirtualStore: true, availableWhatsappAi: true, availablePosTerminal: true,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id: string = created.body.id;

    const visibleIn = async () => {
      const [digital, store, wa, pos] = await Promise.all([
        call('GET', `/public/tables/${qr}/menu`),
        call('GET', `/public/store/${slug}`),
        loadAgentMenu(await waCtx(true)),
        call('GET', '/pos-terminal/catalog', A.admin),
      ]);
      const has = (res: any) => res.body.categories.flatMap((c: any) => c.products).some((p: any) => p.id === id);
      return { digitalMenu: has(digital), virtualStore: has(store), whatsappAi: wa.some(p => p.id === id), posTerminal: pos.body.items.some((p: any) => p.id === id) };
    };

    assert.deepEqual(await visibleIn(), { digitalMenu: true, virtualStore: true, whatsappAi: true, posTerminal: true });
    await call('PATCH', `/products/${id}`, A.admin, { availableVirtualStore: false });
    assert.deepEqual(await visibleIn(), { digitalMenu: true, virtualStore: false, whatsappAi: true, posTerminal: true });
    assert.equal((await call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'TAKEAWAY', customer: { name: 'Ana', phone: '11910001000' }, items: [{ productId: id, quantity: 1 }] })).status, 400);

    await call('PATCH', `/products/${id}`, A.admin, { availableVirtualStore: true, availableDigitalMenu: false });
    assert.deepEqual(await visibleIn(), { digitalMenu: false, virtualStore: true, whatsappAi: true, posTerminal: true });
    assert.equal((await call('POST', `/public/tables/${qr}/orders`, undefined, { items: [{ productId: id, quantity: 1 }] })).status, 400);

    await call('PATCH', `/products/${id}`, A.admin, { availableDigitalMenu: true, availableWhatsappAi: false });
    assert.deepEqual(await visibleIn(), { digitalMenu: true, virtualStore: true, whatsappAi: false, posTerminal: true });

    await call('PATCH', `/products/${id}`, A.admin, { availableWhatsappAi: true, availablePosTerminal: false });
    assert.deepEqual(await visibleIn(), { digitalMenu: true, virtualStore: true, whatsappAi: true, posTerminal: false });
    assert.equal((await call('POST', '/pos-terminal/orders', A.admin, { deviceId: A.posDevice.id, items: [{ productId: id, quantity: 1 }] })).status, 400);

    await call('PATCH', `/products/${id}`, A.admin, { availableDigitalMenu: false, availableVirtualStore: false, availableWhatsappAi: false, availablePosTerminal: false });
    assert.deepEqual(await visibleIn(), { digitalMenu: false, virtualStore: false, whatsappAi: false, posTerminal: false });
    assert.equal(Number((await prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity), 100);
  });

  await t.test('central stock: 100 units shared across all four channels, traceable history, manual ops, cancellation and return', async () => {
    const created = await call('POST', '/products', A.admin, { name: 'Pastel Central 100', price: 15, stockControlled: true, stockMin: 90, initialStock: 100 });
    assert.equal(created.status, 201);
    const id: string = created.body.id;
    const balance = async () => Number((await prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity);

    const oDigital = await call('POST', `/public/tables/${qr}/orders`, undefined, { items: [{ productId: id, quantity: 2 }] });
    assert.equal(oDigital.status, 201);
    assert.equal(await balance(), 98);

    const oStore = await call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'TAKEAWAY', customer: { name: 'João', phone: '11920002000' }, items: [{ productId: id, quantity: 3 }], requestId: 'store-req-0001' });
    assert.equal(oStore.status, 201);
    assert.equal(await balance(), 95);
    const oStoreDup = await call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'TAKEAWAY', customer: { name: 'João', phone: '11920002000' }, items: [{ productId: id, quantity: 3 }], requestId: 'store-req-0001' });
    assert.equal(oStoreDup.status, 200);
    assert.equal(await balance(), 95);

    const ctx1 = await waCtx(true, 'msg-wa-1', 'quero 4 pasteis');
    ctx1.memory.order.items = [{ id: 'l1', productId: id, name: 'Pastel Central 100', quantity: 4, optionIds: [], optionNames: [] }];
    ctx1.memory.order.fulfillment = 'TAKEAWAY';
    ctx1.memory.payment = { methodName: 'Dinheiro' };
    assert.equal((await placeOrder.run(ctx1, {})).ok, true);
    ctx1.messageId = 'msg-wa-2';
    ctx1.inboundText = 'sim pode confirmar';
    assert.equal((await placeOrder.run(ctx1, { confirmation: 'sim pode confirmar' })).ok, true);
    assert.equal(await balance(), 91);

    assert.equal((await call('GET', `/pos-terminal/products/${id}/stock`, A.admin)).body.stockQuantity, '91.000');
    const oPos = await call('POST', '/pos-terminal/orders', A.admin, { deviceId: A.posDevice.id, clientRequestId: 'pos-req-0001', items: [{ productId: id, quantity: 1 }] });
    assert.equal(oPos.status, 201);
    assert.equal(await balance(), 90);
    assert.equal((await call('POST', '/pos-terminal/orders', A.admin, { deviceId: A.posDevice.id, clientRequestId: 'pos-req-0001', items: [{ productId: id, quantity: 1 }] })).status, 200);
    assert.equal(await balance(), 90);

    const minAlert = await prisma.notification.findFirst({ where: { tenantId: A.tenant.id, ruleKey: 'lowStock', dedupeKey: { startsWith: `productLowStock:${id}:` } } });
    assert.ok(minAlert, 'low/minimum stock notification must be created when reaching stockMin');

    await serializable(prisma, async tx => {
      const ord = await tx.order.findUniqueOrThrow({ where: { id: oPos.body.id }, include: { items: { include: { product: true } } } });
      await consumeOrderProductStock(tx, ord, A.adminId);
    });
    assert.equal(await balance(), 90);

    assert.equal((await call('POST', `/pos-terminal/orders/${oPos.body.id}/cancel`, A.admin)).status, 200);
    assert.equal(await balance(), 91);
    assert.equal((await call('POST', `/pos-terminal/orders/${oPos.body.id}/cancel`, A.admin)).status, 200);
    assert.equal(await balance(), 91);
    await serializable(prisma, tx => reverseOrderProductStock(tx, { id: oPos.body.id, code: oPos.body.code, tenantId: A.tenant.id }, A.adminId));
    assert.equal(await balance(), 91);

    const storeOrderRow = await prisma.order.findFirstOrThrow({ where: { tenantId: A.tenant.id, code: oStore.body.code } });
    assert.equal((await call('POST', `/orders/${storeOrderRow.id}/return`, A.admin, { confirmStockReturn: true, reason: 'Desistência de 2', returnId: 'ret-001', items: [{ productId: id, quantity: 2 }] })).status, 200);
    assert.equal(await balance(), 93);
    assert.equal((await call('POST', `/orders/${storeOrderRow.id}/return`, A.admin, { confirmStockReturn: true, reason: 'Retry', returnId: 'ret-001', items: [{ productId: id, quantity: 2 }] })).status, 200);
    assert.equal(await balance(), 93);
    assert.equal((await call('POST', `/orders/${storeOrderRow.id}/return`, A.admin, { confirmStockReturn: true, returnId: 'ret-002', items: [{ productId: id, quantity: 2 }] })).status, 409);

    assert.equal((await call('POST', `/products/${id}/stock-movements`, A.admin, { type: 'PURCHASE', action: 'ADD', quantity: 7, note: 'Reposição' })).status, 201);
    assert.equal(await balance(), 100);
    assert.equal((await call('POST', `/products/${id}/stock-movements`, A.admin, { type: 'ADJUSTMENT', action: 'SET', quantity: 50, note: 'Conferência' })).status, 201);
    assert.equal(await balance(), 50);

    const hist = await call('GET', `/products/${id}/stock-movements`, A.admin);
    assert.equal(hist.status, 200);
    const origins = new Set(hist.body.items.map((m: any) => m.origin));
    for (const expected of [ProductStockOrigin.DIGITAL_MENU, ProductStockOrigin.VIRTUAL_STORE, ProductStockOrigin.WHATSAPP_AI, ProductStockOrigin.POS_TERMINAL, ProductStockOrigin.CANCELLATION, ProductStockOrigin.RETURN, ProductStockOrigin.MANUAL_ENTRY, ProductStockOrigin.MANUAL_ADJUSTMENT]) {
      assert.ok(origins.has(expected), `missing origin ${expected}`);
    }
    assert.equal(hist.body.consistency.divergent, false);
    assert.equal((await call('GET', `/products/${id}/stock-movements`, B.admin)).status, 404);
    assert.equal((await call('GET', `/pos-terminal/products/${id}/stock`, B.admin)).status, 404);
  });

  await t.test('concurrency & zero stock: simultaneous cross-channel sales never oversell or go negative; zero disables and restock re-enables', async () => {
    const created = await call('POST', '/products', A.admin, { name: 'Pastel Últimas 2', price: 10, stockControlled: true, stockMin: 1, initialStock: 2 });
    const id: string = created.body.id;

    const [rStore, rPos] = await Promise.all([
      call('POST', `/public/store/${slug}/orders`, undefined, { fulfillment: 'TAKEAWAY', customer: { name: 'Corrida 1', phone: '11930003001' }, items: [{ productId: id, quantity: 2 }] }),
      call('POST', '/pos-terminal/orders', A.admin, { items: [{ productId: id, quantity: 2 }] }),
    ]);
    assert.deepEqual([rStore.status, rPos.status].sort(), [201, 409]);
    assert.equal(Number((await prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity), 0);

    const [storeMenu, tableMenu, waMenu, posStock] = await Promise.all([
      call('GET', `/public/store/${slug}`),
      call('GET', `/public/tables/${qr}/menu`),
      loadAgentMenu(await waCtx(true)),
      call('GET', `/pos-terminal/products/${id}/stock`, A.admin),
    ]);
    assert.equal(storeMenu.body.categories.flatMap((c: any) => c.products).find((p: any) => p.id === id).stock.soldOut, true);
    assert.equal(tableMenu.body.categories.flatMap((c: any) => c.products).find((p: any) => p.id === id).stock.soldOut, true);
    assert.equal(waMenu.find(p => p.id === id)?.available, false);
    assert.equal(posStock.body.available, false);
    assert.equal(posStock.body.soldOut, true);

    assert.ok(await prisma.notification.findFirst({ where: { tenantId: A.tenant.id, ruleKey: 'stockOut', dedupeKey: { startsWith: `stockOut:${id}:` } } }));
    assert.ok(await prisma.notification.findFirst({ where: { tenantId: A.tenant.id, ruleKey: 'stockAttemptFailed' } }));

    assert.equal((await call('POST', `/products/${id}/stock-movements`, A.admin, { type: 'PURCHASE', action: 'ADD', quantity: 5, note: 'Nova fornada' })).status, 201);
    const [storeAfter, posAfter] = await Promise.all([
      call('GET', `/public/store/${slug}`),
      call('GET', `/pos-terminal/products/${id}/stock`, A.admin),
    ]);
    assert.equal(storeAfter.body.categories.flatMap((c: any) => c.products).find((p: any) => p.id === id).stock.soldOut, false);
    assert.equal(posAfter.body.available, true);
    assert.equal(posAfter.body.stockQuantity, '5.000');
  });

  await t.test('RM Vendedor IA: global commercial authorization blocks sales even when the product is authorized', async () => {
    const created = await call('POST', '/products', A.admin, { name: 'Pastel Vendedor IA', price: 14, stockControlled: true, initialStock: 10, availableWhatsappAi: true });
    const id: string = created.body.id;

    const ctxOff = await waCtx(false, 'msg-off-1', 'quero 2');
    ctxOff.memory.order.items = [{ id: 'l1', productId: id, name: 'Pastel Vendedor IA', quantity: 2, optionIds: [], optionNames: [] }];
    ctxOff.memory.order.fulfillment = 'TAKEAWAY';
    ctxOff.memory.payment = { methodName: 'Dinheiro' };
    await placeOrder.run(ctxOff, {});
    ctxOff.messageId = 'msg-off-2';
    ctxOff.inboundText = 'sim pode confirmar';
    const blocked = await placeOrder.run(ctxOff, { confirmation: 'sim pode confirmar' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error?.code, 'ORDER_NOT_PERMITTED');
    assert.equal(Number((await prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity), 10);

    await call('PATCH', `/products/${id}`, A.admin, { availableWhatsappAi: false });
    const menuBlocked = await loadAgentMenu(await waCtx(true));
    assert.equal(menuBlocked.some(p => p.id === id), false);
    const ctxProdOff = await waCtx(true, 'msg-poff-1', 'quero 2');
    ctxProdOff.memory.order.items = [{ id: 'l1', productId: id, name: 'Pastel Vendedor IA', quantity: 2, optionIds: [], optionNames: [] }];
    ctxProdOff.memory.order.fulfillment = 'TAKEAWAY';
    assert.equal((await placeOrder.run(ctxProdOff, {})).ok, false);
    assert.equal(Number((await prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity), 10);
  });
});
