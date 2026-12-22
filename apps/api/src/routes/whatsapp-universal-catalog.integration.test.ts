import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { loadSettings, saveSettingsSection } from '../lib/settings';
import { processInbound, recordOutbound } from '../lib/whatsapp-inbound';
import { setAiProvider, type AiProvider } from '../lib/ai-provider';
import { resetBreaker } from '../lib/ai/gateway';
import type { ChatRequest, ChatResponse } from '../lib/ai/chat';
import { loadMemory } from '../lib/whatsapp-agent';
import { telemetrySnapshot, sanitizeFields } from '../lib/whatsapp-agent/telemetry';

// RM Vendedor IA 2.0 — universal catalog search and natural selling across segments. Needs a migrated PostgreSQL database (RUN_DB_TESTS=1).
// Most subtests run with NO AI provider and NO external-AI consent (the deterministic local seller answers); subtest 6 runs the real agent loop
// with a scripted model to prove the same universal search is behind search_menu / get_product_details. All data is controlled and ephemeral.
const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');

let seq = 0;
const tc = (name: string, args: Record<string, unknown> = {}) => ({ id: `call_${++seq}`, name, arguments: args });
const reply = (over: Partial<ChatResponse>): ChatResponse => ({ text: null, toolCalls: [], finish: 'stop', model: 'scripted-model', inputTokens: 100, outputTokens: 20, ...over });
const calls = (...list: ReturnType<typeof tc>[]) => (): ChatResponse => reply({ toolCalls: list, finish: 'tool_calls' });
const say = (text: string) => (): ChatResponse => reply({ text });
class Scripted implements AiProvider {
  readonly name = 'scripted'; queue: ((req: ChatRequest) => ChatResponse)[] = []; seen: ChatRequest[] = [];
  async answer() { return null; }
  async chat(request: ChatRequest): Promise<ChatResponse> {
    this.seen.push({ ...request, messages: [...request.messages] });
    const step = this.queue.shift();
    if (!step) throw new Error('the script ran out of model steps');
    return step(request);
  }
}

test('RM Vendedor IA 2.0: busca universal em todos os segmentos, pedido real, repetição, preço/estoque, cashback, fallback e telemetria', { skip: !enabled, timeout: 300_000 }, async t => {
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString('base64');
  process.env.RM_RESTAURANT_URL = 'https://restaurant.example';
  process.env.JWT_SECRET = 'u'.repeat(32);
  setAiProvider(undefined); resetBreaker();
  const id = sfx();
  const tenant = await prisma.tenant.create({ data: { name: `Sabores ${id}`, slug: `sabores-${id}`, status: 'ACTIVE' } });
  const other = await prisma.tenant.create({ data: { name: `Outra Casa ${id}`, slug: `outra-casa-${id}`, status: 'ACTIVE' } });
  await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz', address: 'Rua das Flores, 10' } });
  await prisma.unit.create({ data: { tenantId: other.id, name: 'Matriz' } });
  t.after(async () => {
    setAiProvider(undefined); resetBreaker();
    await prisma.order.deleteMany({ where: { tenantId: { in: [tenant.id, other.id] } } });
    await prisma.recipe.deleteMany({ where: { tenantId: { in: [tenant.id, other.id] } } });
    await prisma.comboComponent.deleteMany({ where: { combo: { tenantId: { in: [tenant.id, other.id] } } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenant.id, other.id] } } });
    await prisma.$disconnect();
  });
  // ---- one establishment with real catalogs from several segments (the search must not know any of them in advance) ----
  const category = async (name: string, tenantId = tenant.id) => prisma.productCategory.create({ data: { tenantId, name } });
  const catPastel = await category('Pastéis'); const catLanche = await category('Lanches'); const catAcai = await category('Açaí');
  const catMarmita = await category('Marmitas'); const catPizza = await category('Pizzas'); const catJapa = await category('Japonesa');
  const catBebida = await category('Bebidas'); const catSobremesa = await category('Sobremesas');

  const pastel = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pastel', description: 'Massa fina frita na hora', price: 12, categoryId: catPastel.id } });
  const flavor = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name: 'Sabor', minSelect: 1, maxSelect: 1, options: { create: [{ name: 'Carne' }, { name: 'Queijo' }, { name: 'Frango' }] } }, include: { options: true } });
  await prisma.productModifierGroup.create({ data: { productId: pastel.id, groupId: flavor.id } });
  const pastelExtras = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name: 'Adicionais', minSelect: 0, maxSelect: 2, options: { create: [{ name: 'Queijo extra', price: 4 }, { name: 'Bacon', price: 5 }] } }, include: { options: true } });
  await prisma.productModifierGroup.create({ data: { productId: pastel.id, groupId: pastelExtras.id } });
  const onion = await prisma.ingredient.create({ data: { tenantId: tenant.id, name: 'Cebola', unitOfMeasure: 'UN' } });
  const recipe = await prisma.recipe.create({ data: { tenantId: tenant.id, productId: pastel.id } });
  await prisma.recipeIngredient.create({ data: { recipeId: recipe.id, ingredientId: onion.id, quantity: 1 } });
  await prisma.product.update({ where: { id: pastel.id }, data: { allowIngredientRemoval: true } });
  const pastelCarne = flavor.options.find(option => option.name === 'Carne')!;
  const pastelQueijo = flavor.options.find(option => option.name === 'Queijo')!;

  const burger = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Hambúrguer Artesanal', description: 'Pão brioche e blend 180g', price: 32.9, categoryId: catLanche.id } });
  const point = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name: 'Ponto da carne', minSelect: 1, maxSelect: 1, options: { create: [{ name: 'Mal passado' }, { name: 'Ao ponto' }, { name: 'Bem passado' }] } }, include: { options: true } });
  await prisma.productModifierGroup.create({ data: { productId: burger.id, groupId: point.id } });
  const medium = point.options.find(option => option.name === 'Ao ponto')!;
  const xis = await prisma.product.create({ data: { tenantId: tenant.id, name: 'X-Salada', description: 'Pão, hambúrguer, queijo e alface', price: 24, categoryId: catLanche.id } });
  const coca = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Coca-Cola Lata', price: 6, categoryId: catBebida.id, stockControlled: true, stockQuantity: 5 } });
  const combo = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Combo X-Salada', description: 'X-Salada com bebida', price: 36, categoryId: catLanche.id, isCombo: true } });
  await prisma.comboComponent.createMany({ data: [{ comboId: combo.id, productId: xis.id, quantity: 1 }, { comboId: combo.id, productId: coca.id, quantity: 1 }] });
  const acai = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Açaí 500ml', description: 'Açaí cremoso batido na hora', price: 18, categoryId: catAcai.id } });
  const complements = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name: 'Complementos', minSelect: 1, maxSelect: 3, options: { create: [{ name: 'Granola', price: 3 }, { name: 'Leite Ninho', price: 4 }, { name: 'Morango', price: 3 }] } }, include: { options: true } });
  await prisma.productModifierGroup.create({ data: { productId: acai.id, groupId: complements.id } });

  const marmita = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Marmita Executiva', description: 'Arroz, feijão, salada e proteína', price: 22, categoryId: catMarmita.id } });
  const protein = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name: 'Proteína', minSelect: 1, maxSelect: 1, options: { create: [{ name: 'Frango grelhado' }, { name: 'Bife acebolado' }] } }, include: { options: true } });
  await prisma.productModifierGroup.create({ data: { productId: marmita.id, groupId: protein.id } });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Lasanha da Casa', price: 26, categoryId: catMarmita.id, stockControlled: true, stockQuantity: 0 } });

  const borda = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name: 'Borda', minSelect: 0, maxSelect: 1, options: { create: [{ name: 'Borda Catupiry', price: 6 }, { name: 'Borda Cheddar', price: 6 }] } }, include: { options: true } });
  const pizzaCal = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pizza Calabresa', price: 45, categoryId: catPizza.id } });
  const pizzaMar = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pizza Marguerita', price: 42, categoryId: catPizza.id } });
  await prisma.productModifierGroup.createMany({ data: [{ productId: pizzaCal.id, groupId: borda.id }, { productId: pizzaMar.id, groupId: borda.id }] });
  const pizzaCatupiry = borda.options.find(option => option.name === 'Borda Catupiry')!;

  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Combinado de Sushi', description: '20 peças variadas de salmão e atum', price: 58, categoryId: catJapa.id } });
  const cervejaLata = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Cerveja Lata', price: 5, categoryId: catBebida.id } });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Cerveja 600ml', price: 12, categoryId: catBebida.id } });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pudim de Leite', price: 9, categoryId: catSobremesa.id } });
  const segredo = await prisma.product.create({ data: { tenantId: other.id, name: 'Segredo de Vento', price: 99 } });

  await prisma.deliveryZone.create({ data: { tenantId: tenant.id, name: 'Centro', fee: 5, neighborhoods: ['Centro'] } });
  await prisma.paymentMethodConfig.createMany({ data: [{ tenantId: tenant.id, name: 'PIX', equivalent: 'PIX', sortOrder: 1 }, { tenantId: tenant.id, name: 'Dinheiro', equivalent: 'CASH', sortOrder: 2 }] });
  await saveSettingsSection(prisma, tenant.id, 'company', { tradeName: 'Sabores do Brasil', address: 'Rua das Flores', number: '10', city: 'Sorriso', state: 'MT', phone: '66999990000' });
  const current = await loadSettings(prisma, tenant.id);
  await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...current.whatsapp, botEnabled: true, replyDelaySeconds: 0, agent: { ...current.whatsapp.agent, catalogAliases: [{ term: 'xis', target: 'X-Salada' }] } });
  await saveSettingsSection(prisma, other.id, 'whatsapp', { botEnabled: true });
  // Official answer registered by the owner: beats any "we don't have it" guess in the fallback attendant.
  await prisma.whatsappKnowledge.create({ data: { tenantId: tenant.id, title: 'Estacionamento', keywords: ['estacionamento', 'onde estacionar'], answer: 'Temos estacionamento gratuito na frente do restaurante.' } });

  type Who = { jid: string; phone: string | null; name: string };
  const person = (n: number, name: string): Who => ({ jid: `55669999${String(n).padStart(5, '0')}@s.whatsapp.net`, phone: `55669999${String(n).padStart(5, '0')}`, name });
  const sayTo = async (who: Who, text: string, tenantId = tenant.id) => {
    const out = await processInbound(prisma, { tenantId, jid: who.jid, phone: who.phone, name: who.name, text, externalId: `m-${sfx()}` });
    if (out.conversationId) for (const line of out.replies) await recordOutbound(prisma, tenantId, out.conversationId, line, 'BOT');
    return out;
  };
  const joined = (out: { replies: string[] }) => out.replies.join('\n');
  const memoryOf = async (who: Who, tenantId = tenant.id) => loadMemory((await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId, jid: who.jid } })).agentMemory);
  await t.test('1. cada segmento pelo próprio catálogo: pastel, hambúrguer, açaí, marmita, pizza, sushi, conveniência e apelido do dono', async () => {
    const ana = person(1, 'Ana Souza');
    let out = await sayTo(ana, 'Tem pastel?');
    assert.match(joined(out), /Temos \*Pastel\* — R\$ 12,00/);
    assert.match(joined(out), /Quer que eu adicione ao pedido\?/);
    out = await sayTo(ana, 'sim');
    assert.match(joined(out), /Qual sabor do Pastel\? Temos: Carne, Frango, Queijo\./);
    out = await sayTo(ana, 'o primeiro');
    assert.match(joined(out), /Quer adicionar algum adicional no Pastel\?/, 'referência ordinal escolhe o primeiro sabor listado (Carne)');
    out = await sayTo(ana, 'não');
    assert.match(joined(out), /Anotei: 1x Pastel \(Carne\)/);
    assert.match(joined(out), /Subtotal: R\$ 12,00/);
    out = await sayTo(ana, 'na verdade quero cancelar');
    assert.match(joined(out), /cancelei o que estávamos montando/);
    assert.equal((await memoryOf(ana)).order.items.length, 0, 'cancelar limpa o carrinho real');

    const bia = person(2, 'Bia Rocha');
    out = await sayTo(bia, 'Vocês vendem hambúrguer?');
    assert.match(joined(out), /Temos \*Hambúrguer Artesanal\* — R\$ 32,90/);
    assert.match(joined(out), /Pão brioche/);
    out = await sayTo(bia, 'sim, ao ponto');
    assert.match(joined(out), /Anotei: 1x Hambúrguer Artesanal \(Ao ponto\)/);
    out = await sayTo(bia, 'Quanto custa o combo?');
    assert.match(joined(out), /Temos \*Combo X-Salada\* — R\$ 36,00/);
    assert.match(joined(out), /1x X-Salada \+ 1x Coca-Cola Lata/, 'o combo mostra a composição real');

    const caio = person(3, 'Caio Lima');
    out = await sayTo(caio, 'Me vê um açaí.');
    assert.match(joined(out), /Qual complementos do Açaí 500ml\? Temos: Granola \(\+R\$ 3,00\), Leite Ninho \(\+R\$ 4,00\), Morango \(\+R\$ 3,00\)\./);
    out = await sayTo(caio, 'com granola');
    assert.match(joined(out), /Anotei: 1x Açaí 500ml \(Granola\)/);
    assert.match(joined(out), /Subtotal: R\$ 21,00/);

    const duda = person(4, 'Duda Alves');
    out = await sayTo(duda, 'Queria uma marmita.');
    assert.match(joined(out), /Qual proteína (do|da) Marmita Executiva\? Temos: Bife acebolado, Frango grelhado\./);
    out = await sayTo(duda, 'de frango');
    assert.match(joined(out), /Anotei: 1x Marmita Executiva \(Frango grelhado\)/);
    assert.match(joined(out), /Subtotal: R\$ 22,00/);
    out = await sayTo(person(41, 'Eva Dias'), 'tem quentinha?');
    assert.match(joined(out), /Temos \*Marmita Executiva\* — R\$ 22,00/, 'sinônimo genérico quentinha → marmita');

    const edu = person(5, 'Edu Prado');
    out = await sayTo(edu, 'Tem lasanha?');
    assert.match(joined(out), /Temos \*Lasanha da Casa\*, mas está indisponível no momento/);
    assert.match(joined(out), /Mas temos disponível: .*Marmita Executiva/, 'produto pausado/em falta oferece alternativa real');
    assert.equal((await memoryOf(edu)).order.items.length, 0);

    const fabio = person(6, 'Fábio Nunes');
    out = await sayTo(fabio, 'Quais sabores de pizza têm?');
    let text = joined(out);
    assert.match(text, /Pizza Calabresa/); assert.match(text, /Pizza Marguerita/);
    assert.match(text, /Qual você prefere\?/);
    out = await sayTo(fabio, 'o segundo');
    text = joined(out);
    assert.match(text, /Quer adicionar algum adicional no Pizza (Calabresa|Marguerita)\?/, 'o segundo da lista vira o produto em configuração');
    assert.match(text, /Borda Catupiry/);
    out = await sayTo(fabio, 'catupiry');
    text = joined(out);
    assert.match(text, /Anotei: 1x Pizza (Calabresa|Marguerita) \(Borda Catupiry\)/);
    assert.match(text, /Subtotal: R\$ (48,00|51,00)/);
    assert.equal((await memoryOf(fabio)).order.items[0].optionIds[0], pizzaCatupiry.id);

    out = await sayTo(person(7, 'Gabi Melo'), 'Tem aquele prato com salmão?');
    assert.match(joined(out), /Temos \*Combinado de Sushi\* — R\$ 58,00/, 'busca pela descrição/ingrediente');
    assert.match(joined(out), /20 peças variadas de salmão e atum/);

    const hugo = person(8, 'Hugo Reis');
    out = await sayTo(hugo, 'Quero uma cerveja.');
    assert.match(joined(out), /Cerveja (Lata|600ml)/);
    out = await sayTo(hugo, 'lata');
    assert.match(joined(out), /Anotei: 1x Cerveja Lata/);
    assert.match(joined(out), /Subtotal: R\$ 5,00/);

    const iva = person(9, 'Iva Costa');
    out = await sayTo(iva, 'Quero um xis.');
    assert.match(joined(out), /Anotei: 1x X-Salada/, 'apelido cadastrado pelo dono (xis = X-Salada)');
    assert.equal((await memoryOf(iva)).order.items[0].productId, xis.id);

    // isolamento: o mesmo telefone em outro restaurante só enxerga o catálogo de lá — e nada do outro vaza
    const juca = person(10, 'Juca Pinto');
    out = await sayTo(juca, 'tem segredo de vento?');
    assert.doesNotMatch(joined(out), /Segredo de Vento/, 'produto de outro estabelecimento nunca aparece');
    out = await sayTo(juca, 'tem segredo de vento?', other.id);
    assert.match(joined(out), /Temos \*Segredo de Vento\* — R\$ 99,00/);
    assert.equal(segredo.tenantId, other.id);
  });
  await t.test('2. "Pode mandar o mesmo pedido da outra vez?" reconstrói o pedido pelo catálogo atual e registra um novo pedido real', async () => {
    const kate = person(11, 'Kate Moura');
    let out = await sayTo(kate, 'quero um pastel de queijo');
    assert.match(joined(out), /Quer adicionar algum adicional no Pastel\?/, 'o sabor dito na mesma frase já entra no item');
    out = await sayTo(kate, 'não');
    assert.match(joined(out), /Anotei: 1x Pastel \(Queijo\)/);
    await sayTo(kate, 'retirada');
    await sayTo(kate, 'pix');
    out = await sayTo(kate, 'pode fechar');
    assert.match(joined(out), /Confirma\?/);
    out = await sayTo(kate, 'sim');
    assert.match(joined(out), /Pedido \*#\d+\* registrado/);
    const first = await prisma.order.findFirstOrThrow({ where: { tenantId: tenant.id, customer: { phone: { endsWith: '99900011' } } }, include: { items: { include: { modifiers: true } } } });
    assert.deepEqual(first.items.map(item => [Number(item.quantity), item.modifiers[0]?.name]), [[1, 'Queijo']]);

    out = await sayTo(kate, 'Pode mandar o mesmo pedido da outra vez?');
    let text = joined(out);
    assert.match(text, new RegExp(`Separei de novo o seu pedido anterior \\(#${first.number}\\)`));
    assert.match(text, /1x Pastel \[Queijo\]/);
    assert.match(text, /Total: R\$ 12,00/);
    assert.match(text, /Como prefere pagar\?/, 'o pedido repetido ainda passa pelas regras reais (pagamento, entrega...)');
    await sayTo(kate, 'pix');
    out = await sayTo(kate, 'pode fechar');
    assert.match(joined(out), /Total: R\$ 12,00/);
    out = await sayTo(kate, 'sim');
    assert.match(joined(out), /Pedido \*#\d+\* registrado/);
    const orders = await prisma.order.findMany({ where: { tenantId: tenant.id, customer: { phone: { endsWith: '99900011' } } }, include: { items: { include: { modifiers: true } } }, orderBy: { createdAt: 'asc' } });
    assert.equal(orders.length, 2, 'um segundo pedido real, sem tocar no primeiro');
    assert.deepEqual(orders[1].items.map(item => [Number(item.quantity), item.modifiers[0]?.name]), [[1, 'Queijo']]);
    assert.notEqual(orders[0].id, orders[1].id);
  });

  await t.test('3. preço e estoque mudam durante a conversa: novo resumo antes de confirmar e pedido bloqueado sem estoque', async () => {
    const lara = person(12, 'Lara Pires');
    await sayTo(lara, 'quero um pastel de carne');
    await sayTo(lara, 'não');
    await sayTo(lara, 'retirada');
    await sayTo(lara, 'pix');
    let out = await sayTo(lara, 'pode fechar');
    assert.match(joined(out), /Total: R\$ 12,00/);
    await prisma.product.update({ where: { id: pastel.id }, data: { price: 15 } });
    out = await sayTo(lara, 'sim');
    let text = joined(out);
    assert.match(text, /Total: R\$ 15,00/, 'o total mudou: o cliente vê o novo resumo, não o antigo');
    assert.match(text, /Confirma\?/);
    assert.equal(await prisma.order.count({ where: { tenantId: tenant.id, customer: { phone: { endsWith: '99900012' } } } }), 0, 'não confirma com preço vencido');
    out = await sayTo(lara, 'sim');
    assert.match(joined(out), /Pedido \*#\d+\* registrado/);
    const placed = await prisma.order.findFirstOrThrow({ where: { tenantId: tenant.id, customer: { phone: { endsWith: '99900012' } } } });
    assert.equal(Number(placed.total), 15, 'o pedido é gravado com o preço confirmado (o novo)');
    await prisma.product.update({ where: { id: pastel.id }, data: { price: 12 } });

    const memo = person(13, 'Memo Lins');
    out = await sayTo(memo, 'quero uma coca lata');
    assert.match(joined(out), /Anotei: 1x Coca-Cola Lata/);
    await sayTo(memo, 'retirada');
    await sayTo(memo, 'pix');
    out = await sayTo(memo, 'pode fechar');
    assert.match(joined(out), /Total: R\$ 6,00/);
    await prisma.product.update({ where: { id: coca.id }, data: { stockQuantity: 0 } });
    out = await sayTo(memo, 'sim');
    assert.match(joined(out), /Não consegui fechar o pedido:.*estoque/i, 'estoque zerado no meio do pedido é explicado, não escondido');
    assert.equal(await prisma.order.count({ where: { tenantId: tenant.id, customer: { phone: { endsWith: '99900013' } } } }), 0, 'nenhum pedido incompleto é gravado');
    await prisma.product.update({ where: { id: coca.id }, data: { stockQuantity: 5 } });
  });
  await t.test('4. cashback: saldo real, resgate em dois passos e cupom criado pelo motor oficial da loja', async () => {
    const carla = person(14, 'Carla Cashback');
    await prisma.customer.create({ data: { tenantId: tenant.id, name: 'Carla Cashback', phone: carla.phone!, loyaltyPoints: 500 } });
    let out = await sayTo(carla, 'Quanto tenho de pontos?');
    let text = joined(out);
    assert.match(text, /500 ponto\(s\)/); assert.match(text, /R\$ 25,00/);
    assert.match(text, /Pode resgatar a partir de 100 pontos/);
    out = await sayTo(carla, 'Quero usar 200 pontos');
    text = joined(out);
    assert.match(text, /Resgatar 200 pontos/); assert.match(text, /R\$ 10,00/); assert.match(text, /Confirma\?/);
    assert.equal(await prisma.coupon.count({ where: { tenantId: tenant.id, code: { not: 'PASTEL10' } } }), 0, 'nada é resgatado antes do sim');
    out = await sayTo(carla, 'sim');
    text = joined(out);
    assert.match(text, /Cupom \*[^*]+\* de R\$ 10,00 gerado/);
    assert.match(text, /Seu saldo agora é 300 ponto\(s\)/);
    const customer = await prisma.customer.findFirstOrThrow({ where: { tenantId: tenant.id, phone: carla.phone! } });
    assert.equal(customer.loyaltyPoints, 300);
    const coupon = await prisma.coupon.findFirstOrThrow({ where: { tenantId: tenant.id, active: true, value: 10 } });
    assert.equal(coupon.type, 'FIXED');
  });

  await t.test('5. provedor de IA fora do ar no meio do atendimento: o atendente local assume e responde com dados reais', async () => {
    await saveSettingsSection(prisma, tenant.id, 'ai', { ...(await loadSettings(prisma, tenant.id)).ai, externalConsent: true, externalEnabled: true });
    setAiProvider({ name: 'boom', answer: async () => null, chat: async () => { throw new Error('provider down'); } });
    t.after(() => { setAiProvider(undefined); resetBreaker(); });
    const nina = person(15, 'Nina Falha');
    const out = await sayTo(nina, 'tem pastel?');
    const text = joined(out);
    assert.match(text, /Temos \*Pastel\* — R\$ 12,00/, 'mesmo com a IA fora, a resposta vem do catálogo real');
    assert.match(text, /Quer que eu adicione ao pedido\?/);
    assert.equal(out.intent.startsWith('local'), true, `intent local (fallback): ${out.intent}`);
    setAiProvider(undefined); resetBreaker();
    await saveSettingsSection(prisma, tenant.id, 'ai', { ...(await loadSettings(prisma, tenant.id)).ai, externalConsent: false });
  });

  await t.test('6. caminho IA: search_menu entende linguagem natural/apelido e get_product_details devolve grupos, escolhas e ingredientes reais', async () => {
    const provider = new Scripted();
    setAiProvider(provider);
    await saveSettingsSection(prisma, tenant.id, 'ai', { ...(await loadSettings(prisma, tenant.id)).ai, externalConsent: true, externalEnabled: true });
    let captured = '';
    provider.queue = [
      calls(tc('search_menu', { query: 'quentinha' }), tc('search_menu', { query: 'xis' }), tc('get_product_details', { query: 'açaí' })),
      req => { captured = req.messages.filter(message => message.role === 'tool').map(message => JSON.stringify(JSON.parse((message as { content: string }).content))).join('\n'); return reply({ text: 'Encontrei sua quentinha e o xis; os detalhes do açaí estão a seguir.' }); },
    ];
    const ivo = person(16, 'Ivo Matos');
    const out = await sayTo(ivo, 'queria uma quentinha, um xis e os detalhes do açaí');
    assert.equal(provider.queue.length, 0, 'todas as etapas do modelo foram usadas');
    assert.match(joined(out), /Encontrei sua quentinha/);
    assert.match(captured, /Marmita Executiva/, 'sinônimo quentinha encontrado pelo agente');
    assert.match(captured, /X-Salada/);
    assert.match(captured, /"matchedBy":\["alias"\]/, 'apelido do dono usado como campo de busca');
    assert.match(captured, /Complementos/);
    assert.match(captured, /Granola/);
    assert.match(captured, /"status":"FOUND"/);
    setAiProvider(undefined); resetBreaker();
    await saveSettingsSection(prisma, tenant.id, 'ai', { ...(await loadSettings(prisma, tenant.id)).ai, externalConsent: false });
  });

  await t.test('7. conversa completa com adicional até o pedido real, mudança de assunto sem adicionar por engano, produto inexistente e base de conhecimento', async () => {
    // (a) pergunta → sabor dito no pedido → adicional real do grupo → retirada → PIX → resumo oficial → pedido real
    const rafa = person(18, 'Rafa Nogueira');
    let out = await sayTo(rafa, 'ces tem pastel?');
    assert.match(joined(out), /Temos \*Pastel\* — R\$ 12,00/, 'abreviação/erro de digitação ainda acha o produto real');
    out = await sayTo(rafa, 'quero um de carne');
    assert.match(joined(out), /Quer adicionar algum adicional no Pastel\?/, 'o sabor dito junto com o pedido já entra; o adicional é perguntado');
    out = await sayTo(rafa, 'coloca queijo extra tambem');
    let text = joined(out);
    assert.match(text, /Anotei: 1x Pastel \(Carne, Queijo extra\)/);
    assert.match(text, /Subtotal: R\$ 16,00/);
    assert.match(text, /É para entrega ou você prefere retirar no local\?/);
    await sayTo(rafa, 'retirada');
    out = await sayTo(rafa, 'pix');
    assert.match(joined(out), /pagamento em \*PIX\*/);
    out = await sayTo(rafa, 'pode fechar');
    text = joined(out);
    assert.match(text, /1x Pastel \[Carne, Queijo extra\] — R\$ 16,00/);
    assert.match(text, /Total: R\$ 16,00/);
    assert.match(text, /Confirma\?/);
    assert.equal(await prisma.order.count({ where: { tenantId: tenant.id, customer: { phone: { endsWith: '99900018' } } } }), 0, 'nada é gravado antes do sim');
    out = await sayTo(rafa, 'sim');
    assert.match(joined(out), /Pedido \*#\d+\* registrado/);
    const order = await prisma.order.findFirstOrThrow({ where: { tenantId: tenant.id, customer: { phone: { endsWith: '99900018' } } }, include: { items: { include: { modifiers: true } } } });
    assert.deepEqual([order.channel, Number(order.total)], ['TAKEAWAY', 16]);
    assert.deepEqual(order.items[0].modifiers.map(modifier => modifier.name).sort(), ['Carne', 'Queijo extra'], 'o pedido real leva o sabor e o adicional escolhidos');

    // (b) mudança de assunto com pergunta em aberto: responde o horário real e NÃO coloca o produto no carrinho
    const sara = person(19, 'Sara Prado');
    out = await sayTo(sara, 'Tem pastel?');
    assert.match(joined(out), /Quer que eu adicione ao pedido\?/);
    out = await sayTo(sara, 'Qual o horário de funcionamento?');
    text = joined(out);
    assert.match(text, /abertos agora|horários de funcionamento|fechados agora/i);
    assert.doesNotMatch(text, /Anotei:/);
    assert.equal((await memoryOf(sara)).order.items.length, 0, 'a pergunta em aberto não virou item');
    out = await sayTo(sara, 'sim');
    assert.match(joined(out), /Qual sabor do Pastel\?/, 'a pergunta em aberto continua valendo depois de responder o horário');

    // (c) produto que não existe: honesto, com as categorias REAIS do catálogo — sem menu numerado e sem item inventado
    const tito = person(20, 'Tito Lins');
    out = await sayTo(tito, 'voces vendem esfiha?');
    text = joined(out);
    assert.match(text, /Não temos \*esfiha\* no nosso cardápio/);
    assert.match(text, /Temos: .*Pastéis/);
    assert.doesNotMatch(text, /1️⃣|Escolha uma opção/i);
    assert.equal((await memoryOf(tito)).order.items.length, 0);
    assert.equal(await prisma.whatsappUnanswered.count({ where: { tenantId: tenant.id, text: { contains: 'esfiha' } } }), 1, 'a pergunta não respondida fica registrada para o dono');

    // (d) o que o dono cadastrou na base de conhecimento tem prioridade sobre o "não temos"
    const vivi = person(21, 'Vivi Campos');
    out = await sayTo(vivi, 'tem estacionamento?');
    text = joined(out);
    assert.match(text, /estacionamento gratuito/);
    assert.doesNotMatch(text, /Não temos/);
    const entry = await prisma.whatsappKnowledge.findFirstOrThrow({ where: { tenantId: tenant.id, title: 'Estacionamento' } });
    assert.ok(entry.hits >= 1, 'a resposta oficial usada é contabilizada');
  });

  await t.test('8. telemetria sem conteúdo sensível e webhook repetido respondido uma única vez', async () => {
    const snapshot = telemetrySnapshot();
    const counters = Object.fromEntries(snapshot.counters.map(entry => [entry.event, entry.count]));
    assert.ok((counters['local.turn'] ?? 0) > 0, 'turnos locais contados');
    assert.ok((counters['agent.fallback_local'] ?? 0) >= 1, 'fallback contabilizado');
    assert.ok((counters['order.placed'] ?? 0) >= 3, 'pedidos registrados contabilizados');
    assert.ok((counters['catalog.search'] ?? 0) >= 2, 'buscas do agente contabilizadas');
    assert.ok((counters['agent.turn'] ?? 0) >= 2, 'turnos do agente contabilizados');
    assert.ok(snapshot.summary.catalogMisses >= 1, 'busca sem resultado contabilizada');
    assert.ok(snapshot.summary.knowledgeReplies >= 1, 'resposta da base de conhecimento contabilizada');
    assert.ok(snapshot.summary.ordersPlaced >= 4 && snapshot.summary.localTurns >= 1, 'pedidos e turnos locais no resumo');
    assert.ok(snapshot.summary.fallbackRate > 0 && snapshot.summary.fallbackRate <= 1, 'taxa de fallback no intervalo real');
    assert.ok(snapshot.summary.catalogMissRate >= 0 && snapshot.summary.catalogMissRate <= 1);
    const raw = JSON.stringify(snapshot);
    assert.doesNotMatch(raw, /55669999|99900011/, 'nenhum telefone nos eventos');
    assert.doesNotMatch(raw, /quentinha|Carla|Ivo|esfiha|Rafa|Sara|Vivi/i, 'nenhum texto de cliente nos eventos');
    assert.ok(snapshot.latency.some(entry => entry.event === 'local.turn' && entry.count > 0));
    assert.deepEqual(sanitizeFields({ phone: '5566999990001', token: 'abc', message: 'oi', ms: 5 }), { message: 'oi', ms: 5 });

    const dup = person(17, 'Nina Duplicada');
    const externalId = `dup-${sfx()}`;
    const first = await processInbound(prisma, { tenantId: tenant.id, jid: dup.jid, phone: dup.phone, name: dup.name, text: 'oi', externalId });
    const second = await processInbound(prisma, { tenantId: tenant.id, jid: dup.jid, phone: dup.phone, name: dup.name, text: 'oi', externalId });
    assert.deepEqual([first.replies.length, second.duplicate, second.replies.length], [1, true, 0], 'mensagem reenviada não é respondida duas vezes');
  });
  void pastelCarne; void pastelQueijo; void medium; void cervejaLata; void complements;
});
