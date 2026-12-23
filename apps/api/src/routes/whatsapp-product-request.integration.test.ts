import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { loadSettings, saveSettingsSection } from '../lib/settings';
import { processInbound, recordOutbound } from '../lib/whatsapp-inbound';
import { setAiProvider } from '../lib/ai-provider';
import { resetBreaker } from '../lib/ai/gateway';
import { loadMemory } from '../lib/whatsapp-agent';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Reproduces the real conversation in which "Quero pastel" was answered with "não entendi direito":
// asking for a product is always understood, whether the restaurant has it, does not have it, or has no catalog at all.
const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');
const NOT_UNDERSTOOD = /não entendi|não consegui entender/i;

test('Pedido de produto por texto livre é sempre entendido (com o produto, sem o produto e sem catálogo)', { skip: !enabled, timeout: 240_000 }, async t => {
  setAiProvider(undefined); resetBreaker();
  const tenants: string[] = [];
  t.after(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.$disconnect();
  });
  async function restaurant(products: [name: string, category: string, price: number][]) {
    const id = sfx();
    const tenant = await prisma.tenant.create({ data: { name: `Casa ${id}`, slug: `casa-${id}`, status: 'ACTIVE' } });
    tenants.push(tenant.id);
    await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
    const categories = new Map<string, string>();
    for (const [name, category, price] of products) {
      if (!categories.has(category)) categories.set(category, (await prisma.productCategory.create({ data: { tenantId: tenant.id, name: category } })).id);
      await prisma.product.create({ data: { tenantId: tenant.id, name, price, categoryId: categories.get(category) } });
    }
    const current = await loadSettings(prisma, tenant.id);
    await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...current.whatsapp, botEnabled: true, replyDelaySeconds: 0 });
    return (phone: string) => {
      const jid = `${phone}@s.whatsapp.net`;
      return {
        say: async (text: string) => {
          const out = await processInbound(prisma, { tenantId: tenant.id, jid, phone, name: 'Rita', text, externalId: `m-${sfx()}` });
          if (out.conversationId) for (const line of out.replies) await recordOutbound(prisma, tenant.id, out.conversationId, line, 'BOT');
          return { intent: out.intent, text: out.replies.join('\n') };
        },
        items: async () => loadMemory((await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid } })).agentMemory).order.items.map(item => `${item.quantity}x ${item.name}`),
      };
    };
  }

  await t.test('1. a casa tem: mostra as opções reais, e outro pedido com a lista aberta é atendido', async () => {
    const open = await restaurant([['Pastel de Carne', 'Pastéis', 10], ['Pastel de Queijo', 'Pastéis', 9], ['Coca-Cola Lata', 'Bebidas', 6]]);
    const chat = open('5566999991001');
    await chat.say('Olá'); await chat.say('Boa noite, tudo bem?');
    const list = await chat.say('Quero pastel');
    assert.match(list.text, /Pastel de Carne — R\$ 10,00/); assert.match(list.text, /Pastel de Queijo — R\$ 9,00/);
    await chat.say('queijo');
    assert.match((await chat.say('Quero um refrigerante')).text, /Coca-Cola Lata/);
    assert.deepEqual(await chat.items(), ['1x Pastel de Queijo', '1x Coca-Cola Lata']);

    const other = open('5566999991002');
    await other.say('Quero pastel');
    const drink = await other.say('Quero um refrigerante');
    assert.match(drink.text, /Coca-Cola Lata/); assert.doesNotMatch(drink.text, /Pastel/, 'não repete a lista anterior');
  });

  await t.test('2. a casa não tem: diz que não tem e mostra o que existe, sem "não entendi" e sem chamar atendente', async () => {
    const chat = (await restaurant([['X-Bacon', 'Lanches', 25], ['Suco de Laranja', 'Sucos', 8]]))('5566999992001');
    await chat.say('Olá');
    for (const text of ['Quero pastel', 'Quero um refrigerante', 'Gostaria de um açaí', 'me vê uma pizza']) {
      const out = await chat.say(text);
      assert.equal(out.intent, 'local_not_found', text);
      assert.match(out.text, /Não temos/); assert.match(out.text, /Lanches/); assert.doesNotMatch(out.text, NOT_UNDERSTOOD);
    }
    assert.deepEqual(await chat.items(), []);
    assert.match((await chat.say('Quero um hambúrguer')).text, /X-Bacon/, 'a conversa continua e a venda acontece');
  });

  await t.test('3. sem catálogo: explica o motivo real', async () => {
    const chat = (await restaurant([]))('5566999993001');
    await chat.say('Olá');
    for (const text of ['Quero pastel', 'Quero um refrigerante']) {
      const out = await chat.say(text);
      assert.equal(out.intent, 'no_products');
      assert.match(out.text, /ainda não temos produtos cadastrados/); assert.doesNotMatch(out.text, NOT_UNDERSTOOD);
    }
  });

  await t.test('4. o sabor igual não troca o produto: "pizza de frango" não vira pastel de frango no carrinho', async () => {
    const chat = (await restaurant([['Pastel de Frango', 'Pastéis', 11], ['Pastel de Queijo', 'Pastéis', 9]]))('5566999994001');
    const out = await chat.say('Quero uma pizza de frango');
    assert.match(out.text, /Não temos \*pizza\*/); assert.match(out.text, /Pastel de Frango/);
    assert.deepEqual(await chat.items(), []);
  });

  await t.test('6. vários itens numa mensagem: nenhum se perde, quantidades certas, correção de quantidade e cardápio', async () => {
    const open = await restaurant([['Pastel de Carne', 'Pastéis', 10], ['Pastel de Carne com Queijo', 'Pastéis', 12], ['X-Bacon', 'Lanches', 25], ['Batata Frita', 'Porções', 18], ['Coca-Cola Lata', 'Bebidas', 6]]);
    const chat = open('5566999996001');
    await chat.say('Quero um x-bacon, duas batatas e três refrigerantes');
    assert.deepEqual(await chat.items(), ['1x X-Bacon', '2x Batata Frita', '3x Coca-Cola Lata']);
    await chat.say('na verdade quero dois');
    assert.deepEqual(await chat.items(), ['1x X-Bacon', '2x Batata Frita', '2x Coca-Cola Lata']);

    const waits = open('5566999996002');
    assert.match((await waits.say('Quero dois pastéis de carne e uma coca, quanto fica?')).text, /Qual você prefere/);
    assert.match((await waits.say('com queijo')).text, /Subtotal: R\$ 30,00/);
    assert.deepEqual(await waits.items(), ['2x Pastel de Carne com Queijo', '1x Coca-Cola Lata']);

    const missing = open('5566999996003');
    assert.match((await missing.say('Quero um x-bacon e uma esfiha')).text, /Não temos \*esfiha\*/);
    assert.deepEqual(await missing.items(), ['1x X-Bacon']);

    const one = open('5566999996004');
    await one.say('quero um pastel de carne e queijo');
    assert.deepEqual(await one.items(), ['1x Pastel de Carne com Queijo'], 'sabores do mesmo item não viram dois itens');
    assert.match((await open('5566999996005').say('Me mostra os produtos')).text, /X-Bacon/);
  });

  await t.test('5. o que não é pedido de produto continua com quem já respondia', async () => {
    const chat = (await restaurant([['X-Bacon', 'Lanches', 25]]))('5566999995001');
    assert.notEqual((await chat.say('quero saber o horário de vocês')).intent, 'local_not_found');
    assert.notEqual((await chat.say('asdlfkjasdflkj')).intent, 'local_not_found');
    assert.match((await chat.say('quero falar com um atendente')).intent, /handoff/);
  });
});
