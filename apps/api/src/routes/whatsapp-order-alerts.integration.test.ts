import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { loadSettings, saveSettingsSection } from '../lib/settings';
import { processInbound, recordOutbound } from '../lib/whatsapp-inbound';
import { setAiProvider } from '../lib/ai-provider';
import { resetBreaker } from '../lib/ai/gateway';
import { enqueueOrderNotice } from '../lib/whatsapp-order-notice';
import { notifyCourierDispatch, runBirthdaySends } from '../lib/wa-comunicacao';
import { whatsappMonitor } from '../lib/whatsapp-monitor';

// Pedido fechado pela conversa: quantidades no pedido real, aviso ao estabelecimento, aviso único ao cliente e avisos ao entregador.
const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');

test('pedido pelo WhatsApp avisa estabelecimento, cliente e entregador sem repetir', { skip: !enabled, timeout: 240_000 }, async t => {
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 6).toString('base64');
  process.env.JWT_SECRET = 'z'.repeat(32);
  setAiProvider(undefined); resetBreaker();
  const id = sfx();
  const tenant = await prisma.tenant.create({ data: { name: `Avisos ${id}`, slug: `avisos-${id}`, status: 'ACTIVE' } });
  await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  t.after(async () => {
    await prisma.order.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });
  const category = await prisma.productCategory.create({ data: { tenantId: tenant.id, name: 'Pastéis' } });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pastel de carne', price: 10, categoryId: category.id } });
  await prisma.product.create({ data: { tenantId: tenant.id, name: 'Refrigerante', price: 6, categoryId: category.id } });
  await prisma.paymentMethodConfig.create({ data: { tenantId: tenant.id, name: 'PIX', equivalent: 'PIX', sortOrder: 1 } });
  await saveSettingsSection(prisma, tenant.id, 'whatsapp', { ...(await loadSettings(prisma, tenant.id)).whatsapp, botEnabled: true, autoMessagesEnabled: true, replyDelaySeconds: 0, orderAlertPhone: '66999990000' });

  const phone = '5566999800001';
  const jid = `${phone}@s.whatsapp.net`;
  const transcript: string[] = [];
  for (const text of ['Quero três pastéis de carne e dois refrigerantes', 'Quero retirada', 'Quero pagar no Pix', 'pode fechar', 'sim']) {
    const out = await processInbound(prisma, { tenantId: tenant.id, jid, phone, name: 'Cliente Teste', text, externalId: `a-${sfx()}` });
    if (out.conversationId) for (const line of out.replies) await recordOutbound(prisma, tenant.id, out.conversationId, line, 'BOT');
    transcript.push(`> ${text}`, ...out.replies);
  }

  const order = await prisma.order.findFirstOrThrow({ where: { tenantId: tenant.id }, include: { items: { include: { product: true } }, customer: true } }).catch(() => assert.fail(transcript.join('\n')));
  assert.deepEqual(order.items.map(item => `${Number(item.quantity)}x ${item.product.name}`).sort(), ['2x Refrigerante', '3x Pastel de carne']);
  const rows = () => prisma.whatsappMessage.findMany({ where: { tenantId: tenant.id, orderId: order.id }, orderBy: { createdAt: 'asc' } });

  await enqueueOrderNotice(prisma, 'order_received', order);
  let messages = await rows();
  assert.equal(messages.filter(message => message.dedupKey === `order:${order.id}:order_received`).length, 1);
  const alert = messages.filter(message => message.dedupKey === `order:${order.id}:alert`);
  assert.equal(alert.length, 1);
  assert.match(String((alert[0].payload as { text: string }).text), /3x Pastel de carne[\s\S]*Total/);

  await notifyCourierDispatch(order, '66988887777', 'Rua A, 1');
  await notifyCourierDispatch(order, '66988887777', 'Rua A, 1');
  await notifyCourierDispatch(order, '66988887777', 'Rua A, 1', 'REMOVED');
  await notifyCourierDispatch(order, '66977776666', 'Rua A, 1');
  await notifyCourierDispatch(order, '66977776666', 'Rua A, 1', 'CANCELLED');
  await notifyCourierDispatch(order, '66966665555', 'Rua A, 1', 'CANCELLED');
  messages = await rows();
  const to = (number: string) => messages.filter(message => message.toPhone === number).length;
  assert.deepEqual([to('66988887777'), to('66977776666'), to('66966665555')], [2, 2, 0]);

  // Aniversário e campanha: os dados comerciais são da empresa, nunca do cliente; o que falta não é inventado.
  await saveSettingsSection(prisma, tenant.id, 'company', { tradeName: 'Pastelaria Teste', phone: '6635310000', city: 'Sorriso', state: 'MT', address: 'Rua das Flores', number: '10' });
  await prisma.customer.create({ data: { tenantId: tenant.id, name: 'Ana Souza', phone: '66988880001', city: 'Cuiabá', birthDate: new Date('1990-05-20T12:00:00Z'), marketingConsent: true } });
  const message = '{{nome}} | {{estabelecimento}} | {{telefone}} | {{cidade}} | {{endereco}} | {{cupom}}';
  assert.equal(await runBirthdaySends(prisma, tenant.id, 'America/Cuiaba', new Date(), '2026-05-20', { enabled: true, timeOfDay: '00:00', message, couponCode: '' }), 1);
  const birthday = await prisma.whatsappMessage.findFirstOrThrow({ where: { tenantId: tenant.id, dedupKey: { startsWith: 'birthday:' } } });
  assert.equal((birthday.payload as { text: string }).text, 'Ana | Pastelaria Teste | 6635310000 | Sorriso | Rua das Flores, 10 - Sorriso/MT |');

  // Painel: números reais do banco; sem serviço ativo, o alerta aparece.
  const monitor = await whatsappMonitor(prisma, tenant.id);
  assert.equal(monitor.workerOnline, false);
  assert.ok(monitor.last24h.pending > 0 && monitor.averageResponseMs !== null && monitor.alerts.length > 0);
});
