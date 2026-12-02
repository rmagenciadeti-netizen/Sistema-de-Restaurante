import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { PROCEDURES } from '../lib/guide/procedures';
import { signAccessToken } from '../middleware/auth';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Own file/process: the conversation endpoint is exercised end to end with real data.
const enabled = process.env.RUN_DB_TESTS === '1';
const suffix = () => randomBytes(4).toString('hex');
const SENTINELS = ['8888.88', '8.888,88', '5555.55', '5.555,55', '7777.77', '7.777,77'];

async function company(label: string) {
  const id = suffix(); let seq = 0;
  const tenant = await prisma.tenant.create({ data: { name: `${label} ${id}`, slug: `${label}-${id}`, status: 'ACTIVE' } });
  const person = async (role: UserRole, name = role as string) => {
    seq += 1;
    const user = await prisma.user.create({ data: { tenantId: tenant.id, name, email: `${role.toLowerCase()}-${id}-${seq}@test.local`, passwordHash: 'x', role } });
    return { user, token: signAccessToken({ userId: user.id, tenantId: tenant.id, unitId: null, role }) };
  };
  return { tenant, person };
}

test('RM Assistente conversation: classified before any query, real data only when asked, permissions and isolation enforced on the server', { skip: !enabled, timeout: 240_000 }, async t => {
  process.env.JWT_SECRET = 'a'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
  process.env.RM_RESTAURANT_URL = 'https://restaurant.example';
  process.env.RM_ADMIN_URL = 'https://admin.example';
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
  };
  const chat = (token: string, message: string, context?: unknown, extra: Record<string, unknown> = {}) => call('POST', '/assistant/chat', token, { message, ...(context ? { context } : {}), ...extra });

  // A: sells (sentinel amounts), has stock and bills. B: another restaurant with its own sale. C: starts from zero.
  const A = await company('assist-a'); const B = await company('assist-b'); const C = await company('assist-c');
  const adminA = await A.person(UserRole.ADMIN, 'Dona Maria Souza');
  const restricted = await Promise.all([UserRole.WAITER, UserRole.CASHIER, UserRole.KITCHEN, UserRole.DELIVERY, UserRole.SUPPORT].map(role => A.person(role)));
  const adminB = await B.person(UserRole.ADMIN, 'Seu João'); const adminC = await C.person(UserRole.ADMIN, 'Ana');
  const finance = await A.person(UserRole.FINANCE);
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    const ids = [A.tenant.id, B.tenant.id, C.tenant.id];
    await prisma.order.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });
  const burger = await prisma.product.create({ data: { tenantId: A.tenant.id, name: 'Hambúrguer', price: 40, cost: 10 } });
  await prisma.ingredient.create({ data: { tenantId: A.tenant.id, name: 'Queijo', unitOfMeasure: 'kg', currentStock: 1, minimumStock: 5 } });
  await prisma.financialEntry.create({ data: { tenantId: A.tenant.id, description: 'Aluguel', type: 'EXPENSE', category: 'Aluguel', amount: 5555.55, dueAt: new Date(Date.now() - 86_400_000) } });
  await prisma.order.create({ data: { tenantId: A.tenant.id, code: `T${suffix()}`, channel: 'POS', status: 'COMPLETED', subtotal: 8888.88, total: 8888.88, createdByUserId: adminA.user.id, items: { create: [{ productId: burger.id, quantity: 1, unitPrice: 8888.88, total: 8888.88 }] } } });
  await prisma.order.create({ data: { tenantId: B.tenant.id, code: `T${suffix()}`, channel: 'POS', status: 'COMPLETED', subtotal: 777.7, total: 777.7 } });

  await t.test('requires a session and validates the message, the page and the size', async () => {
    assert.equal((await call('POST', '/assistant/chat', undefined, { message: 'oi' })).status, 401);
    assert.equal((await chat(adminA.token, '')).status, 400);
    assert.equal((await chat(adminA.token, 'x'.repeat(501))).status, 400);
    assert.equal((await call('POST', '/assistant/chat', adminA.token, { message: 'oi', page: '../etc/passwd' })).status, 400);
    assert.equal((await call('POST', '/assistant/chat', adminA.token, { message: 'oi', topicId: 'x'.repeat(100) })).status, 400);
    assert.equal((await chat(adminA.token, 'oi')).status, 200, 'two-letter messages are accepted');
  });

  await t.test('the required conversation: greeting, well-being, thanks, lessons — coherent and without any sales message', async () => {
    const greeting = await chat(adminC.token, 'Olá!');
    assert.equal(greeting.status, 200); assert.equal(greeting.body.intent, 'SOCIAL'); assert.match(greeting.body.reply, /Olá, Ana!/); assert.doesNotMatch(greeting.body.reply, /vendas/i); assert.equal(greeting.body.usedData, false);
    let context = greeting.body.context;
    const morning = await chat(adminC.token, 'Bom dia, tudo bem?', context); context = morning.body.context;
    assert.match(morning.body.reply, /^Bom dia, Ana!/); assert.match(morning.body.reply, /tudo ótimo por aqui/i);
    const how = await chat(adminC.token, 'Como você está?', context); context = how.body.context;
    assert.equal(how.body.intent, 'SOCIAL'); assert.match(how.body.reply, /E (com )?você/);
    const thanks = await chat(adminC.token, 'Obrigado pela ajuda.', context); context = thanks.body.context;
    assert.equal(thanks.body.topic, 'THANKS');
    const product = await chat(adminC.token, 'Como cadastro um produto?', context); context = product.body.context;
    assert.equal(product.body.intent, 'TRAINING'); assert.match(product.body.reply, /Menu lateral › Gerenciamento de produtos › Produtos/); assert.deepEqual(product.body.links.map((link: { href: string }) => link.href), ['/products']);
    const sale = await chat(adminC.token, 'Como faço uma venda?', context); context = sale.body.context;
    assert.equal(sale.body.intent, 'TRAINING'); assert.match(sale.body.reply, /Gerar venda/);
    for (const reply of [greeting, morning, how, thanks, product, sale]) { assert.doesNotMatch(reply.body.reply, /ainda não há vendas concluídas/i); assert.equal(reply.body.usedData, false); }
  });

  await t.test('real numbers only when the question asks for them, and only from the signed-in restaurant', async () => {
    const mine = await chat(adminA.token, 'Quero saber quanto vendi hoje.');
    assert.equal(mine.body.intent, 'ANALYTICS'); assert.equal(mine.body.usedData, true); assert.match(mine.body.reply, /R\$ 8\.888,88/); assert.doesNotMatch(mine.body.reply, /777/);
    const theirs = await chat(adminB.token, 'Quero saber quanto vendi hoje.');
    assert.match(theirs.body.reply, /R\$ 777,70/); assert.doesNotMatch(theirs.body.reply, /8\.888/);
    const profit = await chat(adminA.token, 'Quanto lucrei neste mês?');
    assert.equal(profit.body.topic, 'PROFIT'); assert.ok(profit.body.notes.some((note: string) => /Faturamento não é lucro/.test(note)));
    const stock = await chat(adminA.token, 'Quais insumos estão acabando?');
    assert.equal(stock.body.intent, 'OPERATIONAL'); assert.match(stock.body.reply, /Queijo \(1 kg, mínimo 5\)/);
    const bills = await chat(finance.token, 'Tenho contas vencendo?');
    assert.match(bills.body.reply, /1 conta a pagar.*R\$ 5\.555,55.*vencida/);
    const specialist = await chat(adminA.token, 'quais clientes estão inativos?');
    assert.equal(specialist.status, 200); assert.equal(specialist.body.usedData, true);
  });

  await t.test('a restaurant with no sales is told so in context, and the conversation continues from the offer', async () => {
    const none = await chat(adminC.token, 'Quanto vendi hoje?');
    assert.match(none.body.reply, /Ainda não há vendas concluídas para calcular o faturamento de hoje/); assert.match(none.body.reply, /Quer ver como fazer uma venda\?/);
    const accepted = await chat(adminC.token, 'sim', none.body.context);
    assert.equal(accepted.body.intent, 'TRAINING'); assert.match(accepted.body.reply, /Gerar venda/);
    const stockless = await chat(adminC.token, 'quais insumos estão acabando?');
    assert.doesNotMatch(stockless.body.reply, /ainda não há vendas/i); assert.match(stockless.body.reply, /Estoque mínimo/);
  });

  await t.test('memory and change of subject through the API: the context travels with the conversation', async () => {
    const today = await chat(adminA.token, 'Quanto vendi hoje?');
    const yesterday = await chat(adminA.token, 'e ontem?', today.body.context);
    assert.equal(yesterday.body.topic, 'SALES_YESTERDAY');
    const lesson = await chat(adminA.token, 'Mudando de assunto, como cadastro um produto?', yesterday.body.context);
    assert.equal(lesson.body.intent, 'TRAINING');
    const step = await chat(adminA.token, 'e o passo 2?', lesson.body.context);
    assert.match(step.body.reply, new RegExp(`^Passo 2 de ${PROCEDURES.find(procedure => procedure.id === 'produto-cadastrar')!.steps.length}:`));
    const forged = await chat(adminA.token, 'oi', { turn: 'x', last: { intent: 'HACK' }, offer: { kind: 'data', ref: '../../x' } });
    assert.equal(forged.status, 200); assert.equal(forged.body.intent, 'SOCIAL');
  });

  await t.test('profiles without financial permission: lessons and chat work, figures are refused, nothing leaks and every refusal is audited without the question', async () => {
    const questions = ['Quanto vendi hoje?', 'Quanto lucrei neste mês?', 'Quais são nossas despesas?', 'Qual funcionário vendeu mais em valor?', 'Quanto devemos aos fornecedores?', 'Como está meu negócio?', 'Resuma a situação financeira da empresa.', 'qual o faturamento do mês passado?', 'tenho contas vencendo?'];
    for (const who of restricted) {
      for (const question of questions) {
        const response = await chat(who.token, question);
        assert.equal(response.status, 200, `${who.user.role}: ${question}`);
        const text = JSON.stringify(response.body);
        for (const sentinel of SENTINELS) assert.equal(text.includes(sentinel), false, `${who.user.role} leaked ${sentinel} on "${question}"`);
        assert.equal(response.body.usedData, false, question);
        if (response.body.intent !== 'UNKNOWN') assert.match(response.body.reply, /Você não possui permissão|não tem permissão/, `${who.user.role}: ${question}`);
      }
      assert.equal((await chat(who.token, 'Olá!')).body.intent, 'SOCIAL'); assert.equal((await chat(who.token, 'Como cadastro um produto?')).body.intent, 'TRAINING');
      assert.ok(await prisma.auditLog.findFirst({ where: { tenantId: A.tenant.id, actorUserId: who.user.id, action: 'INTELLIGENCE_ACCESS_DENIED' } }), `${who.user.role} refusal is audited`);
    }
    const logs = await prisma.auditLog.findMany({ where: { tenantId: A.tenant.id, action: 'INTELLIGENCE_ACCESS_DENIED' }, select: { metadata: true } });
    assert.equal(JSON.stringify(logs).includes('Quanto'), false, 'the question text is never stored');
    // The kitchen may ask the specialists it is allowed to; the customers specialist is not one of them.
    const kitchen = restricted[2];
    assert.equal((await chat(kitchen.token, 'quais clientes estão inativos?')).body.denied, 'ROLE');
    // A demoted user loses the numbers on the very next message (the role is read from the database every time).
    const promoted = await A.person(UserRole.FINANCE);
    assert.equal((await chat(promoted.token, 'Quanto vendi hoje?')).body.usedData, true);
    await prisma.user.update({ where: { id: promoted.user.id }, data: { role: UserRole.WAITER } });
    assert.equal((await chat(promoted.token, 'Quanto vendi hoje?')).body.denied, 'ROLE');
  });

  await t.test('license: lessons and chat stay open, the numbers need the RM Inteligência module', async () => {
    const D = await company('assist-d'); const adminD = await D.person(UserRole.ADMIN, 'Carlos');
    t.after(async () => { await prisma.order.deleteMany({ where: { tenantId: D.tenant.id } }); await prisma.tenant.deleteMany({ where: { id: D.tenant.id } }); });
    await prisma.order.create({ data: { tenantId: D.tenant.id, code: `T${suffix()}`, channel: 'POS', status: 'COMPLETED', subtotal: 50, total: 50 } });
    assert.equal((await chat(adminD.token, 'Quanto vendi hoje?')).body.usedData, true, 'no license row = unrestricted');
    await prisma.tenantLicense.create({ data: { tenantId: D.tenant.id, status: 'ACTIVE' } });
    await prisma.tenantModule.create({ data: { tenantId: D.tenant.id, moduleKey: 'pos' } });
    const closed = await chat(adminD.token, 'Quanto vendi hoje?');
    assert.equal(closed.body.denied, 'LICENSE'); assert.match(closed.body.reply, /RM Inteligência/); assert.doesNotMatch(closed.body.reply, /R\$ 50/);
    assert.equal((await chat(adminD.token, 'Olá!')).body.intent, 'SOCIAL');
    const lesson = await chat(adminD.token, 'como emito uma nota fiscal');
    assert.match(lesson.body.reply, /não está habilitada no plano/);
    await prisma.tenantModule.create({ data: { tenantId: D.tenant.id, moduleKey: 'intelligence' } });
    assert.equal((await chat(adminD.token, 'Quanto vendi hoje?')).body.usedData, true);
  });

  await t.test('the original /intelligence/ask keeps its shape and now understands conversation too', async () => {
    const ask = (question: string, token = adminA.token) => call('POST', '/intelligence/ask', token, { question });
    const sold = await ask('Quanto vendi hoje?'); assert.equal(sold.body.intent, 'SALES_TODAY'); assert.match(sold.body.answer, /R\$ 8\.888,88/); assert.ok(Array.isArray(sold.body.limitations));
    const hello = await ask('Olá!'); assert.equal(hello.body.intent, 'SOCIAL'); assert.doesNotMatch(hello.body.answer, /vendas/i);
    const unknown = await ask('qual a capital da França?'); assert.equal(unknown.body.intent, 'UNKNOWN'); assert.doesNotMatch(unknown.body.answer, /Ainda não há vendas concluídas para analisar/);
    assert.equal((await ask('x')).status, 400);
    assert.equal((await ask('Olá!', restricted[0].token)).status, 403, 'the old endpoint is still reserved to financial profiles');
    // And nothing the conversation did wrote business data.
    assert.equal(await prisma.product.count({ where: { tenantId: C.tenant.id } }), 0); assert.equal(await prisma.order.count({ where: { tenantId: C.tenant.id } }), 0);
  });
});
