import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { loadSettings, saveSettingsSection } from '../lib/settings';
import { processInbound, recordOutbound } from '../lib/whatsapp-inbound';
import { setAiProvider, type AiProvider } from '../lib/ai-provider';
import { resetBreaker } from '../lib/ai/gateway';
import type { ChatRequest, ChatResponse } from '../lib/ai/chat';

// Caminho COM IA (modelo roteirizado, todo o resto real): o carrinho, os valores e o pedido saem das mesmas operações do atendente local.
const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');
type Step = (request: ChatRequest) => ChatResponse;
const reply = (over: Partial<ChatResponse>): ChatResponse => ({ text: null, toolCalls: [], finish: 'stop', model: 'scripted', inputTokens: 1, outputTokens: 1, ...over });
let sequence = 0;
const call = (name: string, args: (request: ChatRequest) => Record<string, unknown>): Step => request => reply({ toolCalls: [{ id: `c${++sequence}`, name, arguments: args(request) }], finish: 'tool_calls' });
const lastData = (request: ChatRequest): any => { const message = [...request.messages].reverse().find(item => item.role === 'tool'); return message && message.role === 'tool' ? JSON.parse(message.content).data : null; };

test('IA: vários produtos, troca no carrinho, consulta e pedido com os mesmos valores', { skip: !enabled, timeout: 240_000 }, async t => {
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 4).toString('base64');
  process.env.JWT_SECRET ??= 'z'.repeat(32);
  const id = sfx();
  const tenant = await prisma.tenant.create({ data: { name: `IA Carrinho ${id}`, slug: `ia-carrinho-${id}`, status: 'ACTIVE' } });
  await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  t.after(async () => {
    setAiProvider(undefined); resetBreaker();
    await prisma.order.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });
  const carne = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pastel de Carne', price: 15 } });
  const queijo = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pastel de Queijo', price: 15 } });
  const coca = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Coca cola 310ml', price: 5 } });
  await prisma.paymentMethodConfig.create({ data: { tenantId: tenant.id, name: 'PIX', equivalent: 'PIX', sortOrder: 1 } });
  await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...(await loadSettings(prisma, tenant.id)).whatsapp, botEnabled: true, replyDelaySeconds: 0 });
  await saveSettingsSection(prisma, tenant.id, 'ai', { ...(await loadSettings(prisma, tenant.id)).ai, externalConsent: true, externalEnabled: true });

  let queue: Step[] = [];
  const provider: AiProvider = { name: 'scripted', async answer() { return null; }, async chat(request: ChatRequest) { const step = queue.shift(); if (!step) throw new Error('sem passos'); return step(request); } };
  setAiProvider(provider); resetBreaker();
  const phone = '5566999600001';
  const say = async (text: string, steps: Step[]) => {
    queue = steps;
    const out = await processInbound(prisma, { tenantId: tenant.id, jid: `${phone}@s.whatsapp.net`, phone, name: 'Cliente Teste', text, externalId: `i-${sfx()}` });
    assert.equal(queue.length, 0, `passos não usados: ${out.replies.join(' | ')}`);
    if (out.conversationId) for (const line of out.replies) await recordOutbound(prisma, tenant.id, out.conversationId, line, 'BOT');
    return out.replies.join('\n');
  };
  const showCart: Step = request => reply({ text: `Seu pedido:\n${lastData(request).cartText}` });

  let text = await say('Quero um pastel de carne e um de queijo', [call('update_order_draft', () => ({ addItems: [{ productId: carne.id, quantity: 1 }, { productId: queijo.id, quantity: 1 }] })), showCart]);
  assert.match(text, /1x Pastel de Carne — R\$ 15,00\n1x Pastel de Queijo — R\$ 15,00/);
  text = await say('Tira o de queijo e acrescenta 2 cocas e mais um de carne', [
    call('update_order_draft', () => ({})),
    call('update_order_draft', request => ({ removeItems: [{ lineId: lastData(request).lines.find((line: { name: string }) => line.name === 'Pastel de Queijo').lineId }], addItems: [{ productId: coca.id, quantity: 2 }, { productId: carne.id, quantity: 1 }] })),
    showCart,
  ]);
  assert.match(text, /2x Pastel de Carne — R\$ 30,00\n2x Coca cola 310ml — R\$ 10,00/);
  assert.doesNotMatch(text, /Queijo/);
  await say('Vou retirar e pagar no pix, pode fechar', [call('update_order_draft', () => ({ fulfillment: 'TAKEAWAY', paymentMethod: 'PIX' })), call('place_order', () => ({})), request => reply({ text: `${request.messages.length ? 'Confirma o pedido?' : ''}` })]);
  await say('sim, confirmo', [call('place_order', () => ({ confirmation: 'sim, confirmo' })), () => reply({ text: 'Pedido registrado!' })]);
  const orders = await prisma.order.findMany({ where: { tenantId: tenant.id }, include: { items: true } });
  assert.deepEqual(orders.map(order => [Number(order.total), order.items.reduce((sum, item) => sum + Number(item.quantity), 0)]), [[40, 4]]);
});
