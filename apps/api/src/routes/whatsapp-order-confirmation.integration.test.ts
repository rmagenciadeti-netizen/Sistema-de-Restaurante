import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { loadSettings, saveSettingsSection } from '../lib/settings';
import { processInbound, recordOutbound } from '../lib/whatsapp-inbound';
import { setAiProvider } from '../lib/ai-provider';
import { resetBreaker } from '../lib/ai/gateway';
import { loadMemory } from '../lib/whatsapp-agent';
import { canonical, isOrderConfirmation } from '../lib/whatsapp-intents';
import { MEDIA_PLACEHOLDER } from '../lib/whatsapp-message-parser';
import { DbAuthStore } from '../lib/whatsapp-auth-store';

const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');
const confirms = (text: string) => isOrderConfirmation(canonical(text), text);
const WAYS = ['Confirmo.', 'Pode fechar.', 'É isso mesmo.', 'Pode finalizar.', 'Está correto.', 'Pode mandar.', 'Fechado.'];

test('só uma mensagem inteira de confirmação fecha o pedido', () => {
  for (const text of [...WAYS, 'sim', 'pode', 'tá bom', 'Sim, pode confirmar', 'manda ver', 'é isso', 'ok', 'tá certo, pode fechar o pedido por favor']) assert.equal(confirms(text), true, text);
  for (const text of ['pode tirar a cebola', 'ok, mas troca a bebida', 'pode mandar mais uma coca', 'confirmado para sábado?', 'sim, mas sem cebola', 'não', 'pode ser na entrega?', 'certo, quanto tempo demora?', 'meu pagamento foi confirmado ontem', 'quero', 'obrigado', 'não confirmo']) assert.equal(confirms(text), false, text);
});

test('confirmação do cliente cria o pedido oficial uma única vez', { skip: !enabled, timeout: 240_000 }, async t => {
  process.env.MFA_ENCRYPTION_KEY ??= Buffer.alloc(32, 6).toString('base64');
  setAiProvider(undefined); resetBreaker();
  const id = sfx(); let phones = 0;
  const tenant = await prisma.tenant.create({ data: { name: `Loja ${id}`, slug: `conf-${id}`, status: 'ACTIVE' } });
  t.after(async () => { await prisma.order.deleteMany({ where: { tenantId: tenant.id } }); await prisma.tenant.deleteMany({ where: { id: tenant.id } }); await prisma.$disconnect(); });
  await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  await prisma.product.createMany({ data: [{ tenantId: tenant.id, name: 'X-Bacon', price: 25 }, { tenantId: tenant.id, name: 'Coca-Cola Lata', price: 6 }] });
  await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...(await loadSettings(prisma, tenant.id)).whatsapp, botEnabled: true, replyDelaySeconds: 0 });
  const chat = () => {
    const phone = `55669997${String(phones += 1).padStart(5, '0')}`; const jid = `${phone}@s.whatsapp.net`;
    const say = async (text: string, externalId = `m-${sfx()}`) => {
      const out = await processInbound(prisma, { tenantId: tenant.id, jid, phone, name: 'Rita', text, externalId });
      if (out.conversationId) for (const line of out.replies) await recordOutbound(prisma, tenant.id, out.conversationId, line, 'BOT');
      return out.replies.join('\n');
    };
    const row = () => prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid } });
    return {
      say, row, orders: () => prisma.order.findMany({ where: { tenantId: tenant.id, customer: { phone } }, include: { items: true } }),
      items: async () => loadMemory((await row()).agentMemory).order.items.map(item => `${item.quantity}x ${item.name}`),
      upToSummary: async () => { let last = ''; for (const text of ['quero um x-bacon', 'retirada', 'pix', 'pode fechar']) last = await say(text); assert.match(last, /Confirma\?/); },
    };
  };

  await t.test('cada forma de confirmar cria um pedido; repetir devolve o mesmo', async () => {
    for (const text of WAYS) {
      const c = chat(); await c.upToSummary();
      assert.match(await c.say(text), /Pedido \*#\d+\* registrado/, text);
      assert.match(await c.say('confirmo'), /já está registrado/, text); await c.say('sim'); await c.say(text);
      const orders = await c.orders(); assert.equal(orders.length, 1, text);
      assert.equal(await prisma.payment.count({ where: { orderId: orders[0].id } }), 0, 'confirmar o pedido não é receber o pagamento');
    }
  });

  await t.test('queda depois de gravar o pedido e antes de salvar a conversa: confirmar de novo não duplica', async () => {
    const c = chat(); await c.upToSummary(); const before = await c.row();
    await c.say('confirmo');
    await prisma.whatsappConversation.update({ where: { id: before.id }, data: { agentMemory: before.agentMemory as Prisma.InputJsonValue } });
    assert.match(await c.say('confirmo'), /registrado/); assert.equal((await c.orders()).length, 1);
  });

  await t.test('a mesma mensagem entregue várias vezes não duplica', async () => {
    const c = chat(); await c.upToSummary();
    await Promise.allSettled([c.say('sim', `dup-${id}`), c.say('sim', `dup-${id}`)]); await c.say('sim', `dup-${id}`);
    assert.equal((await c.orders()).length, 1);
  });

  await t.test('mudança depois do resumo exige novo resumo; o "sim" de outra pergunta não fecha o pedido', async () => {
    const c = chat(); await c.upToSummary();
    await c.say('pode mandar mais uma coca'); assert.equal((await c.orders()).length, 0); assert.deepEqual(await c.items(), ['1x X-Bacon', '1x Coca-Cola Lata']);
    assert.match(await c.say('pode fechar'), /Coca-Cola Lata[\s\S]*R\$ 31,00[\s\S]*Confirma\?/);
    assert.match(await c.say('sim'), /registrado/); assert.deepEqual((await c.orders()).map(order => [order.items.length, Number(order.total)]), [[2, 31]]);

    const d = chat(); await d.upToSummary();
    assert.match(await d.say('tem coca?'), /Quer que eu adicione/); await d.say('sim');
    assert.equal((await d.orders()).length, 0); assert.deepEqual(await d.items(), ['1x X-Bacon', '1x Coca-Cola Lata']);
  });

  await t.test('preço alterado depois do resumo: mostra o novo valor antes de criar', async () => {
    const c = chat(); await c.upToSummary();
    await prisma.product.updateMany({ where: { tenantId: tenant.id, name: 'X-Bacon' }, data: { price: 27 } });
    assert.match(await c.say('sim'), /R\$ 27,00[\s\S]*Confirma\?/); assert.equal((await c.orders()).length, 0);
    assert.match(await c.say('sim'), /registrado/); assert.equal(Number((await c.orders())[0].total), 27);
  });

  await t.test('mensagem ilegível fica registrada, o cliente é avisado e o conteúdo que chega depois é atendido', async () => {
    const c = chat(); const externalId = `u-${id}`;
    assert.match(await c.say(MEDIA_PLACEHOLDER.unreadable, externalId), /Pode enviar de novo/);
    assert.equal(await c.say(MEDIA_PLACEHOLDER.unreadable, externalId), '');
    assert.match(await c.say('quero um x-bacon', externalId), /Anotei: 1x X-Bacon/);
    assert.equal(await c.say('quero um x-bacon', externalId), ''); assert.deepEqual(await c.items(), ['1x X-Bacon']);
    assert.equal(await prisma.whatsappChatMessage.count({ where: { tenantId: tenant.id, externalId } }), 1);
  });

  await t.test('chaves do WhatsApp: a última gravação vence e o encerramento espera por ela', async () => {
    const baileys = { initAuthCreds: () => ({}), BufferJSON: { replacer: undefined, reviver: undefined }, proto: {} };
    const store = new DbAuthStore(prisma, tenant.id); const { state } = await store.load(baileys);
    for (let n = 1; n <= 20; n += 1) void state.keys.set({ session: { contato: { n } } });
    assert.deepEqual(await state.keys.get('session', ['contato']), { contato: { n: 20 } });
    void state.keys.set({ session: { contato: { n: 21 } } }); await store.flush();
    assert.deepEqual(await (await new DbAuthStore(prisma, tenant.id).load(baileys)).state.keys.get('session', ['contato']), { contato: { n: 21 } });
  });
});
