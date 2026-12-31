import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { loadSettings, saveSettingsSection } from '../lib/settings';
import { processInbound, recordOutbound } from '../lib/whatsapp-inbound';
import { setAiProvider } from '../lib/ai-provider';
import { resetBreaker } from '../lib/ai/gateway';
import { loadMemory } from '../lib/whatsapp-agent';

// A conversa de 30/12/2026 com o cardápio como está cadastrado no restaurante: um produto por sabor, cada um com grupo de tamanho e de sabores.
const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');

test('conversa real com o cadastro real do cardápio', { skip: !enabled, timeout: 240_000 }, async t => {
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 6).toString('base64');
  process.env.JWT_SECRET ??= 'z'.repeat(32);
  setAiProvider(undefined); resetBreaker();
  const id = sfx();
  const tenant = await prisma.tenant.create({ data: { name: `Nosso Sabor ${id}`, slug: `nosso-sabor-${id}`, status: 'ACTIVE' } });
  await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  t.after(async () => {
    await prisma.order.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });
  const product = (name: string, price: number) => prisma.product.create({ data: { tenantId: tenant.id, name, price } });
  const group = async (productId: string, name: string, options: [string, number][]) => {
    const created = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name, minSelect: 1, maxSelect: 1, options: { create: options.map(([option, price]) => ({ name: option, price })) } } });
    await prisma.productModifierGroup.create({ data: { productId, groupId: created.id } });
  };
  const carne = await product('Pastel de Carne', 10);
  await group(carne.id, 'Tamanho — Pastel de Carne', [['Pequeno', 10], ['Médio', 5], ['Grande', 0]]);
  await group(carne.id, 'Sabores — Pastel de Carne', [['Carne', 0], ['Queijo', 0], ['Frango', 0], ['Calabresa', 0], ['Carne com queijo', 0]]);
  const queijo = await product('Pastel de Queijo', 10);
  await group(queijo.id, 'Tamanho — Pastel de Queijo', [['Pequeno', 0], ['Médio', 5], ['Grande', 10]]);
  await group(queijo.id, 'Sabores — Pastel de Queijo', [['Queijo', 0]]);
  await product('Coca cola 310ml', 5);
  await product('Pastel de carne', 20);
  await product('teste 1', 15);
  await prisma.deliveryZone.create({ data: { tenantId: tenant.id, name: 'Gnoato', fee: 10, minOrder: 20, neighborhoods: ['Gnoato'] } });
  await prisma.paymentMethodConfig.create({ data: { tenantId: tenant.id, name: 'Dinheiro', equivalent: 'CASH', allowChange: true, sortOrder: 1 } });
  await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...(await loadSettings(prisma, tenant.id)).whatsapp, botEnabled: true, replyDelaySeconds: 0 });

  const phone = '5566999700001'; const jid = `${phone}@s.whatsapp.net`;
  const transcript: string[] = [];
  const say = async (text: string) => {
    const out = await processInbound(prisma, { tenantId: tenant.id, jid, phone, name: 'Cliente Teste', text, externalId: `c-${sfx()}` });
    if (out.conversationId) for (const line of out.replies) await recordOutbound(prisma, tenant.id, out.conversationId, line, 'BOT');
    transcript.push(`> ${text}`, ...out.replies);
    return out.replies.join('\n');
  };
  const cart = async () => {
    const row = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid } });
    return loadMemory(row.agentMemory).order.items.map(item => `${item.quantity}x ${item.name} ${[...item.optionNames].sort().join('+')}`.trim()).sort();
  };
  const check = async (expected: string[]) => assert.deepEqual(await cart(), expected, `\n${transcript.join('\n')}`);

  await say('Ola');
  assert.doesNotMatch(await say('Sim'), /não entendi/i, transcript.join('\n'));
  await say('Quero um pastel');
  await say('Pastel de carne e de queijo');
  await say('Medio');
  if ((await cart()).length < 2) await say('Medio');
  await check(['1x Pastel de Carne Carne+Médio', '1x Pastel de Queijo Médio+Queijo']);
  assert.doesNotMatch(await say('Sim\nEntrega'), /não entendi/i, transcript.join('\n'));
  assert.doesNotMatch(transcript.join('\n'), /Qual [^?]*—/);
  await say('Rua Teste, 16, bairro gnoato');
  await say('Dinheiro');
  await say('Sim pra 200');
  await say('Sim');
  await say('Tira o pastel de queijo, e acrescente 2 coca cola 310ml');
  await check(['1x Pastel de Carne Carne+Médio', '2x Coca cola 310ml']);
  for (const question of ['Liste o que eu pedi', 'Quero saber o que tem no meu pedido']) {
    const reply = await say(question);
    assert.ok(/Pastel de Carne/.test(reply) && /Coca/.test(reply) && !/Cardápio/.test(reply), `${question}\n${reply}`);
  }
  await say('Tira as coca cola');
  await check(['1x Pastel de Carne Carne+Médio']);
  const blocked = await say('Confirma meu pedido') + await say('Sim');
  assert.match(blocked, /20,00 em produtos \(sem a taxa de entrega\)/, transcript.join('\n'));
  assert.match(blocked, /Faltam R\$ 5,00/, transcript.join('\n'));
  await say('Acrescenta mais um pastel de carne medio');
  await check(['2x Pastel de Carne Carne+Médio']);
  await say('pode fechar');
  await say('sim');
  const orders = await prisma.order.findMany({ where: { tenantId: tenant.id } });
  assert.deepEqual(orders.map(order => [Number(order.subtotal), Number(order.deliveryFee), Number(order.total)]), [[30, 10, 40]], transcript.join('\n'));
});
