import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { loadSettings, saveSettingsSection } from '../lib/settings';
import { processInbound, recordOutbound } from '../lib/whatsapp-inbound';
import { setAiProvider } from '../lib/ai-provider';
import { resetBreaker } from '../lib/ai/gateway';
import { loadMemory } from '../lib/whatsapp-agent';
import { signAccessToken } from '../middleware/auth';

// Regressão da conversa real de 30/12/2026, no atendente local (sem IA). Precisa de PostgreSQL (RUN_DB_TESTS=1).
const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');

test('conversa real: sabores, edição do carrinho, consulta, etapas, mínimo, atendente e cancelamento', { skip: !enabled, timeout: 240_000 }, async t => {
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 6).toString('base64');
  process.env.JWT_SECRET ??= 'z'.repeat(32);
  setAiProvider(undefined); resetBreaker();
  const id = sfx();
  const tenant = await prisma.tenant.create({ data: { name: `Sabor ${id}`, slug: `sabor-${id}`, status: 'ACTIVE' } });
  await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Admin', email: `adm-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.order.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });
  const pasteis = await prisma.productCategory.create({ data: { tenantId: tenant.id, name: 'Pastéis' } });
  const bebidas = await prisma.productCategory.create({ data: { tenantId: tenant.id, name: 'Bebidas' } });
  const pastel = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pastel', price: 10, categoryId: pasteis.id } });
  const flavor = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name: 'Sabor', minSelect: 1, maxSelect: 1, options: { create: [{ name: 'Carne' }, { name: 'Queijo' }] } } });
  const size = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name: 'Tamanho', minSelect: 1, maxSelect: 1, options: { create: [{ name: 'Médio', price: 5 }, { name: 'Pequeno' }] } } });
  await prisma.productModifierGroup.createMany({ data: [{ productId: pastel.id, groupId: flavor.id }, { productId: pastel.id, groupId: size.id }] });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Coca-Cola 310ml', price: 5, categoryId: bebidas.id } });
  await prisma.deliveryZone.create({ data: { tenantId: tenant.id, name: 'Centro', fee: 7, minOrder: 20, neighborhoods: ['Centro'] } });
  await prisma.paymentMethodConfig.create({ data: { tenantId: tenant.id, name: 'PIX', equivalent: 'PIX', sortOrder: 1 } });
  await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...(await loadSettings(prisma, tenant.id)).whatsapp, botEnabled: true, replyDelaySeconds: 0, orderAlertPhone: '66999990000' });

  let sequence = 0;
  const customer = () => {
    const phone = `55669997${String(++sequence).padStart(5, '0')}`;
    const jid = `${phone}@s.whatsapp.net`;
    const transcript: string[] = [];
    return {
      phone, transcript,
      async say(text: string) {
        const out = await processInbound(prisma, { tenantId: tenant.id, jid, phone, name: 'Cliente Teste', text, externalId: `r-${sfx()}` });
        if (out.conversationId) for (const line of out.replies) await recordOutbound(prisma, tenant.id, out.conversationId, line, 'BOT');
        transcript.push(`> ${text}`, ...out.replies);
        return out.replies.join('\n');
      },
      // Quantidade, produto e opções, somando linhas iguais.
      async cart() {
        const row = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid } });
        const totals = new Map<string, number>();
        for (const item of loadMemory(row.agentMemory).order.items) { const key = `${item.name}${item.optionNames.length ? ` ${[...item.optionNames].sort().join('+')}` : ''}`; totals.set(key, (totals.get(key) ?? 0) + item.quantity); }
        return [...totals].map(([key, quantity]) => `${quantity}x ${key}`).sort();
      },
    };
  };
  const scenario = async (name: string, messages: string[], expected: string[]) => {
    await t.test(name, async () => {
      const who = customer();
      for (const message of messages) await who.say(message);
      assert.deepEqual(await who.cart(), expected.slice().sort(), `\n${who.transcript.join('\n')}`);
    });
  };
  const two = ['Quero um pastel de carne médio e um de queijo médio'];
  const both = ['1x Pastel Carne+Médio', '1x Pastel Médio+Queijo'];
  await scenario('dois sabores na mesma frase', ['Quero um pastel de carne e de queijo', 'médio', 'médio'], both);
  await scenario('dois sabores com tamanho', two, both);
  await scenario('tira um e acrescenta outro na mesma mensagem', [...two, 'Tira o pastel de queijo e acrescenta 2 Coca-Cola 310ml'], ['1x Pastel Carne+Médio', '2x Coca-Cola 310ml']);
  await scenario('remove o sabor certo', [...two, 'Tira o pastel de carne'], ['1x Pastel Médio+Queijo']);
  await scenario('acrescenta no sabor certo', [...two, 'Acrescenta mais um pastel de carne médio'], ['2x Pastel Carne+Médio', '1x Pastel Médio+Queijo']);
  await scenario('muda o tamanho', ['Quero um pastel de carne médio', 'Muda para pequeno'], ['1x Pastel Carne+Pequeno']);

  await t.test('consultar o carrinho por linguagem natural não altera nada', async () => {
    const who = customer();
    await who.say(two[0]);
    const before = await who.cart();
    for (const question of ['Liste o que eu pedi', 'O que tem no meu pedido?', 'Mostra meu carrinho', 'Qual o valor total?', 'Quero conferir antes de confirmar']) {
      const reply = await who.say(question);
      assert.ok(/Carne/.test(reply) && /Queijo/.test(reply) && /30,00/.test(reply), `${question}\n${reply}`);
    }
    assert.deepEqual(await who.cart(), before);
  });

  await t.test('resposta ambígua sobre entrega é esclarecida', async () => {
    const who = customer();
    await who.say(two[0]);
    const reply = await who.say('Sim');
    assert.match(reply, /entrega.*retirar/i, reply); assert.doesNotMatch(reply, /Não entendi/);
    assert.match(await who.say('Entrega'), /endereço|bairro/i);
  });

  await t.test('pedido de ajuda chama uma pessoa e mantém o carrinho', async () => {
    for (const text of ['Quero ajuda', 'Não resolveu meu problema', 'Quero falar com uma pessoa']) {
      const who = customer();
      await who.say('Quero um pastel de carne médio');
      await who.say(text);
      const conversation = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, phone: who.phone } });
      assert.equal(conversation.handoff, true, `${text}\n${who.transcript.join('\n')}`);
      assert.deepEqual(await who.cart(), ['1x Pastel Carne+Médio']);
    }
  });

  await t.test('pedido é criado uma vez com os valores do resumo e não é cancelado depois de sair para entrega', async () => {
    const who = customer();
    for (const message of ['Quero um pastel de carne médio e um de queijo pequeno', 'Entrega', 'Rua das Flores, 10, Centro', 'PIX', 'pode fechar', 'sim', 'sim']) await who.say(message);
    const orders = await prisma.order.findMany({ where: { tenantId: tenant.id }, include: { items: true, deliveryJob: true } });
    assert.equal(orders.length, 1, who.transcript.join('\n'));
    const order = orders[0];
    assert.deepEqual([Number(order.subtotal), Number(order.deliveryFee), Number(order.total), order.items.length], [25, 7, 32, 2]);

    const token = signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN });
    const call = async (path: string, status: string) => (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1${path}`, { method: 'PATCH', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ status }) })).status;
    assert.equal(await call(`/orders/${order.id}/status`, 'PREPARING'), 200);
    assert.equal(await call(`/orders/${order.id}/status`, 'READY'), 200);
    const job = order.deliveryJob ?? await prisma.deliveryJob.create({ data: { tenantId: tenant.id, unitId: order.unitId, orderId: order.id } });
    assert.equal(await call(`/delivery/${job.id}/status`, 'PICKED_UP'), 200);
    assert.equal(await call(`/orders/${order.id}/status`, 'CANCELLED'), 409, 'saiu para entrega: não cancela');
    assert.equal(await call(`/delivery/${job.id}/status`, 'ASSIGNED'), 200);
    assert.equal(await call(`/orders/${order.id}/status`, 'CANCELLED'), 409, 'voltar a situação da entrega não libera o cancelamento');
    assert.equal(await call(`/delivery/${job.id}/status`, 'PICKED_UP'), 200);
    assert.equal(await call(`/delivery/${job.id}/status`, 'DELIVERED'), 200);
    assert.equal(await call(`/orders/${order.id}/status`, 'CANCELLED'), 409, 'entregue: não cancela');
    assert.equal(await call(`/orders/${order.id}/status`, 'COMPLETED'), 200);
    const notices = await prisma.whatsappMessage.findMany({ where: { tenantId: tenant.id, orderId: order.id }, orderBy: { createdAt: 'asc' } });
    // O cliente é confirmado na própria conversa; o estabelecimento recebe o aviso de novo pedido.
    assert.equal(notices.filter(notice => notice.dedupKey === `order:${order.id}:alert`).length, 1);
    assert.deepEqual(notices.filter(notice => notice.toPhone !== '66999990000').map(notice => notice.template), ['order_preparing', 'order_ready', 'order_out_for_delivery', 'order_delivered', 'order_completed']);
  });
});
