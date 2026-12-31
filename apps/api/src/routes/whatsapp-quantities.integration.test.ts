import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { loadSettings, saveSettingsSection } from '../lib/settings';
import { processInbound, recordOutbound } from '../lib/whatsapp-inbound';
import { setAiProvider } from '../lib/ai-provider';
import { resetBreaker } from '../lib/ai/gateway';
import { loadMemory } from '../lib/whatsapp-agent';

// Frases de quantidade, plural, correção e troca pedidas pelo restaurante, no atendente local (sem IA). Precisa de PostgreSQL (RUN_DB_TESTS=1).
const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');

test('quantidades, plural, correção e troca no carrinho', { skip: !enabled, timeout: 240_000 }, async t => {
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 6).toString('base64');
  process.env.JWT_SECRET = 'z'.repeat(32);
  setAiProvider(undefined); resetBreaker();
  const id = sfx();
  const tenant = await prisma.tenant.create({ data: { name: `Quantidades ${id}`, slug: `quantidades-${id}`, status: 'ACTIVE' } });
  await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  t.after(async () => {
    await prisma.order.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });
  const pasteis = await prisma.productCategory.create({ data: { tenantId: tenant.id, name: 'Pastéis' } });
  const bebidas = await prisma.productCategory.create({ data: { tenantId: tenant.id, name: 'Bebidas' } });
  const porcoes = await prisma.productCategory.create({ data: { tenantId: tenant.id, name: 'Porções' } });
  const pastel = await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pastel', price: 10, categoryId: pasteis.id } });
  const flavor = await prisma.modifierGroup.create({ data: { tenantId: tenant.id, name: 'Sabor', minSelect: 1, maxSelect: 1, options: { create: [{ name: 'Carne' }, { name: 'Queijo' }, { name: 'Frango' }] } } });
  await prisma.productModifierGroup.create({ data: { productId: pastel.id, groupId: flavor.id } });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Refrigerante', price: 6, categoryId: bebidas.id } });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Porção de batata', price: 20, categoryId: porcoes.id } });
  await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...(await loadSettings(prisma, tenant.id)).whatsapp, botEnabled: true, replyDelaySeconds: 0 });

  let sequence = 0;
  const customer = () => {
    const phone = `55669998${String(++sequence).padStart(5, '0')}`;
    const jid = `${phone}@s.whatsapp.net`;
    const transcript: string[] = [];
    return {
      transcript,
      async say(text: string) {
        const out = await processInbound(prisma, { tenantId: tenant.id, jid, phone, name: 'Cliente Teste', text, externalId: `q-${sfx()}` });
        if (out.conversationId) for (const line of out.replies) await recordOutbound(prisma, tenant.id, out.conversationId, line, 'BOT');
        transcript.push(`> ${text}`, ...out.replies);
        return out.replies.join('\n');
      },
      async cart() {
        const row = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid } });
        return loadMemory(row.agentMemory).order.items.map(item => `${item.quantity}x ${item.name}${item.optionNames.length ? ` ${item.optionNames.join('+')}` : ''}`).sort();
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

  await scenario('três pastéis de carne', ['Quero três pastéis de carne', 'não'], ['3x Pastel Carne']);
  await scenario('sabor pedido depois da pergunta', ['Quero pastel', 'Quero três pastéis de carne', 'não'], ['3x Pastel Carne']);
  await scenario('dois de queijo e três de carne', ['Quero dois pastéis de queijo e três de carne', 'não', 'não'], ['2x Pastel Queijo', '3x Pastel Carne']);
  await scenario('dois de queijo e três de carne depois da pergunta', ['Quero pastel', 'Quero dois de queijo e três de carne'], ['2x Pastel Queijo', '3x Pastel Carne']);
  await scenario('um de cada', ['Quero pastel', 'um de cada'], ['1x Pastel Carne', '1x Pastel Frango', '1x Pastel Queijo']);
  await scenario('coloca mais dois', ['Quero três pastéis de carne', 'não', 'Coloca mais dois'], ['5x Pastel Carne']);
  await scenario('na verdade quero quatro', ['Quero três pastéis de carne', 'não', 'Na verdade, quero quatro'], ['4x Pastel Carne']);
  await scenario('troca o sabor mantendo a quantidade', ['Quero três pastéis de carne', 'não', 'Troca o de carne por frango, mas mantém três'], ['3x Pastel Frango']);
  await scenario('tira um', ['Quero três pastéis de carne', 'não', 'Tira um'], ['2x Pastel Carne']);
  await scenario('vários produtos', ['Quero três pastéis de carne, dois refrigerantes e uma porção de batata', 'não', 'não'], ['3x Pastel Carne', '2x Refrigerante', '1x Porção de batata']);
});
