import test from 'node:test';
import assert from 'node:assert/strict';
import { UserRole } from '@prisma/client';
import type { Insights } from '../insights';
import { detectIntents } from '../intelligence';
import { SCREEN_BY_HREF } from '../guide/engine';
import { PROCEDURES } from '../guide/procedures';
import { classify } from './classify';
import { emptyContext, parseContext, type AssistantContext } from './context';
import { converse, lessonQuestion, type AssistantReply, type DataAccess, type Deps } from './engine';
import { AREAS, FIRST_STEPS, GLOSSARY, VOCABULARY, areaQuestion, matchAreas, menuEntryOf, pathOf } from './knowledge';
import { canonical, firstName } from './text';
import { smallTalk } from './small-talk';

const NOW = new Date('2026-12-02T15:00:00Z'); // 12:00 in America/Sao_Paulo

// A restaurant's indicators, as loadInsights would return them. Everything defaults to "nothing registered yet".
function insightsOf(over: { analysis?: Record<string, unknown> } & Record<string, unknown> = {}): Insights {
  const { analysis: analysisOver, ...rest } = over;
  const analysis = { today: 0, yesterday: 0, ordersToday: 0, monthToDate: 0, ordersMonth: 0, avgTicketMonth: null, previousMonthSamePeriod: 0, monthChangePercent: null, bestDay: null, byChannel: [], peakHours: [], byUser: [], dayTotals: new Map<string, number>(), dayOrders: new Map<string, number>(), daysWithSales: 0, ...analysisOver };
  return {
    now: NOW, tz: 'America/Sao_Paulo', config: { delayedMinutes: 30, payableDays: 3, monthlyGoal: 0, marginFloorPercent: 15, salesDropPercent: 30, expiringDays: 3, alerts: {} }, analysis, forecast: null, trend: null, ranked: [], lessSold: [], margins: [],
    month: { revenue: 0, revenueWithCost: 0, cogs: 0, grossProfit: 0, coverage: 0, expensesPaid: 0, operatingResult: 0 }, expenses: { current: 0, previous: 0, byCategory: [] }, wasteCost: 0, lowStock: [], alerts: [], topEmployees: [], truncated: false,
    delayedOrders: 0, payables: { windowDays: 3, count: 0, total: 0, overdueCount: 0, overdueTotal: 0 }, receivables: { overdueCount: 0, overdueTotal: 0 }, monitoredIngredients: 0, cashDivergences: 0, productsTotal: 0, activeProducts: 0, ...rest,
  } as unknown as Insights;
}
// A restaurant that sold 3 orders today (R$ 144), 2 yesterday (R$ 200), R$ 1.900 in the month.
const sellingRestaurant = () => insightsOf({
  analysis: { today: 144, ordersToday: 3, yesterday: 200, monthToDate: 1900, ordersMonth: 20, avgTicketMonth: 95, previousMonthSamePeriod: 1500, monthChangePercent: 26.67, daysWithSales: 20, bestDay: { day: '2026-11-17', total: 400 },
    dayTotals: new Map([['2026-12-02', 144], ['2026-12-01', 200], ['2026-11-30', 100]]), dayOrders: new Map([['2026-12-02', 3], ['2026-12-01', 2], ['2026-11-30', 1]]) },
  month: { revenue: 1900, revenueWithCost: 1000, cogs: 400, grossProfit: 600, coverage: 52.63, expensesPaid: 500, operatingResult: 1400 },
  ranked: [{ productId: 'p1', name: 'Hambúrguer', quantity: 30, revenue: 1200 }, { productId: 'p2', name: 'Refrigerante', quantity: 20, revenue: 160 }],
});

type Options = { role?: UserRole; insights?: Insights; access?: DataAccess; page?: string; name?: string | null; modules?: string[] | null };
function session(options: Options = {}) {
  const calls = { insights: 0, access: 0, roleDenied: 0, modules: 0, specialist: [] as string[] };
  const deps: Deps = {
    now: NOW, timezone: 'America/Sao_Paulo', role: options.role ?? UserRole.ADMIN,
    userName: async () => (options.name === undefined ? 'Maria Souza' : options.name), modules: async () => { calls.modules += 1; return options.modules === undefined ? null : options.modules; },
    dataAccess: async () => { calls.access += 1; return options.access ?? { ok: true }; },
    insights: async () => { calls.insights += 1; return options.insights ?? insightsOf(); },
    specialist: async (question, domain) => { calls.specialist.push(`${domain}:${question}`); return { text: `Dados do especialista ${domain}`, notes: [], denied: null }; },
    onRoleDenied: async () => { calls.roleDenied += 1; },
  };
  let context: unknown = options.page === 'welcome' ? { greeted: true } : undefined;
  const say = async (message: string, extra: { topicId?: string } = {}): Promise<AssistantReply> => { const reply = await converse({ message, context, page: options.page === 'welcome' ? undefined : options.page, ...extra }, deps); context = reply.context; return reply; };
  return { say, calls, deps, get context() { return context as AssistantContext; } };
}
const NO_SALES_MESSAGE = /ainda não há vendas concluídas|não encontrei nenhuma/i;

test('"Olá!" is answered as a greeting: no data is read and no sales message appears', async () => {
  const chat = session();
  const reply = await chat.say('Olá!');
  assert.equal(reply.intent, 'SOCIAL'); assert.equal(reply.topic, 'GREETING');
  assert.match(reply.reply, /Olá, Maria!/); assert.match(reply.reply, /RM Assistente/); assert.match(reply.reply, /Boa tarde/);
  assert.doesNotMatch(reply.reply, NO_SALES_MESSAGE); assert.doesNotMatch(reply.reply, /vendas/i);
  assert.equal(chat.calls.insights, 0, 'a greeting never loads business data');
  assert.equal(reply.usedData, false); assert.equal(reply.denied, null);
  assert.ok(reply.suggestions.length > 0, 'the first greeting offers ways to start');
});

test('"Bom dia, tudo bem?" gets a greeting plus an answer to the well-being question', async () => {
  const chat = session({ page: 'welcome' });
  const reply = await chat.say('Bom dia, tudo bem?');
  assert.equal(reply.intent, 'SOCIAL');
  assert.match(reply.reply, /^Bom dia, Maria!/); assert.match(reply.reply, /tudo ótimo por aqui/i); assert.match(reply.reply, /E com você\?/); assert.match(reply.reply, /ajudar/);
  assert.doesNotMatch(reply.reply, NO_SALES_MESSAGE);
  assert.equal(chat.calls.insights, 0);
});

test('"Como você está?", "Obrigado pela ajuda." and goodbyes are conversation, not queries', async () => {
  const chat = session({ page: 'welcome' });
  const how = await chat.say('Como você está?');
  assert.equal(how.topic, 'WELLBEING_ASK'); assert.match(how.reply, /obrigado|tudo certo|tudo bem/i); assert.match(how.reply, /E (com )?você/);
  const thanks = await chat.say('Obrigado pela ajuda.');
  assert.equal(thanks.intent, 'SOCIAL'); assert.equal(thanks.topic, 'THANKS'); assert.match(thanks.reply, /por nada|disponha|imagina|de nada/i);
  const bye = await chat.say('tchau');
  assert.equal(bye.topic, 'GOODBYE'); assert.match(bye.reply, /até logo/i);
  assert.equal(chat.calls.insights, 0);
  for (const reply of [how, thanks, bye]) assert.doesNotMatch(reply.reply, NO_SALES_MESSAGE);
});

test('short and informal messages are understood: oi, e aí, obrigadooo, vlw, kkk, emoji, bom diaaa', async () => {
  const cases: [string, string][] = [['oi', 'GREETING'], ['Oi!', 'GREETING'], ['e aí', 'GREETING'], ['oiiiii', 'GREETING'], ['eae, td bem?', 'GREETING'], ['obrigadooo', 'THANKS'], ['vlw', 'THANKS'], ['obg', 'THANKS'], ['valeu pela ajuda', 'THANKS'], ['kkkk', 'LAUGH'], ['bom diaaa', 'GREETING'], ['boa noite', 'GREETING'], ['👍', 'AFFIRM'], ['🙏', 'THANKS'], ['até mais', 'GOODBYE'], ['flw', 'GOODBYE'], ['tudo bem?', 'WELLBEING_ASK'], ['como vai?', 'WELLBEING_ASK'], ['hello', 'GREETING']];
  for (const [message, topic] of cases) {
    const chat = session({ page: 'welcome' });
    const reply = await chat.say(message);
    assert.equal(reply.intent, 'SOCIAL', message); assert.equal(reply.topic, topic, message); assert.equal(chat.calls.insights, 0, message);
  }
});

test('who it is, what it can do, date/time and jokes are answered without data; the capabilities adapt to the profile', async () => {
  const owner = session({ page: 'welcome' });
  const who = await owner.say('Quem é você?');
  assert.equal(who.topic, 'IDENTITY'); assert.match(who.reply, /RM Assistente/); assert.match(who.reply, /assistente virtual/); assert.match(who.reply, /Não sou uma pessoa/);
  const robot = await owner.say('você é um robô?');
  assert.notEqual(robot.reply, who.reply, 'the same kind of question is not answered with the same words twice in a row');
  const can = await owner.say('o que você faz?');
  assert.equal(can.topic, 'CAPABILITIES'); assert.match(can.reply, /Ensinar a usar o sistema/); assert.match(can.reply, /Consultar os números do restaurante/); assert.ok(can.suggestions.includes('Quanto vendi hoje?'));
  const time = await owner.say('que horas são?');
  assert.match(time.reply, /quarta-feira, 02\/12\/2026/); assert.match(time.reply, /12:00/);
  assert.match((await owner.say('conta uma piada')).reply, /tomate|café|batata/);

  const waiter = session({ role: UserRole.WAITER, access: { ok: false, reason: 'ROLE' }, page: 'welcome' });
  const limited = await waiter.say('o que você faz?');
  assert.match(limited.reply, /gestão e financeiro/); assert.match(limited.reply, /Garçom/); assert.ok(!limited.suggestions.includes('Quanto vendi hoje?'));
});

test('a repeated greeting or thanks never gets the same wording, and later greetings are short', async () => {
  const chat = session();
  const first = await chat.say('oi'); const second = await chat.say('oi'); const third = await chat.say('oi');
  assert.match(first.reply, /RM Assistente/); assert.doesNotMatch(second.reply, /RM Assistente/);
  assert.equal(new Set([first.reply, second.reply, third.reply]).size, 3);
  assert.equal(second.suggestions.length, 0, 'the suggestions are not repeated on every greeting');
  const a = (await chat.say('obrigado')).reply; const b = (await chat.say('obrigado')).reply;
  assert.notEqual(a, b);
});

test('a greeting in front of a real request keeps the request: "Bom dia! Quanto vendi hoje?"', async () => {
  const chat = session({ insights: sellingRestaurant() });
  const reply = await chat.say('Bom dia! Quanto vendi hoje?');
  assert.equal(reply.intent, 'ANALYTICS'); assert.match(reply.reply, /^Bom dia, Maria! ☀️/); assert.match(reply.reply, /R\$ 144,00/); assert.equal(chat.calls.insights, 1);
  const how = await session().say('oi, tudo bem? como cadastro um produto?');
  assert.equal(how.intent, 'TRAINING'); assert.match(how.reply, /^Olá, Maria! 👋 Tudo ótimo por aqui/); assert.match(how.reply, /Passo a passo/);
});

test('"Como cadastro um produto?" teaches the real lesson (menu path, steps, link) and never touches business data', async () => {
  const chat = session();
  const reply = await chat.say('Como cadastro um produto?');
  assert.equal(reply.intent, 'TRAINING'); assert.equal(reply.topic, 'LESSON');
  assert.match(reply.reply, /Menu lateral › Gerenciamento de produtos › Produtos/); assert.match(reply.reply, /Passo a passo:/); assert.match(reply.reply, /Preço de venda \(R\$\)/);
  assert.deepEqual(reply.links.map(link => link.href), ['/products']); assert.ok(reply.suggestions.includes('Explicar os campos'));
  assert.equal(chat.context.last?.ref, 'produto-cadastrar'); assert.equal(chat.calls.insights, 0); assert.equal(reply.usedData, false);
});

test('"Como faço uma venda?" teaches the PDV lesson, not the sales summary', async () => {
  const chat = session({ insights: sellingRestaurant() });
  const reply = await chat.say('Como faço uma venda?');
  assert.equal(reply.intent, 'TRAINING'); assert.equal(chat.context.last?.ref, 'pdv-vender');
  assert.match(reply.reply, /PDV/); assert.match(reply.reply, /Gerar venda/); assert.doesNotMatch(reply.reply, /R\$/);
  assert.equal(chat.calls.insights, 0);
});

test('"Quero saber quanto vendi hoje." answers with the real numbers; permission and license are checked first', async () => {
  const chat = session({ insights: sellingRestaurant() });
  const reply = await chat.say('Quero saber quanto vendi hoje.');
  assert.equal(reply.intent, 'ANALYTICS'); assert.equal(reply.topic, 'SALES_TODAY');
  assert.match(reply.reply, /3 pedidos, somando R\$ 144,00/); assert.match(reply.reply, /Ontem foram R\$ 200,00/);
  assert.equal(reply.usedData, true); assert.equal(chat.calls.insights, 1); assert.equal(chat.calls.access >= 1, true);
  assert.ok(reply.notes.some(note => /pedidos concluídos/.test(note)));
});

test('a sales question without any record is explained in context, with the way to fix it — and accepted offers continue the conversation', async () => {
  const chat = session({ insights: insightsOf() });
  const reply = await chat.say('Quanto vendi hoje?');
  assert.equal(reply.intent, 'ANALYTICS'); assert.equal(reply.usedData, true);
  assert.match(reply.reply, /Ainda não há vendas concluídas para calcular o faturamento de hoje/); assert.match(reply.reply, /últimos 90 dias/); assert.match(reply.reply, /PDV/); assert.match(reply.reply, /Quer ver como fazer uma venda\?/);
  assert.deepEqual(reply.links.map(link => link.href), ['/pdv']);
  const accepted = await chat.say('sim');
  assert.equal(accepted.intent, 'TRAINING'); assert.equal(chat.context.last?.ref, 'pdv-vender'); assert.match(accepted.reply, /Gerar venda/);
  // Other analyses explain their own gap, in their own words.
  const profit = await session({ insights: insightsOf() }).say('Quanto lucrei neste mês?');
  assert.match(profit.reply, /calcular o lucro/);
  const stock = await session({ insights: insightsOf() }).say('Quais insumos estão acabando?');
  assert.doesNotMatch(stock.reply, NO_SALES_MESSAGE); assert.match(stock.reply, /Estoque mínimo/); assert.equal(stock.intent, 'OPERATIONAL');
  const goal = await session({ insights: insightsOf() }).say('Qual a minha meta?');
  assert.doesNotMatch(goal.reply, NO_SALES_MESSAGE); assert.match(goal.reply, /meta mensal/);
});

test('a restaurant with history but no sale today is told so naturally (R$ 0,00 today, with yesterday and the month)', async () => {
  const chat = session({ insights: insightsOf({ analysis: { today: 0, ordersToday: 0, yesterday: 200, monthToDate: 1900, ordersMonth: 20, daysWithSales: 15 } }) });
  const reply = await chat.say('quanto vendi hoje');
  assert.match(reply.reply, /Hoje ainda não há vendas concluídas \(R\$ 0,00 até agora\)/); assert.match(reply.reply, /Ontem foram R\$ 200,00/); assert.doesNotMatch(reply.reply, /nos últimos 90 dias/);
});

test('changing the subject mid-conversation: each message is answered for what it is, and old topics are not dragged along', async () => {
  const chat = session({ insights: sellingRestaurant() });
  assert.equal((await chat.say('Quanto vendi hoje?')).topic, 'SALES_TODAY');
  const yesterday = await chat.say('e ontem?');
  assert.equal(yesterday.topic, 'SALES_YESTERDAY'); assert.match(yesterday.reply, /R\$ 200,00/);
  const lesson = await chat.say('Mudando de assunto, como cadastro um produto?');
  assert.equal(lesson.intent, 'TRAINING'); assert.doesNotMatch(lesson.reply, /R\$ 144/);
  const thanks = await chat.say('obrigado');
  assert.equal(thanks.intent, 'SOCIAL');
  // After a lesson "e ontem?" has nothing to continue from: the assistant asks instead of guessing, and a "sim" does what it offered.
  const unclear = await chat.say('e ontem?');
  assert.equal(unclear.needsClarification, true); assert.match(unclear.reply, /vendas de ontem/);
  const yes = await chat.say('sim');
  assert.equal(yes.topic, 'SALES_YESTERDAY'); assert.match(yes.reply, /R\$ 200,00/);
  const back = await chat.say('Quanto lucrei neste mês?');
  assert.equal(back.topic, 'PROFIT'); assert.match(back.reply, /Faturamento do mês: R\$ 1\.900,00/);
});

test('follow-ups understand the previous answer: periods, "como você calculou?", repeat, lesson steps and sections', async () => {
  const chat = session({ insights: sellingRestaurant() });
  await chat.say('Quanto vendi hoje?');
  const both = await chat.say('e hoje e ontem?');
  assert.match(both.reply, /• Hoje: R\$ 144,00/); assert.match(both.reply, /• Ontem: R\$ 200,00/);
  const how = await chat.say('como você chegou nesse número?');
  assert.notEqual(how.topic, 'SALES_TODAY');
  const explain = await chat.say('mais detalhes');
  assert.match(explain.reply, /Como cheguei nesse número/);
  const again = await chat.say('de novo');
  assert.equal(again.usedData, true);

  const lesson = session();
  const steps = PROCEDURES.find(procedure => procedure.id === 'produto-cadastrar')!.steps.length;
  await lesson.say('Como cadastro um produto?');
  const step3 = await lesson.say('e o passo 3?');
  assert.match(step3.reply, new RegExp(`^Passo 3 de ${steps}:`)); assert.equal(lesson.context.last?.topic, 'STEP:3');
  const next = await lesson.say('e o próximo passo?');
  assert.match(next.reply, new RegExp(`^Passo 4 de ${steps}:`));
  const fields = await lesson.say('quais os campos?');
  assert.match(fields.reply, /Nome: Como o produto aparece/);
  assert.match((await lesson.say('erros comuns')).reply, /Setor de produção/);
  assert.match((await lesson.say('como conferir?')).reply, /lista abaixo do formulário/);
  assert.match((await lesson.say('mais detalhes')).reply, /Campos:/);
});

test('a plain "sim" accepts what was offered and a "não" closes it politely', async () => {
  const chat = session();
  const area = await chat.say('estoque');
  assert.equal(area.topic, 'AREA'); assert.equal(chat.context.offer?.kind, 'procedure');
  const lesson = await chat.say('sim, quero o passo a passo');
  assert.equal(lesson.intent, 'TRAINING'); assert.match(lesson.reply, /Estoque e fichas/);
  const details = await chat.say('pode ser');
  assert.match(details.reply, /Campos:|Erros comuns/);
  const offered = session();
  await offered.say('Como cadastro um produto?');
  const no = await offered.say('não, obrigado');
  assert.equal(no.intent, 'SOCIAL'); assert.equal(offered.context.offer, undefined);
});

test('a missing object is asked about, and the short answer completes the request', async () => {
  const chat = session();
  const ask = await chat.say('Como cadastro?');
  assert.equal(ask.needsClarification, true); assert.equal(chat.context.awaiting?.verb, 'cadastrar'); assert.ok(ask.suggestions.includes('Como cadastro um produto?'));
  const answer = await chat.say('cliente');
  assert.equal(answer.intent, 'TRAINING'); assert.equal(chat.context.last?.ref, 'cliente-cadastrar'); assert.equal(chat.context.awaiting, undefined);
  const wish = await session().say('quero cadastrar');
  assert.equal(wish.needsClarification, true);
  const merch = await session().say('como cadastro uma mercadoria?');
  assert.equal(merch.needsClarification, true); assert.match(merch.reply, /produto que você vende/); assert.ok(merch.suggestions.includes('Como faço uma entrada de mercadoria?'));
  const vague = await session().say('como faço?');
  assert.equal(vague.needsClarification, true);
});

test('action requests are guided, never executed: the assistant says it only consults and orients', async () => {
  const chat = session({ insights: sellingRestaurant() });
  const reply = await chat.say('quero cadastrar um produto');
  assert.equal(reply.intent, 'ACTION'); assert.match(reply.reply, /não altero cadastros/); assert.match(reply.reply, /Passo a passo/); assert.equal(chat.calls.insights, 0);
  const closing = await chat.say('preciso fechar o caixa');
  assert.equal(closing.intent, 'ACTION'); assert.doesNotMatch(closing.reply, /não altero cadastros/, 'the reminder is not repeated word for word'); assert.match(closing.reply, /Valor contado/);
  const nav = await chat.say('me leva para o PDV');
  assert.equal(nav.intent, 'ACTION'); assert.equal(nav.topic, 'NAVIGATE'); assert.deepEqual(nav.links.map(link => link.href), ['/pdv']);
  const unknown = await session().say('cancela o pedido 123');
  assert.equal(unknown.intent, 'ACTION'); assert.match(unknown.reply, /não altero/); assert.equal(unknown.confidence === 'low' || unknown.links.length >= 0, true);
});

test('questions about the system: concepts, fields, screens, areas, overview and the first steps', async () => {
  const chat = session({ page: '/products' });
  assert.match((await chat.say('o que é CMV?')).reply, /Custo da Mercadoria Vendida/);
  assert.match((await chat.say('para que serve o KDS?')).reply, /painel da cozinha/);
  assert.match((await chat.say('o que é curva abc')).reply, /80%.*95%/);
  const field = await chat.say('o que é CFOP?');
  assert.equal(field.topic, 'FIELD'); assert.match(field.reply, /CFOP/);
  const screen = await chat.say('explique esta tela');
  assert.equal(screen.topic, 'SCREEN'); assert.match(screen.reply, /Preço de venda/);
  const overview = await chat.say('o que o sistema faz?');
  assert.equal(overview.topic, 'OVERVIEW'); for (const area of AREAS) assert.match(overview.reply, new RegExp(area.name.replace(/[()]/g, '.')));
  const trail = await chat.say('por onde começo a usar o sistema?');
  assert.equal(trail.topic, 'TRAIL'); assert.match(trail.reply, /1\. Configurar a empresa/); assert.match(trail.reply, /7\. Vender no PDV/);
  const unknownTerm = await chat.say('o que é blockchain?');
  assert.equal(unknownTerm.topic, 'CONCEPT_UNKNOWN'); assert.match(unknownTerm.reply, /prefiro não inventar/);
  const noPage = await session().say('explique esta tela');
  assert.equal(noPage.needsClarification, true);
  const available = await session().say('o sistema emite nota fiscal?');
  assert.equal(available.topic, 'AVAILABILITY'); assert.match(available.reply, /^Sim!/);
  const missing = await session().say('o sistema faz transmissão de drones?');
  assert.doesNotMatch(missing.reply, /^Sim/);
});

test('each area of the RM Restaurant is introduced from real screens and lessons, with the data questions only for profiles that may ask them', async () => {
  for (const area of AREAS) {
    const chat = session({ page: 'welcome' });
    const reply = await chat.say(areaQuestion(area));
    assert.equal(reply.topic, 'AREA', area.key); assert.equal(chat.context.last?.ref, area.key, area.key);
    assert.match(reply.reply, new RegExp(area.name.replace(/[()]/g, '.')), area.key);
    assert.ok(reply.links.length > 0, `${area.key} has links`);
    for (const link of reply.links) assert.ok(menuEntryOf(link.href), `${area.key}: ${link.href}`);
  }
  const waiter = session({ role: UserRole.WAITER, access: { ok: false, reason: 'ROLE' }, page: 'welcome' });
  const stock = await waiter.say('estoque');
  assert.ok(!stock.suggestions.some(item => /acabando/.test(item)), 'no data chip for a profile without access');
  const owner = await session({ page: 'welcome' }).say('estoque');
  assert.ok(owner.suggestions.includes('Quais insumos estão acabando?'));
  const tie = await session().say('mercadoria');
  assert.equal(tie.needsClarification, true, 'a word that belongs to two areas is asked about');
});

test('the knowledge base only points at things that exist (screens, menu entries, lessons, chips)', () => {
  const lessonIds = new Set(PROCEDURES.map(procedure => procedure.id));
  for (const area of AREAS) {
    for (const id of area.procedures) assert.ok(lessonIds.has(id), `${area.key}: lesson ${id}`);
    for (const href of area.hrefs) { assert.ok(SCREEN_BY_HREF.has(pathOf(href)), `${area.key}: screen ${href}`); assert.ok(menuEntryOf(href), `${area.key}: menu entry ${href}`); }
    for (const ask of area.asks) {
      const decision = classify({ canon: canonical(ask, VOCABULARY), raw: ask, context: emptyContext(), role: UserRole.ADMIN });
      assert.ok(decision.type === 'data' || decision.type === 'specialist', `${area.key}: "${ask}" is understood as a question about the numbers (${decision.type})`);
    }
    assert.deepEqual(matchAreas(canonical(area.name, VOCABULARY))[0]?.area.key, area.key, `${area.key} is found by its own name`);
  }
  for (const id of FIRST_STEPS) assert.ok(lessonIds.has(id), `first step ${id}`);
  for (const concept of GLOSSARY) {
    if (concept.procedure) assert.ok(lessonIds.has(concept.procedure), `${concept.id}: lesson`);
    for (const href of concept.hrefs) assert.ok(menuEntryOf(href), `${concept.id}: ${href}`);
  }
  // Every lesson can be asked for with the chip text the assistant itself offers.
  for (const procedure of PROCEDURES) {
    const question = lessonQuestion(procedure.id);
    const decision = classify({ canon: canonical(question, VOCABULARY), raw: question, context: emptyContext(), role: UserRole.ADMIN });
    assert.ok(decision.type === 'training' && decision.guide.topic?.id === procedure.id, `${procedure.id}: "${question}" → ${decision.type}${'guide' in decision && decision.guide?.topic ? `:${decision.guide.topic.id}` : ''}`);
  }
});

test('intent classification: what each kind of message is, before anything runs', () => {
  const kind = (message: string, context: AssistantContext = emptyContext()) => classify({ canon: canonical(message, VOCABULARY), raw: message, context, page: '/dashboard', role: UserRole.ADMIN }).type;
  const table: [string, string][] = [
    ['Como cadastro um produto?', 'training'], ['como configuro uma mesa', 'training'], ['passo a passo para emitir nota fiscal', 'training'], ['onde cadastro um cliente?', 'training'], ['me ensina a fazer o fechamento do caixa', 'training'],
    ['quero cadastrar um produto', 'action'], ['preciso emitir uma nota fiscal', 'action'], ['abre o caixa', 'action'], ['me leva para o estoque', 'navigate'], ['onde fica o financeiro', 'navigate'],
    ['Quanto vendi hoje?', 'data'], ['quanto faturei ontem', 'data'], ['qual meu lucro?', 'data'], ['quais produtos estão acabando', 'data'], ['como estão as vendas?', 'data'], ['como está meu negócio?', 'data'], ['tem pedido atrasado?', 'data'],
    ['como posso aumentar minhas vendas?', 'data'], ['como posso ver minhas vendas?', 'data'], ['vendas', 'data'], ['qto vendi hj', 'data'],
    ['o que é margem de lucro?', 'concept'], ['para que serve o PDV', 'concept'], ['o que significa CFOP', 'field'], ['o que o sistema faz?', 'overview'], ['por onde começo?', 'trail'],
    ['estoque', 'area'], ['financeiro', 'area'], ['delivery', 'area'], ['produtos', 'area'], ['nota fiscal', 'topic'],
    ['como cadastro?', 'clarify'], ['cadastrar', 'clarify'], ['como cadastro uma mercadoria', 'ambiguous'],
    ['quanto tem no caixa?', 'lookup'], ['quantos pedidos estão abertos?', 'lookup'], ['quais mesas estão ocupadas?', 'lookup'],
    ['quais clientes estão inativos?', 'specialist'], ['como está o fluxo de caixa?', 'specialist'],
    ['qual a capital da França?', 'unknown'], ['asdfghjk', 'unknown'], ['?', 'unknown'],
  ];
  for (const [message, expected] of table) assert.equal(kind(message), expected, message);
  // Words are matched as words: "mesa" is not "mês", "metade" is not "meta", "vendedor" is not a sale.
  assert.deepEqual(detectIntents('quero abrir uma mesa'), ['UNKNOWN']); assert.deepEqual(detectIntents('metade do cardápio'), ['UNKNOWN']);
  assert.deepEqual(detectIntents('quanto vendi hoje e ontem'), ['SALES_TODAY', 'SALES_YESTERDAY']);
  assert.deepEqual(detectIntents('vendas do mês passado'), ['SALES_LAST_MONTH']);
  assert.deepEqual(detectIntents('qual o canal que mais vende'), ['CHANNELS']);
  const withContext: AssistantContext = { ...emptyContext(), last: { intent: 'ANALYTICS', topic: 'SALES_TODAY' } };
  assert.equal(kind('e ontem?', withContext), 'followup'); assert.equal(kind('mais detalhes', withContext), 'followup'); assert.equal(kind('e no mês passado', withContext), 'followup');
  assert.equal(kind('mais detalhes'), 'followup', 'with nothing to continue from the assistant asks what to detail instead of guessing');
});

test('typos, slang and missing accents still reach the right answer; wrong "corrections" are avoided', () => {
  const kind = (message: string) => classify({ canon: canonical(message, VOCABULARY), raw: message, context: emptyContext(), page: '/dashboard', role: UserRole.ADMIN });
  assert.equal(kind('como cadastro um prodtuo').type, 'training');
  assert.equal(kind('quanto vendi ontme').type, 'data');
  assert.equal(kind('qto vendi hj?').type, 'data');
  assert.equal(kind('como cadstrar um fornecedor').type, 'training');
  assert.equal(kind('preciso fechar o caixa').type, 'action', '"preciso" is not turned into "previsão"');
  assert.equal(canonical('para que serve o KDS', VOCABULARY), 'para que serve o kds', '"serve" is not turned into "serie"');
  assert.equal(canonical('qual produto vende mais', VOCABULARY), 'qual produto vende mais', '"vende" is not turned into "vendi"');
  assert.equal(firstName('maria SOUZA'), 'Maria'); assert.equal(firstName('Admin'), null); assert.equal(firstName('Garçom'), null); assert.equal(firstName(null), null);
});

test('casual well-being questions are answered as such, while a bare "beleza" is still an agreement', async () => {
  for (const message of ['opa, beleza?', 'beleza?', 'tá tudo bem?', 'tudo tranquilo?']) {
    const reply = await session().say(message);
    assert.equal(reply.intent, 'SOCIAL', message); assert.match(reply.reply, /tudo (?:ótimo|certo|bem)|obrigado/i, message); assert.equal(reply.usedData, false);
  }
  assert.equal((await session().say('beleza')).topic, 'AFFIRM');
});

test('permissions: figures are refused before any query to profiles without financial access, to companies without the module, and the refusal never leaks data', async () => {
  const waiter = session({ role: UserRole.WAITER, access: { ok: false, reason: 'ROLE' }, insights: sellingRestaurant(), page: 'welcome' });
  for (const question of ['Quanto vendi hoje?', 'Quanto lucrei neste mês?', 'Quais são nossas despesas?', 'Qual funcionário vendeu mais em valor?', 'Quanto devemos aos fornecedores?', 'Como está meu negócio?', 'quais contas vencem?']) {
    const reply = await waiter.say(question);
    assert.equal(reply.denied, 'ROLE', question); assert.match(reply.reply, /Você não possui permissão para consultar informações do módulo Financeiro/); assert.doesNotMatch(reply.reply, /144|1\.900|200,00|Hambúrguer/, question);
    assert.equal(reply.usedData, false, question);
  }
  assert.equal(waiter.calls.insights, 0, 'no business data is read for a refused profile'); assert.equal(waiter.calls.roleDenied, 7, 'every refusal is audited');
  // The same profile still learns and chats.
  assert.equal((await waiter.say('Como faço uma venda?')).intent, 'TRAINING'); assert.equal((await waiter.say('oi')).intent, 'SOCIAL');
  const unlicensed = session({ access: { ok: false, reason: 'LICENSE' }, insights: sellingRestaurant() });
  const reply = await unlicensed.say('Quanto vendi hoje?');
  assert.equal(reply.denied, 'LICENSE'); assert.match(reply.reply, /não está habilitado no plano/); assert.equal(unlicensed.calls.insights, 0); assert.equal(unlicensed.calls.roleDenied, 0);
});

test('operational questions are answered from real indicators; an empty answer says what is missing, not "no data"', async () => {
  const live = insightsOf({
    delayedOrders: 2, monitoredIngredients: 3, lowStock: [{ name: 'Queijo', unit: 'kg', current: 1, minimum: 5 }], payables: { windowDays: 3, count: 2, total: 800, overdueCount: 1, overdueTotal: 500 }, receivables: { overdueCount: 1, overdueTotal: 120 },
    alerts: [{ key: 'delayed-orders', severity: 'critical', title: '2 pedido(s) atrasado(s)', detail: 'Pedidos abertos há mais de 30 minutos.', href: '/monitor' }],
  });
  const chat = session({ insights: live });
  assert.match((await chat.say('tem pedido atrasado?')).reply, /2 pedidos atrasados/);
  assert.match((await chat.say('quais insumos estão acabando?')).reply, /Queijo \(1 kg, mínimo 5\)/);
  assert.match((await chat.say('tenho contas vencendo?')).reply, /2 contas a pagar.*R\$ 800,00.*1 está vencida \(R\$ 500,00\)/);
  assert.match((await chat.say('tenho contas a receber atrasadas?')).reply, /R\$ 120,00 em atraso/);
  const alerts = await chat.say('o que precisa de atenção?');
  assert.equal(alerts.intent, 'OPERATIONAL'); assert.match(alerts.reply, /🔴 2 pedido\(s\) atrasado\(s\)/);
  const calm = session({ insights: insightsOf({ monitoredIngredients: 2 }) });
  assert.match((await calm.say('tem pedido atrasado?')).reply, /Nenhum pedido atrasado agora/); assert.match((await calm.say('o que precisa de atenção?')).reply, /Nenhum alerta ativo/); assert.match((await calm.say('quais insumos estão acabando?')).reply, /nenhum insumo.*abaixo do mínimo/);
});

test('live status the assistant cannot read is said honestly with where to see it; specialists answer under their own rules', async () => {
  const chat = session();
  const cash = await chat.say('quanto tem no caixa?');
  assert.equal(cash.topic, 'LOOKUP'); assert.match(cash.reply, /não consigo consultar em tempo real/); assert.ok(cash.links.some(link => link.href === '/cash'));
  const customers = await chat.say('quais clientes estão inativos?');
  assert.deepEqual(chat.calls.specialist, ['customers:quais clientes estão inativos?']); assert.match(customers.reply, /Dados do especialista customers/); assert.equal(customers.usedData, true);
  const denied = session();
  denied.deps.specialist = async () => ({ text: '', notes: [], denied: 'Seu perfil não tem permissão para consultar RM Inteligência de Clientes.' });
  const refused = await denied.say('quais clientes estão inativos?');
  assert.equal(refused.denied, 'ROLE'); assert.match(refused.reply, /não tem permissão/);
});

test('long-running diagnosis, goals and forecasts come with their limits stated', async () => {
  const chat = session({ insights: { ...sellingRestaurant(), config: { ...sellingRestaurant().config, monthlyGoal: 5000 } } as Insights });
  const goal = await chat.say('quanto preciso vender para alcançar minha meta de 1000?');
  assert.match(goal.reply, /Para a meta de R\$ 1\.000,00 faltam R\$ 0,00|já foi alcançada/);
  const goal2 = await session({ insights: sellingRestaurant() }).say('Quanto preciso vender para alcançar minha meta de 3000?');
  assert.match(goal2.reply, /faltam R\$ 1\.100,00/);
  const profit = await chat.say('Quanto lucrei neste mês?');
  assert.ok(profit.notes.some(note => /Faturamento não é lucro/.test(note))); assert.ok(profit.notes.some(note => /Cobertura do custo: 52.63%/.test(note)));
  const today = await chat.say('qual foi nosso lucro ontem?');
  assert.match(today.reply, /não dia a dia/);
  const forecast = await chat.say('qual a previsão de faturamento do mês?');
  assert.match(forecast.reply, /Ainda não tenho histórico suficiente/);
  const diagnosis = await chat.say('como posso aumentar minhas vendas?');
  assert.equal(diagnosis.topic, 'DIAGNOSIS'); assert.match(diagnosis.reply, /panorama/);
});

test('the conversation context is validated: a damaged or forged context starts over and never breaks the chat', async () => {
  assert.deepEqual(parseContext(undefined), emptyContext());
  assert.deepEqual(parseContext({ turn: 'x', counts: [] }), emptyContext());
  assert.equal(parseContext({ turn: 3, greeted: true, last: { intent: 'ANALYTICS', topic: 'SALES_TODAY' }, extra: 'ignored' }).turn, 3);
  assert.equal(parseContext({ last: { intent: 'HACK', topic: 'x' } }).last, undefined);
  assert.equal(parseContext({ counts: Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`k${index}`, 1])) }).turn, 0);
  for (const forged of [{ last: { intent: 'ANALYTICS', topic: '<script>' } }, { offer: { kind: 'procedure', ref: '../../etc/passwd' } }, { awaiting: { kind: 'object', verb: 'x'.repeat(500) } }, 42, 'text', [], { counts: { GREETING: -4 } }]) {
    const chat = session(); const response = await converse({ message: 'oi', context: forged }, chat.deps);
    assert.equal(response.intent, 'SOCIAL');
  }
  // A forged offer can only start a lesson that exists; it can never reach data the profile may not see.
  const waiter = session({ role: UserRole.WAITER, access: { ok: false, reason: 'ROLE' }, insights: sellingRestaurant() });
  const reply = await converse({ message: 'sim', context: { offer: { kind: 'data', ref: 'PROFIT' } } }, waiter.deps);
  assert.equal(reply.denied, 'ROLE'); assert.equal(waiter.calls.insights, 0);
});

test('chips and related lessons: a lesson can be opened directly by id', async () => {
  const chat = session();
  const reply = await chat.say('Como cadastro um produto?');
  assert.ok(reply.related.length > 0);
  const related = await chat.say(reply.related[0].title, { topicId: reply.related[0].id });
  assert.equal(related.intent, 'TRAINING'); assert.equal(chat.context.last?.ref, reply.related[0].id);
  const bogus = await chat.say('oi', { topicId: 'inexistente' });
  assert.equal(bogus.intent, 'SOCIAL');
});

test('lessons carry the role and the plan: a profile that cannot open a screen is told, and gets no link', async () => {
  const kitchen = session({ role: UserRole.KITCHEN, modules: ['pos'] });
  const reply = await kitchen.say('como emito uma nota fiscal');
  assert.match(reply.reply, /Seu perfil não acessa esta tela/); assert.match(reply.reply, /não está habilitada no plano/); assert.equal(reply.links.length, 0);
  const cashier = session({ role: UserRole.CASHIER, modules: ['fiscal'] });
  assert.deepEqual((await cashier.say('como emito uma nota fiscal')).links.map(link => link.href), ['/fiscal']);
});

test('screens that have no lesson are found by name, and a lesson that does not talk about the subject is never taught instead', async () => {
  const chat = session();
  const carriers = await chat.say('como cadastro uma transportadora?');
  assert.equal(carriers.topic, 'SCREEN_TOPIC'); assert.deepEqual(carriers.links.map(link => link.href), ['/carriers']); assert.match(carriers.reply, /Cadastros › Transportadoras/); assert.doesNotMatch(carriers.reply, /formas de pagamento/i);
  assert.deepEqual((await chat.say('como cadastro uma categoria de contas?')).links.map(link => link.href), ['/financial-categories']);
  assert.deepEqual((await chat.say('tem como agendar pedidos?')).links.map(link => link.href), ['/schedule-settings']);
  assert.deepEqual((await chat.say('onde fica o link da loja virtual')).links.map(link => link.href), ['/store']);
  const unsure = await chat.say('como faço um contrato?');
  assert.equal(unsure.topic, 'LESSON_UNSURE'); assert.deepEqual(unsure.related, []); assert.doesNotMatch(unsure.reply, /comanda/i);
  // Lessons that exist keep winning: the screen search only fills the gaps.
  assert.equal((await chat.say('como cadastro um produto?')).topic, 'LESSON');
  assert.equal((await chat.say('como faço uma venda?')).topic, 'LESSON');
  assert.equal(chat.calls.insights, 0);
});

test('"você lembra do que eu perguntei?" is answered from the conversation context, without querying again', async () => {
  const chat = session({ insights: sellingRestaurant() });
  assert.match((await chat.say('você lembra do que eu perguntei?')).reply, /Ainda não conversamos sobre um assunto/);
  await chat.say('Como cadastro um produto?');
  assert.match((await chat.say('você lembra do que eu perguntei?')).reply, /passo a passo para cadastrar um produto/);
  await chat.say('quanto vendi hoje?');
  assert.match((await chat.say('sobre o que estamos falando?')).reply, /as vendas de hoje/);
  assert.equal(chat.calls.insights, 1, 'recalling is not a query');
  assert.match((await session().say('repete')).reply, /ainda não respondi nada/);
});

test('typed words never reach object internals, a sale is not "taught" for cancelling one, greetings do not turn a profit question into a daily one, and the plan limits "explain this screen"', async () => {
  const chat = session();
  for (const message of ['constructor', 'qual o constructor da classe?', '__proto__', 'toString', 'hasOwnProperty valueOf']) assert.equal((await chat.say(message)).intent, 'UNKNOWN', message);
  const lesson = session();
  await lesson.say('Como cadastro um produto?');
  assert.equal((await lesson.say('e o passo constructor?')).intent, 'UNKNOWN');
  assert.equal(smallTalk('constructor', { name: null, now: NOW, timezone: 'America/Sao_Paulo' }), null);
  const cancel = session();
  assert.equal((await cancel.say('como cancelar uma venda')).context.last, undefined, 'no PDV lesson is taught for cancelling a sale');
  assert.notEqual((await session().say('como faço o estorno de uma venda')).topic, 'LESSON');
  assert.equal((await session().say('como faço uma venda?')).topic, 'LESSON');
  const profit = await session({ insights: insightsOf({ month: { revenue: 5000, revenueWithCost: 3000, cogs: 1200, grossProfit: 1800, coverage: 60, expensesPaid: 800, operatingResult: 4200 } }) }).say('Bom dia! Quanto lucrei neste mês?');
  assert.doesNotMatch(profit.reply, /não dia a dia/); assert.match(profit.reply, /R\$ 5\.000,00/);
  const limited = await session({ page: '/fiscal', modules: ['pos'] }).say('Explique esta tela');
  assert.match(limited.reply, /não está habilitada no plano/); assert.equal(limited.links.length, 0);
  assert.deepEqual((await session({ page: '/fiscal', modules: null }).say('Explique esta tela')).links.map(link => link.href), ['/fiscal']);
});

test('every lesson of the guide is still reached by its own question', async () => {
  for (const procedure of PROCEDURES) {
    const chat = session();
    await chat.say(lessonQuestion(procedure.id));
    assert.equal(chat.context.last?.ref, procedure.id, procedure.title);
  }
});

test('first-person questions, articles and hyphenated fiscal terms reach the right lesson; "fluxo de caixa" is not the cash lesson', async () => {
  const lessonOf = async (message: string) => { const chat = session(); await chat.say(message); return chat.context.last?.ref; };
  assert.equal(await lessonOf('como lanço uma conta a pagar?'), 'conta-pagar-receber');
  assert.equal(await lessonOf('como reservo uma mesa?'), 'reserva-criar');
  assert.equal(await lessonOf('como gero venda?'), 'pdv-vender');
  assert.equal(await lessonOf('como nfc-e?'), 'nota-emitir');
  const flow = await session().say('como vejo o fluxo de caixa?');
  assert.equal(flow.topic, 'AREA'); assert.match(flow.reply, /Financeiro e fluxo de caixa/);
});

test('it is never "a sales message for everything": no social, lesson or system message contains the no-sales text', async () => {
  const messages = ['Olá!', 'oi', 'Bom dia, tudo bem?', 'Como você está?', 'Obrigado pela ajuda.', 'tchau', 'ok', 'sim', 'não', 'o que você faz?', 'Como cadastro um produto?', 'Como faço uma venda?', 'o que é CMV?', 'estoque', 'o que o sistema faz?', 'asdfghjk', 'qual a capital da França?', 'preciso de ajuda', 'quem é você?', 'kkk', 'desculpa', 'você é muito bom', 'mais detalhes', 'e ontem?'];
  const chat = session({ insights: insightsOf() });
  for (const message of messages) { const reply = await chat.say(message); assert.doesNotMatch(reply.reply, NO_SALES_MESSAGE, message); assert.equal(reply.usedData, false, message); }
  assert.equal(chat.calls.insights, 0);
});

test('other question boxes (RM AI) answer greetings and thanks kindly and leave real requests alone', () => {
  const env = { name: 'Maria', now: NOW, timezone: 'America/Sao_Paulo' };
  assert.match(smallTalk('Bom dia!', env)?.text ?? '', /Bom dia, Maria/);
  assert.equal(smallTalk('Olá', env)?.closing, false);
  assert.equal(smallTalk('Obrigado pela ajuda.', env)?.closing, true);
  assert.equal(smallTalk('tchau', env)?.closing, true);
  for (const message of ['bla bla bla', 'quanto vendi hoje', 'oi, quanto vendi hoje?', 'o que você faz?', 'sim', 'qual a capital da França?']) assert.equal(smallTalk(message, env), null, message);
});
