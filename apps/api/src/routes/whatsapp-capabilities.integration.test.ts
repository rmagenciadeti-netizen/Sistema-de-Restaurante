import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { loadSettings, saveSettingsSection } from '../lib/settings';
import { processInbound, recordOutbound } from '../lib/whatsapp-inbound';
import { setAiProvider } from '../lib/ai-provider';
import { resetBreaker } from '../lib/ai/gateway';
import { loadMemory } from '../lib/whatsapp-agent';
import { CAPABILITY_KEYS, type Capabilities } from '../lib/whatsapp-agent/capabilities';
import { fiscalProviders } from '../lib/providers';
import { emitForSellerOrder } from '../lib/seller-fiscal';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). The owner's permissions, long catalogs, neighborhoods, payments and the independent NFC-e.
const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');

test('RM Inteligente: permissões do dono, catálogo grande, bairros, pagamentos e NFC-e independente', { skip: !enabled, timeout: 300_000 }, async t => {
  setAiProvider(undefined); resetBreaker();
  const tenants: string[] = []; let phones = 0;
  t.after(async () => {
    fiscalProviders.clear();
    await prisma.order.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.$disconnect();
  });
  type Item = { name: string; category?: string; price?: number; description?: string };
  async function restaurant(items: Item[], capabilities: Partial<Capabilities> = {}, agent: Record<string, unknown> = {}) {
    const id = sfx();
    const tenant = await prisma.tenant.create({ data: { name: `Loja ${id}`, slug: `loja-${id}`, status: 'ACTIVE' } }); tenants.push(tenant.id);
    await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
    const categories = new Map<string, string>();
    for (const name of new Set(items.map(item => item.category ?? 'Geral'))) categories.set(name, (await prisma.productCategory.create({ data: { tenantId: tenant.id, name } })).id);
    await prisma.product.createMany({ data: items.map(item => ({ tenantId: tenant.id, name: item.name, description: item.description, price: item.price ?? 10, categoryId: categories.get(item.category ?? 'Geral') })) });
    const allow = async (caps: Partial<Capabilities>, other: Record<string, unknown> = {}) => {
      const current = (await loadSettings(prisma, tenant.id)).whatsapp;
      await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...current, botEnabled: true, replyDelaySeconds: 0, agent: { ...current.agent, ...other, capabilities: { ...current.agent.capabilities, ...caps } } });
    };
    await allow(capabilities, agent);
    const chat = (phone = `55669998${String(phones += 1).padStart(5, '0')}`) => {
      const jid = `${phone}@s.whatsapp.net`;
      const say = async (text: string) => {
        const out = await processInbound(prisma, { tenantId: tenant.id, jid, phone, name: 'Rita', text, externalId: `m-${sfx()}` });
        if (out.conversationId) for (const line of out.replies) await recordOutbound(prisma, tenant.id, out.conversationId, line, 'BOT');
        return out.replies.join('\n');
      };
      return { phone, say, all: async (...texts: string[]) => { let last = ''; for (const text of texts) last = await say(text); return last; }, memory: async () => loadMemory((await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid } })).agentMemory) };
    };
    return { id: tenant.id, allow, chat, orders: () => prisma.order.findMany({ where: { tenantId: tenant.id }, orderBy: { number: 'asc' }, include: { deliveryJob: true, customer: true } }) };
  }

  await t.test('1. cada permissão desligada bloqueia a operação de verdade, sem outro caminho', async () => {
    const shop = await restaurant([{ name: 'X-Bacon', price: 25 }]);
    const buy = ['quero um x-bacon', 'retirada', 'pix', 'pode fechar', 'sim'];
    for (const off of ['buildCart', 'takePickup', 'listPayments', 'choosePayment'] as const) {
      await shop.allow({ [off]: false, takeDelivery: off !== 'takePickup' });
      const last = await shop.chat().all(...buy);
      assert.doesNotMatch(last, /registrado/, off); assert.equal((await shop.orders()).length, 0, off);
      await shop.allow({ [off]: true, takeDelivery: true });
    }
    await shop.allow({}, { allowOrders: false });
    assert.match(await shop.chat().all(...buy), /./); assert.equal((await shop.orders()).length, 0, 'criar pedido desligado');
    await shop.allow({ searchProducts: false }, { allowOrders: true });
    for (const text of ['quero um x-bacon', 'tem x-bacon?', 'me mostra o cardápio', 'x-bacon', 'quais as promoções?']) assert.doesNotMatch(await shop.chat().say(text), /X-Bacon|25,00/, text);
    await shop.allow({ searchProducts: true, humanHandoff: false });
    const alone = shop.chat(); await alone.say('quero falar com um atendente');
    assert.equal((await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: shop.id, phone: alone.phone } })).handoff, false);
    await shop.allow({ humanHandoff: true });
    assert.match(await shop.chat().all(...buy), /Pedido \*#1\* registrado/); assert.match(await shop.chat().all(...buy), /Pedido \*#2\* registrado/);
    assert.deepEqual((await shop.orders()).map(order => order.number), [1, 2], 'numeração sequencial oficial');
  });

  await t.test('2. tudo desmarcado e tudo marcado; loja antiga sem o campo continua vendendo', async () => {
    const shop = await restaurant([{ name: 'X-Bacon' }], Object.fromEntries(CAPABILITY_KEYS.map(key => [key, false])));
    await shop.chat().all('quero um x-bacon', 'retirada', 'pix', 'pode fechar', 'sim'); assert.equal((await shop.orders()).length, 0);
    await shop.allow(Object.fromEntries(CAPABILITY_KEYS.map(key => [key, true])));
    assert.match(await shop.chat().all('quero um x-bacon', 'retirada', 'pix', 'pode fechar', 'sim'), /registrado/);
    const legacy = await prisma.tenantSettings.findUniqueOrThrow({ where: { tenantId: shop.id } });
    const raw = structuredClone(legacy.settings) as any; delete raw.whatsapp.agent.capabilities;
    await prisma.tenantSettings.update({ where: { tenantId: shop.id }, data: { settings: raw } });
    const caps = (await loadSettings(prisma, shop.id)).whatsapp.agent.capabilities;
    assert.equal(caps.searchProducts, true); assert.equal(caps.autoNfce, false); assert.equal(caps.freeUnmappedDelivery, false);
  });

  await t.test('3. catálogo com 1.200 itens: todos alcançáveis, por página, número e filtro; qualquer segmento', async () => {
    const many = Array.from({ length: 1200 }, (_, i) => ({ name: `Pastel Modelo ${String(i + 1).padStart(4, '0')}`, category: 'Pastéis', price: 5 + (i % 9) }));
    const shop = await restaurant([...many, { name: 'Pastel de Palmito', category: 'Pastéis', price: 13 }, { name: 'Marreta 2kg', category: 'Ferramentas', price: 80, description: 'cabo de madeira' }, { name: 'Serviço Especial', category: 'Outros', price: 0 }]);
    const chat = shop.chat();
    const first = await chat.say('quero pastel'); assert.match(first, /1\. Pastel/); assert.match(first, /de 1201/);
    const second = await chat.say('mais'); assert.match(second, /\n9\. Pastel/); assert.doesNotMatch(second, /\n1\. /);
    await chat.say('1150'); assert.match((await chat.memory()).order.items[0].name, /Pastel/);
    assert.equal((await shop.chat().all('quero pastel', 'palmito')).includes('Pastel de Palmito'), true);
    assert.match(await shop.chat().say('quero uma marreta'), /Marreta 2kg/); assert.match(await shop.chat().say('tem algo com cabo de madeira?'), /Marreta 2kg/);
    const unpriced = shop.chat(); assert.match(await unpriced.say('quero o serviço especial'), /sem preço cadastrado/); assert.equal((await unpriced.memory()).order.items.length, 0);
  });

  await t.test('4. bairro aproximado é confirmado, taxa real, não cadastrado segue a regra do dono, e cadastro reaproveitado', async () => {
    const shop = await restaurant([{ name: 'X-Bacon', price: 25 }]);
    await prisma.deliveryZone.createMany({ data: [{ tenantId: shop.id, name: 'Parque Eldorado', fee: 7 }, { tenantId: shop.id, name: 'Centro', fee: 4 }] });
    const near = shop.chat(); await near.all('quero um x-bacon', 'entrega');
    assert.match(await near.say('Rua A, 10, Eldorado'), /Você quer dizer \*Parque Eldorado\*, certo\?/);
    assert.match(await near.say('sim'), /R\$ 7,00/); assert.match(await near.all('pix', 'pode fechar', 'sim'), /registrado/);
    const [order] = await shop.orders(); assert.deepEqual([Number(order.deliveryFee), Number(order.total), order.deliveryJob?.address], [7, 32, 'Rua A, 10, Eldorado']);

    const far = shop.chat(); await far.all('quero um x-bacon', 'entrega', 'Rua B, 20');
    assert.match(await far.say('Vila Distante'), /Não encontrei \*Vila Distante\*/); assert.equal((await shop.orders()).length, 1);
    await shop.allow({ freeUnmappedDelivery: true });
    const free = shop.chat(); await free.all('quero um x-bacon', 'entrega', 'Rua B, 20');
    assert.match(await free.say('Vila Distante'), /grátis/); assert.match(await free.all('pix', 'pode fechar', 'sim'), /registrado/);
    const second = (await shop.orders())[1]; assert.equal(Number(second.deliveryFee), 0); assert.equal(second.deliveryZoneId, null);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId: shop.id, action: 'STORE_ORDER_DETAILS', entityId: second.id } });
    assert.match(JSON.stringify(audit.metadata), /Vila Distante/, 'o bairro sem mapeamento fica registrado');

    // Registered without the country code: same person, same record, saved address offered.
    await prisma.customer.create({ data: { tenantId: shop.id, name: 'Dona Lia', phone: '66999887766', address: 'Rua C, 30, Centro' } });
    const known = shop.chat('5566999887766'); await known.say('quero um x-bacon');
    assert.match(await known.say('entrega'), /Entrego em \*Rua C, 30, Centro\*\?/); assert.match(await known.say('sim'), /R\$ 4,00/);
    await known.all('pix', 'pode fechar', 'sim');
    assert.equal(await prisma.customer.count({ where: { tenantId: shop.id, phone: { endsWith: '99887766' } } }), 1, 'cliente não duplica'); assert.equal((await shop.orders())[2].customer?.name, 'Dona Lia');
  });

  await t.test('5. pagamentos: só os ativos, numerados, por número ou nome, com troco', async () => {
    const shop = await restaurant([{ name: 'X-Bacon', price: 25 }]);
    await prisma.paymentMethodConfig.createMany({ data: [{ tenantId: shop.id, name: 'PIX', equivalent: 'PIX', sortOrder: 1 }, { tenantId: shop.id, name: 'Dinheiro', equivalent: 'CASH', allowChange: true, sortOrder: 2 }, { tenantId: shop.id, name: 'Fiado', equivalent: 'OTHER', active: false, sortOrder: 3 }] });
    const chat = shop.chat(); const list = await chat.all('quero um x-bacon', 'retirada');
    assert.match(list, /1\. PIX\n2\. Dinheiro/); assert.doesNotMatch(list, /Fiado|3\./);
    assert.match(await chat.say('5'), /não existe/); assert.match(await chat.say('2'), /troco/i);
    assert.match(await chat.say('20'), /R\$ 25,00/, 'troco menor que o total é recusado'); assert.match(await chat.say('para 50'), /troco para R\$ 50,00/);
    await chat.all('pode fechar', 'sim');
    const [order] = await shop.orders(); assert.deepEqual([order.paymentLabel, Number(order.paymentChangeFor)], ['Dinheiro', 50]);
    assert.equal(await prisma.payment.count({ where: { orderId: order.id } }), 0, 'escolher a forma não é receber');
  });

  await t.test('6. NFC-e: desligada não emite, ligada só com pagamento, uma única vez, e falha não afeta o pedido', async () => {
    const shop = await restaurant([{ name: 'X-Bacon', price: 25 }]); let sent = 0; let refuse = false;
    fiscalProviders.clear(); fiscalProviders.register({ name: 'fake', emit: async () => { sent += 1; return refuse ? { status: 'REJECTED', error: 'rejeitada' } : { status: 'AUTHORIZED', protocol: 'P1', xml: '<x/>' }; }, cancel: async () => ({ cancelled: true }) } as never);
    const rule = await prisma.taxRule.create({ data: { tenantId: shop.id, name: 'Padrão', ncm: '21069090', cfop: '5102', icmsCst: '102' } });
    await prisma.fiscalSettings.create({ data: { tenantId: shop.id, provider: 'fake', defaultTaxRuleId: rule.id } });
    const sell = async () => { await shop.chat().all('quero um x-bacon', 'retirada', 'pix', 'pode fechar', 'sim'); return (await shop.orders()).at(-1)!; };
    const pay = (order: { id: string; unitId: string | null; total: unknown }) => prisma.payment.create({ data: { tenantId: shop.id, unitId: order.unitId, orderId: order.id, method: 'PIX', amount: Number(order.total) } });
    const off = await sell(); await pay(off); assert.equal((await emitForSellerOrder(shop.id, off.id)).action, 'NONE'); assert.equal(sent, 0);
    await shop.allow({ autoNfce: true });
    const order = await sell(); assert.equal((await emitForSellerOrder(shop.id, order.id)).action, 'NOT_FULLY_PAID');
    await pay(order); assert.equal((await emitForSellerOrder(shop.id, order.id)).action, 'EMITTED'); assert.equal((await emitForSellerOrder(shop.id, order.id)).action, 'NONE'); assert.equal(sent, 1);
    refuse = true; const bad = await sell(); await pay(bad); assert.equal((await emitForSellerOrder(shop.id, bad.id)).action, 'FAILED');
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: bad.id } })).status, 'OPEN', 'o pedido continua de pé');
  });
});
