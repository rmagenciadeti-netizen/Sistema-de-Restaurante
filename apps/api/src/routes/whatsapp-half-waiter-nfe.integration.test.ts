import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { FiscalKind, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { loadSettings, saveSettingsSection } from '../lib/settings';
import { processInbound, recordOutbound } from '../lib/whatsapp-inbound';
import { setAiProvider } from '../lib/ai-provider';
import { resetBreaker } from '../lib/ai/gateway';
import { fiscalProviders, type FiscalOrder } from '../lib/providers';
import { emitForSellerOrder, recipientForNfe } from '../lib/seller-fiscal';
import { catalogRoutes } from './catalog';
import { publicRoutes } from './public';
import { alertRoutes } from './alerts';
import { tableRequestRoutes } from './table-requests';
import { customerRoutes } from './customers';

const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');

test('recipientForNfe exige CPF/CNPJ e endereço fiscal completo (nunca inventa dados)', () => {
  const base = { name: 'João', document: '529.982.247-25', email: 'joao@t.local', street: 'Rua A', addressNumber: '10', complement: 'Sala 2', district: 'Centro', city: 'Sorriso', cityIbge: '5107925', state: 'mt', zip: '78890-000', stateRegistration: null, contributorIndicator: '9' };
  const ok = recipientForNfe(base);
  assert.ok(ok && ok.document === '52998224725' && ok.address?.uf === 'MT' && ok.address?.cep === '78890000' && ok.address?.cityIbge === '5107925');
  assert.equal(recipientForNfe({ ...base, document: '123' }), null);
  assert.equal(recipientForNfe({ ...base, cityIbge: '51079' }), null);
  assert.equal(recipientForNfe({ ...base, zip: '78890' }), null);
  assert.equal(recipientForNfe({ ...base, street: '' }), null);
});

test('RM Inteligente 8.1: pizza meio a meio (maior valor e média), chamar garçom ponta a ponta e NF-e automática opcional', { skip: !enabled, timeout: 240_000 }, async t => {
  process.env.JWT_SECRET = 'p'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
  setAiProvider(undefined); resetBreaker();
  const app = express();
  app.use(express.json());
  app.use('/api/v1/catalog', catalogRoutes);
  app.use('/api/v1/public', publicRoutes);
  app.use('/api/v1/alerts', alertRoutes);
  app.use('/api/v1/table-requests', tableRequestRoutes);
  app.use('/api/v1/customers', customerRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: (r.status === 204 ? null : await r.json().catch(() => null)) as any };
  };

  const id = sfx(); let phones = 0;
  const tenant = await prisma.tenant.create({ data: { name: `Pizzaria ${id}`, slug: `pizzaria-${id}`, status: 'ACTIVE' } });
  const other = await prisma.tenant.create({ data: { name: `Outra ${id}`, slug: `outra-${id}`, status: 'ACTIVE' } });
  const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  await prisma.unit.create({ data: { tenantId: other.id, name: 'Matriz' } });
  const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Admin', email: `a-${id}@t.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const adminToken = signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN });
  const otherAdmin = await prisma.user.create({ data: { tenantId: other.id, name: 'Outro', email: `b-${id}@t.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const otherToken = signAccessToken({ userId: otherAdmin.id, tenantId: other.id, unitId: null, role: UserRole.ADMIN });
  t.after(async () => {
    fiscalProviders.clear();
    server.closeAllConnections?.();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.order.deleteMany({ where: { tenantId: { in: [tenant.id, other.id] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenant.id, other.id] } } });
    await prisma.$disconnect();
  });

  const baseWa = (await loadSettings(prisma, tenant.id)).whatsapp;
  await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...baseWa, botEnabled: true, replyDelaySeconds: 0 });
  const chat = (customPhone?: string) => {
    const phone = customPhone ?? `55669996${String(phones += 1).padStart(5, '0')}`; const jid = `${phone}@s.whatsapp.net`;
    const say = async (text: string) => {
      const out = await processInbound(prisma, { tenantId: tenant.id, jid, phone, name: 'Lucas', text, externalId: `m-${sfx()}` });
      if (out.conversationId) for (const line of out.replies) await recordOutbound(prisma, tenant.id, out.conversationId, line, 'BOT');
      return out.replies.join('\n');
    };
    return { phone, say };
  };

  await t.test('1. pizza meio a meio: regra MAIOR VALOR, regra MÉDIA, borda e bloqueio sem duplicar sabores', async () => {
    const cat = await prisma.productCategory.create({ data: { tenantId: tenant.id, name: 'Pizzas' } });
    const pizzaG = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pizza Grande', price: 0, categoryId: cat.id } });
    const flavorsHigh = await call('POST', '/catalog/modifier-groups', adminToken, {
      name: 'Sabores Grande', minSelect: 1, maxSelect: 2, pricingMode: 'HIGHEST',
      options: [{ name: 'Calabresa', price: 48 }, { name: 'Mussarela', price: 42 }, { name: 'Camarão', price: 68 }],
    });
    assert.equal(flavorsHigh.status, 201, JSON.stringify(flavorsHigh.body)); assert.equal(flavorsHigh.body.pricingMode, 'HIGHEST');
    const border = await call('POST', '/catalog/modifier-groups', adminToken, {
      name: 'Borda', minSelect: 0, maxSelect: 1, pricingMode: 'SUM', options: [{ name: 'Catupiry', price: 8 }],
    });
    assert.equal((await call('PUT', `/catalog/products/${pizzaG.id}/modifier-groups`, adminToken, { groupIds: [flavorsHigh.body.id, border.body.id] })).status, 200);

    const c1 = chat();
    const r1 = await c1.say('Quero uma pizza grande metade calabresa e metade mussarela');
    assert.match(r1, /adicional|Borda|Catupiry/i);
    const r2 = await c1.say('Catupiry');
    assert.match(r2, /Anotei: 1x Pizza Grande/);
    assert.match(r2, /Subtotal: R\$ 56,00/, 'maior sabor (48) + borda (8) = 56');
    await c1.say('retirada'); await c1.say('pix');
    const summary = await c1.say('pode fechar');
    assert.match(summary, /Calabresa/); assert.match(summary, /Mussarela/); assert.match(summary, /Catupiry/); assert.match(summary, /Total: R\$ 56,00/);
    assert.match(await c1.say('confirmo'), /Pedido \*#\d+\* registrado/);
    const order1 = await prisma.order.findFirstOrThrow({ where: { tenantId: tenant.id, customer: { phone: c1.phone } }, include: { items: { include: { modifiers: true } } } });
    assert.equal(Number(order1.total), 56);
    assert.deepEqual(order1.items[0].modifiers.map(m => m.name).sort(), ['Calabresa', 'Catupiry', 'Mussarela']);

    assert.equal((await call('PATCH', `/catalog/modifier-groups/${flavorsHigh.body.id}`, adminToken, { pricingMode: 'AVERAGE' })).body.pricingMode, 'AVERAGE');
    const c2 = chat();
    await c2.say('quero pizza grande meio a meio calabresa');
    const askSecond = await c2.say('camarão');
    assert.match(askSecond, /adicional|Catupiry/i);
    assert.match(await c2.say('não'), /Subtotal: R\$ 58,00/, 'média de 48 e 68 = 58');

    const single = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Esfiha', price: 8 } });
    assert.match(await chat().say('quero esfiha meio a meio'), /1 sabor apenas/);
    void single;
  });

  await t.test('2. chamar garçom pelo QR Code da mesa: aparece na Central de Alertas, dedup e baixa', async () => {
    const table = await prisma.restaurantTable.create({ data: { tenantId: tenant.id, unitId: unit.id, label: 'Mesa 12', qrToken: `qr-${id}-mesa-doze-token` } });
    const first = await call('POST', `/public/tables/${table.qrToken}/requests`, undefined, { type: 'WAITER', note: 'Precisamos de guardanapos' });
    assert.deepEqual([first.status, first.body.duplicate], [201, false]);
    const dup = await call('POST', `/public/tables/${table.qrToken}/requests`, undefined, { type: 'WAITER' });
    assert.deepEqual([dup.status, dup.body.duplicate, dup.body.id], [200, true, first.body.id]);
    const feed = await call('GET', '/alerts/feed', adminToken);
    assert.equal(feed.status, 200); assert.equal(feed.body.waiterCalls.length, 1);
    assert.deepEqual([feed.body.waiterCalls[0].table, feed.body.waiterCalls[0].type, feed.body.waiterCalls[0].note], ['Mesa 12', 'WAITER', 'Precisamos de guardanapos']);
    assert.equal((await call('GET', '/alerts/feed', otherToken)).body.waiterCalls.length, 0);
    assert.equal((await call('POST', `/table-requests/${first.body.id}/done`, adminToken)).status, 204);
    assert.equal((await call('GET', '/alerts/feed', adminToken)).body.waiterCalls.length, 0);
  });

  await t.test('3. NF-e automática opcional: emite só com cliente completo e pagamento confirmado; incompleto/falha não trava pedido', async () => {
    const emitted: { kind: string; order: FiscalOrder }[] = [];
    fiscalProviders.clear();
    fiscalProviders.register({
      name: 'fake-nfe',
      emit: async (order, kind) => { emitted.push({ kind, order }); return { status: 'AUTHORIZED', protocol: `NFE-${order.number}`, accessKey: `55${order.number}`.padEnd(44, '0'), xml: `<nfeProc>${order.number}</nfeProc>` }; },
      cancel: async () => ({ cancelled: true }),
    });
    const rule = await prisma.taxRule.create({ data: { tenantId: tenant.id, name: 'Padrão', ncm: '21069090', cfop: '5102', icmsCst: '102' } });
    await prisma.fiscalSettings.create({ data: { tenantId: tenant.id, provider: 'fake-nfe', defaultTaxRuleId: rule.id } });
    const agua = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Água Mineral', price: 5 } });
    const cur = (await loadSettings(prisma, tenant.id)).whatsapp;
    await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...cur, agent: { ...cur.agent, capabilities: { ...cur.agent.capabilities, autoNfe: true, autoNfce: false } } });

    const phoneFull = `55669995${id.slice(0, 5).replace(/[^0-9]/g, '1').padEnd(5, '1')}`;
    const createdCust = await call('POST', '/customers', adminToken, {
      name: 'Empresa Cliente', phone: phoneFull, document: '11.222.333/0001-81',
      street: 'Av. Brasil', addressNumber: '500', district: 'Centro', city: 'Sorriso', cityIbge: '5107925', state: 'MT', zip: '78890-000', contributorIndicator: '9',
    });
    assert.equal(createdCust.status, 201, JSON.stringify(createdCust.body));

    const cFull = chat(phoneFull);
    for (const msg of ['quero uma água mineral', 'retirada', 'pix', 'pode fechar', 'sim']) await cFull.say(msg);
    const orderFull = await prisma.order.findFirstOrThrow({ where: { tenantId: tenant.id, customer: { phone: phoneFull } } });
    assert.equal((await emitForSellerOrder(tenant.id, orderFull.id)).action, 'NOT_FULLY_PAID');
    await prisma.payment.create({ data: { tenantId: tenant.id, unitId: orderFull.unitId, orderId: orderFull.id, method: 'PIX', amount: orderFull.total } });
    const resFull = await emitForSellerOrder(tenant.id, orderFull.id);
    assert.deepEqual([resFull.action, resFull.kind], ['EMITTED', FiscalKind.NFE]);
    assert.equal(emitted.length, 1); assert.equal(emitted[0].kind, 'NFE'); assert.equal(emitted[0].order.customer.address?.cityIbge, '5107925');
    assert.equal((await emitForSellerOrder(tenant.id, orderFull.id)).action, 'NONE', 'nunca emite duas vezes');

    const cIncomplete = chat();
    for (const msg of ['quero uma água mineral', 'retirada', 'pix', 'pode fechar', 'sim']) await cIncomplete.say(msg);
    const orderInc = await prisma.order.findFirstOrThrow({ where: { tenantId: tenant.id, customer: { phone: cIncomplete.phone } } });
    await prisma.payment.create({ data: { tenantId: tenant.id, unitId: orderInc.unitId, orderId: orderInc.id, method: 'PIX', amount: orderInc.total } });
    const resInc = await emitForSellerOrder(tenant.id, orderInc.id);
    assert.equal(resInc.action, 'FAILED');
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: orderInc.id } })).status, 'OPEN');
    assert.ok(await prisma.auditLog.findFirst({ where: { tenantId: tenant.id, action: 'SELLER_NFE_INCOMPLETE_RECIPIENT', entityId: orderInc.id } }));
    void agua;
  });
});
