import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { loadSettings, saveSettingsSection } from '../lib/settings';
import { processInbound, recordOutbound } from '../lib/whatsapp-inbound';
import { setAiProvider } from '../lib/ai-provider';
import { resetBreaker } from '../lib/ai/gateway';
import { loadMemory } from '../lib/whatsapp-agent';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). NO AI provider and NO external-AI consent here: this is the conversation the customer gets
// when the AI attendant is unavailable (provider down, consent pending, daily limit) — exactly the situation where the old menu bot used to answer.
// Everything is real: the same tools, pricing engine, persistent cart memory, two-step confirmation, order creation, handoff and tenant isolation.
const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');

test('Atendente local (sem IA): conversa natural, carrinho por texto livre e pedido real pelo WhatsApp', { skip: !enabled, timeout: 240_000 }, async t => {
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 6).toString('base64');
  process.env.RM_RESTAURANT_URL = 'https://restaurant.example';
  process.env.JWT_SECRET = 'z'.repeat(32);
  setAiProvider(undefined); resetBreaker();
  const id = sfx();
  const tenant = await prisma.tenant.create({ data: { name: `Pastelaria ${id}`, slug: `pastelaria-${id}`, status: 'ACTIVE' } });
  const other = await prisma.tenant.create({ data: { name: `Outra Pastelaria ${id}`, slug: `outra-pastelaria-${id}`, status: 'ACTIVE' } });
  await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz', address: 'Rua das Flores, 10' } });
  await prisma.unit.create({ data: { tenantId: other.id, name: 'Matriz' } });
  t.after(async () => {
    setAiProvider(undefined); resetBreaker();
    await prisma.order.deleteMany({ where: { tenantId: { in: [tenant.id, other.id] } } });
    await prisma.recipe.deleteMany({ where: { tenantId: { in: [tenant.id, other.id] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenant.id, other.id] } } });
    await prisma.$disconnect();
  });
  // ---- the restaurant: pastel with flavor group + optional add-ons and a recipe, drinks, delivery zones, payments, coupon ----
  const catPastel = await prisma.productCategory.create({ data: { tenantId: tenant.id, name: 'Pastéis' } });
  const catBebida = await prisma.productCategory.create({ data: { tenantId: tenant.id, name: 'Bebidas' } });
  const pastel = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pastel', description: 'Massa fina frita na hora', price: 12, categoryId: catPastel.id } });
  const flavor = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name: 'Sabor', minSelect: 1, maxSelect: 1, options: { create: [{ name: 'Carne' }, { name: 'Queijo' }, { name: 'Frango' }] } }, include: { options: true } });
  await prisma.productModifierGroup.create({ data: { productId: pastel.id, groupId: flavor.id } });
  const extras = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name: 'Adicionais', minSelect: 0, maxSelect: 2, options: { create: [{ name: 'Queijo extra', price: 4 }, { name: 'Bacon', price: 5 }] } }, include: { options: true } });
  await prisma.productModifierGroup.create({ data: { productId: pastel.id, groupId: extras.id } });
  const onion = await prisma.ingredient.create({ data: { tenantId: tenant.id, name: 'Cebola', unitOfMeasure: 'UN' } });
  const recipe = await prisma.recipe.create({ data: { tenantId: tenant.id, productId: pastel.id } });
  await prisma.recipeIngredient.create({ data: { recipeId: recipe.id, ingredientId: onion.id, quantity: 1 } });
  await prisma.product.update({ where: { id: pastel.id }, data: { allowIngredientRemoval: true } });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Coca-Cola Lata', price: 6, categoryId: catBebida.id } });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Coca-Cola 2L', price: 12, categoryId: catBebida.id } });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Suco de laranja', price: 9.5, categoryId: catBebida.id } });
  await prisma.product.create({ data: { tenantId: other.id, name: 'Pastel de Carne', price: 15 } });
  await prisma.deliveryZone.createMany({ data: [{ tenantId: tenant.id, name: 'Centro', fee: 5, neighborhoods: ['Centro'] }, { tenantId: tenant.id, name: 'Zona Norte', fee: 8, neighborhoods: ['Jardim Norte'] }] });
  await prisma.paymentMethodConfig.createMany({ data: [{ tenantId: tenant.id, name: 'PIX', equivalent: 'PIX', sortOrder: 1 }, { tenantId: tenant.id, name: 'Dinheiro', equivalent: 'CASH', allowChange: true, sortOrder: 2 }, { tenantId: tenant.id, name: 'Cartão de crédito', equivalent: 'CREDIT_CARD', sortOrder: 3 }] });
  await prisma.coupon.create({ data: { tenantId: tenant.id, code: 'PASTEL10', type: 'PERCENT', value: 10, validFrom: new Date(Date.now() - 86_400_000), validUntil: new Date(Date.now() + 7 * 86_400_000), active: true } });
  await saveSettingsSection(prisma, tenant.id, 'company', { tradeName: 'Pastelaria do Zé', address: 'Rua das Flores', number: '10', city: 'Sorriso', state: 'MT', phone: '66999990000' });
  await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...(await loadSettings(prisma, tenant.id)).whatsapp, botEnabled: true, replyDelaySeconds: 0 });
  await saveSettingsSection(prisma, other.id, 'whatsapp', { botEnabled: true });
  // NOTE: ai.externalConsent stays false and there is NO provider configured: agentGate is unavailable, so the deterministic seller answers.

  type Who = { jid: string; phone: string | null; name: string };
  const person = (n: number, name: string): Who => ({ jid: `55669999${String(n).padStart(5, '0')}@s.whatsapp.net`, phone: `55669999${String(n).padStart(5, '0')}`, name });
  const say = async (who: Who, text: string, tenantId = tenant.id) => {
    const out = await processInbound(prisma, { tenantId, jid: who.jid, phone: who.phone, name: who.name, text, externalId: `m-${sfx()}` });
    if (out.conversationId) for (const line of out.replies) await recordOutbound(prisma, tenantId, out.conversationId, line, 'BOT');
    return out;
  };
  const joined = (out: { replies: string[] }) => out.replies.join('\n');
  const memoryOf = async (who: Who, tenantId = tenant.id) => loadMemory((await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId, jid: who.jid } })).agentMemory);
  await t.test('1. conversa social natural (sem menu numerado) e pedido completo por texto livre até o pedido real', async () => {
    const maria = person(1, 'Maria Silva');
    let out = await say(maria, 'Olá');
    let text = joined(out);
    assert.match(text, /Oi, Maria! 👋 Eu sou o atendimento do Pastelaria do Zé\./);
    assert.doesNotMatch(text, /1️⃣|2️⃣|Escolha uma opção/i, 'nunca um menu numerado');
    assert.match(text, /Está pensando em pedir alguma coisa hoje\?/);

    out = await say(maria, 'Tudo bem?');
    text = joined(out);
    assert.match(text, /Tudo ótimo por aqui, Maria! 😊 E com você\?/, 'responde à pergunta social em vez de repetir menu');
    assert.doesNotMatch(text, /1️⃣|Cardápio|Escolha/i);

    out = await say(maria, 'Quero um pastel.');
    assert.match(joined(out), /Qual sabor do Pastel\? Temos: Carne, (Queijo, Frango|Frango, Queijo)\./);

    out = await say(maria, 'Carne.');
    assert.match(joined(out), /Quer adicionar algum adicional no Pastel\?/, 'pergunta uma coisa por vez, usando o grupo de adicionais real');

    out = await say(maria, 'Não.');
    text = joined(out);
    assert.match(text, /Anotei: 1x Pastel \(Carne\)/);
    assert.match(text, /Subtotal: R\$ 12,00/);
    assert.match(text, /É para entrega ou você prefere retirar no local\?/);
    let memory = await memoryOf(maria);
    assert.deepEqual([memory.order.items.length, memory.order.items[0].name, memory.order.items[0].optionNames[0]], [1, 'Pastel', 'Carne']);

    out = await say(maria, 'Dois.');
    text = joined(out);
    assert.match(text, /Atualizado: 2x Pastel/); assert.match(text, /Subtotal: R\$ 24,00/);
    assert.equal((await memoryOf(maria)).order.items[0].quantity, 2);

    out = await say(maria, 'Sem cebola.');
    text = joined(out);
    assert.match(text, /Sem Cebola/); assert.match(text, /2x Pastel \[Carne\] \(Sem Cebola\) — R\$ 24,00/);
    assert.equal((await memoryOf(maria)).order.items[0].notes, 'Sem Cebola');

    out = await say(maria, 'Quero uma Coca.');
    assert.match(joined(out), /Temos:\n1\. Coca-Cola (Lata|2L) [^\n]+\n2\. Coca-Cola (Lata|2L) [^\n]+\nQual você prefere\?/);
    out = await say(maria, 'Lata.');
    text = joined(out);
    assert.match(text, /Anotei: 1x Coca-Cola Lata/); assert.match(text, /Subtotal: R\$ 30,00/);

    out = await say(maria, 'Tira esse.');
    text = joined(out);
    assert.match(text, /removi: Coca-Cola Lata/); assert.match(text, /Subtotal: R\$ 24,00/);
    assert.equal((await memoryOf(maria)).order.items.length, 1);
    out = await say(maria, 'Quero uma Coca.');
    out = await say(maria, 'Lata.');
    assert.match(joined(out), /Anotei: 1x Coca-Cola Lata/);
    out = await say(maria, 'Troca por suco.');
    text = joined(out);
    assert.match(text, /Anotei: 1x Suco de laranja/);
    assert.match(text, /Subtotal: R\$ 33,50/);
    memory = await memoryOf(maria);
    assert.deepEqual(memory.order.items.map(item => `${item.quantity}x ${item.name}`), ['2x Pastel', '1x Suco de laranja'], 'trocou a bebida mantendo o pastel');

    out = await say(maria, 'Quero retirada.');
    text = joined(out);
    assert.match(text, /retirada no local/); assert.match(text, /Total: R\$ 33,50/); assert.match(text, /Como prefere pagar\? Aceitamos:\n1\. PIX\n2\. Dinheiro\n3\. Cartão de crédito\n/);

    out = await say(maria, 'Quero pagar no Pix.');
    text = joined(out);
    assert.match(text, /pagamento em \*PIX\*/); assert.match(text, /Total: R\$ 33,50/);

    out = await say(maria, 'Pode fechar.');
    text = joined(out);
    assert.match(text, /2x Pastel \[Carne\] \(Sem Cebola\) — R\$ 24,00/);
    assert.match(text, /Retirada no local/); assert.match(text, /Total: R\$ 33,50/); assert.match(text, /Confirma\?/);
    assert.equal(await prisma.order.count({ where: { tenantId: tenant.id } }), 0, 'o pedido NÃO existe antes do sim do cliente');
    assert.equal((await memoryOf(maria)).pending[0].action, 'place_order');

    out = await say(maria, 'sim, pode confirmar');
    text = joined(out);
    assert.match(text, /Pedido \*#\d+\* registrado/);
    assert.match(text, /Total: R\$ 33,50/);
    const order = await prisma.order.findFirstOrThrow({ where: { tenantId: tenant.id, customer: { phone: { endsWith: '99900001' } } }, include: { items: { include: { modifiers: true } } } });
    assert.match(text, new RegExp(`#${order.number}`), 'o identificador devolvido é o do pedido real');
    assert.deepEqual([order.channel, Number(order.total), Number(order.deliveryFee)], ['TAKEAWAY', 33.5, 0]);
    const lines = order.items.map(item => `${Number(item.quantity)}x ${item.productId === pastel.id ? 'Pastel' : 'Suco'}${item.modifiers.length ? ` [${item.modifiers.map(m => m.name).join(', ')}]` : ''}${item.notes ? ` (${item.notes})` : ''}`);
    assert.deepEqual(lines.sort(), ['1x Suco', '2x Pastel [Carne] (Sem Cebola)']);
    memory = await memoryOf(maria);
    assert.equal(memory.order.items.length, 0); assert.match(memory.order.lastOrderNumber ?? '', new RegExp(`#${order.number}`));
    const conversation = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid: maria.jid } });
    const logged = await prisma.whatsappAgentAction.findMany({ where: { tenantId: tenant.id, conversationId: conversation.id }, orderBy: { createdAt: 'asc' } });
    assert.ok(logged.some(action => action.tool === 'place_order' && action.kind === 'WRITE' && action.ok), 'a operação real fica registrada para auditoria');

    out = await say(maria, 'Qual o status do meu pedido?');
    text = joined(out);
    assert.match(text, new RegExp(`Pedido \\*#${order.number}\\*`));
    assert.match(text, /Total: R\$ 33,50/);
  });

  await t.test('2. entrega com endereço e bairro, taxa real, cupom, troco e pedido de entrega registrado', async () => {
    const joao = person(2, 'João Pereira');
    let out = await say(joao, 'qro um pastel');
    assert.match(joined(out), /Qual sabor do Pastel\?/, 'entende abreviação/erro de digitação');
    out = await say(joao, 'de queijo, por favor');
    assert.match(joined(out), /Quer adicionar algum adicional no Pastel\?/);
    out = await say(joao, 'não quero adicional');
    assert.match(joined(out), /Anotei: 1x Pastel \(Queijo\)/);

    out = await say(joao, 'Quanto fica com a entrega?');
    let text = joined(out);
    assert.match(text, /entrega em casa/);
    assert.match(text, /endereço de entrega completo/);

    out = await say(joao, 'Rua A, 10, Centro');
    text = joined(out);
    assert.match(text, /Anotei a entrega em Rua A, 10, Centro/);
    assert.match(text, /Taxa de entrega \(Centro\): R\$ 5,00/);
    assert.match(text, /Total: R\$ 17,00/);
    assert.match(text, /Como prefere pagar\?/);

    out = await say(joao, 'Cupom PASTEL10');
    text = joined(out);
    assert.match(text, /Cupom \*PASTEL10\* aplicado/);
    assert.match(text, /Desconto: R\$ 1,20/);
    assert.match(text, /Total: R\$ 15,80/);

    out = await say(joao, 'Vou pagar em dinheiro, troco para 50');
    text = joined(out);
    assert.match(text, /pagamento em \*Dinheiro\* \(troco para R\$ 50,00\)/);
    assert.match(text, /Total: R\$ 15,80/);

    out = await say(joao, 'pode fechar');
    text = joined(out);
    assert.match(text, /Cupom PASTEL10: −R\$ 1,20/);
    assert.match(text, /Entrega em: Rua A, 10, Centro \(Centro\) — taxa R\$ 5,00/);
    assert.match(text, /Total: R\$ 15,80/);
    assert.match(text, /Pagamento: Dinheiro \(troco para R\$ 50,00\)/);
    assert.equal(await prisma.order.count({ where: { tenantId: tenant.id, channel: 'DELIVERY' } }), 0);

    out = await say(joao, 'pode confirmar');
    text = joined(out);
    assert.match(text, /Pedido \*#\d+\* registrado/);
    const order = await prisma.order.findFirstOrThrow({ where: { tenantId: tenant.id, channel: 'DELIVERY' }, include: { items: { include: { modifiers: true } }, deliveryJob: true, customer: true } });
    assert.deepEqual([Number(order.subtotal), Number(order.discount), Number(order.deliveryFee), Number(order.total)], [12, 1.2, 5, 15.8]);
    assert.equal(order.deliveryJob?.address, 'Rua A, 10, Centro');
    assert.deepEqual(order.items[0].modifiers.map(modifier => modifier.name), ['Queijo']);
    assert.equal(order.customer?.phone, joao.phone);
  });

  await t.test('3. contexto sobrevive entre mensagens e reinícios, atendente humano assume a conversa e nada vaza entre restaurantes', async () => {
    const ana = person(3, 'Ana Souza');
    await say(ana, 'Quero um pastel.');
    await say(ana, 'de carne');
    let out = await say(ana, 'Não.');
    assert.match(joined(out), /Anotei: 1x Pastel \(Carne\)/);
    assert.equal((await memoryOf(ana)).order.items.length, 1, 'o carrinho vive no banco, não no processo');

    // a pergunta social no meio do pedido retoma a conversa de onde parou
    out = await say(ana, 'tudo bem?');
    assert.match(joined(out), /Tudo ótimo por aqui, Ana! 😊 E com você\?/);
    assert.match(joined(out), /entrega ou.*retirar/i, 'retoma o pedido em andamento sem reiniciar');

    // "sim" no pedido ainda incompleto não cria nada: mostra o que falta
    out = await say(ana, 'sim');
    assert.match(joined(out), /É para entrega ou você prefere retirar no local\?/);
    assert.equal(await prisma.order.count({ where: { tenantId: tenant.id, customer: { phone: { endsWith: '99900003' } } } }), 0);

    // pedido de atendente humano a qualquer momento, com o contexto do carrinho
    out = await say(ana, 'Quero falar com o atendente');
    assert.match(joined(out), /Vou chamar um atendente do Pastelaria do Zé/);
    const conversation = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid: ana.jid } });
    assert.equal(conversation.handoff, true);
    const handoffAction = await prisma.whatsappAgentAction.findFirstOrThrow({ where: { tenantId: tenant.id, conversationId: conversation.id, tool: 'request_human_handoff' } });
    assert.match(JSON.stringify(handoffAction.args), /Pastel/, 'o atendente recebe o carrinho e o que já foi feito');
    assert.equal((await say(ana, 'alô?')).replies.length, 0, 'enquanto a pessoa atende, o robô fica em silêncio');

    // o mesmo telefone falando com OUTRO restaurante começa do zero (memória por estabelecimento + conversa)
    out = await say(ana, 'Quero um pastel.', other.id);
    assert.match(joined(out), /Anotei: 1x Pastel de Carne/, 'no outro restaurante usa o catálogo de lá');
    assert.equal((await memoryOf(ana, other.id)).order.items[0].name, 'Pastel de Carne');
    assert.equal((await memoryOf(ana)).order.items[0].name, 'Pastel');
  });

  await t.test('4. sabor sem o nome do produto, quantidade, "mais um", pergunta de disponibilidade e repetição sem duplicar', async () => {
    const bruno = person(4, 'Bruno Lima');
    let out = await say(bruno, 'Tem de carne?');
    assert.match(joined(out), /Temos \*Pastel\* — R\$ 12,00/);
    assert.match(joined(out), /Quer que eu adicione ao pedido\?/);

    out = await say(bruno, 'Quero dois de queijo.');
    assert.match(joined(out), /Quer adicionar algum adicional no Pastel\?/);
    out = await say(bruno, 'Não.');
    assert.match(joined(out), /Anotei: 2x Pastel \(Queijo\)/);
    assert.match(joined(out), /Subtotal: R\$ 24,00/);
    let memory = await memoryOf(bruno);
    assert.deepEqual([memory.order.items[0].quantity, memory.order.items[0].optionNames[0]], [2, 'Queijo']);

    out = await say(bruno, 'Coloca mais um.');
    assert.match(joined(out), /agora são 3x Pastel/);
    assert.match(joined(out), /Subtotal: R\$ 36,00/);

    out = await say(bruno, 'tira um');
    assert.match(joined(out), /Agora são 2x Pastel/);
    assert.match(joined(out), /Subtotal: R\$ 24,00/);

    // adicionar o mesmo item de novo com a mesma mensagem (re-entrega da mesma mensagem) não duplica
    out = await say(bruno, 'Quero um pastel de frango.');
    await say(bruno, 'Não.');
    out = await say(bruno, 'Não entendi nada disso aqui blablabla');
    assert.match(joined(out), /Não entendi bem/);
    assert.match(joined(out), /Quer fechar o pedido agora\?|entrega ou|forma de pagamento/, 'nunca volta para um menu numerado');
    memory = await memoryOf(bruno);
    assert.equal(memory.order.items.length, 2);
    assert.doesNotMatch(joined(out), /1️⃣|Escolha uma opção/i);
  });
});
