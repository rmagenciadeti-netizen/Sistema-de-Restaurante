import test from 'node:test';
import assert from 'node:assert/strict';
import { OrderChannel, Prisma } from '@prisma/client';
import { parseSettings } from './settings';
import { autoMessageDef, renderTemplate } from './whatsapp-messages';
import { itemsText, orderNoticeVars, type NoticeItem, type NoticeOrder } from './whatsapp-order-notice';

const item = (name: string, quantity: number, extra: Partial<NoticeItem> = {}): NoticeItem => ({ quantity, product: { name }, ...extra });
const settings = (fulfillment: object = {}) => parseSettings({ fulfillment: { estimatedTime: true, deliveryMinutes: 50, pickupMinutes: 30, ...fulfillment } });
const order = (extra: Partial<NoticeOrder> = {}): NoticeOrder => ({
  code: 'P-1', number: 42, channel: OrderChannel.DELIVERY, total: new Prisma.Decimal('89.90'), deliveryFee: new Prisma.Decimal('10'), scheduledFor: null,
  customer: { name: 'Maria Silva', phone: '66999123456' },
  deliveryJob: { address: 'Rua das Flores, 123 - Centro', courierName: 'João' },
  items: [item('Pizza Calabresa', 2), item('Coca-Cola 2L', 1, { notes: 'gelada' })],
  ...extra,
});
// What the customer reads: the editable text of a step with the variables of the order filled in.
const message = (key: string, data: NoticeOrder, config = settings()) => renderTemplate(autoMessageDef(key)!.defaultBody, { restaurante: 'Cantina do Zé', ...orderNoticeVars(data, config) });

test('items are listed the way a customer would check them: quantity, extras, remarks, weight, and never more than a screenful', () => {
  assert.equal(itemsText([item('Pizza', 2), item('Queijo', 1, { weightKg: 0.35 }), item('Suco', 0.5), item('Hambúrguer', 1, { notes: ' sem cebola ', modifiers: [{ name: 'Bacon', quantity: 2 }, { name: 'Cheddar', quantity: 1 }] })]),
    '• 2x Pizza\n• 0,350 kg Queijo\n• 0,5x Suco\n• 1x Hambúrguer (+ 2x Bacon, + Cheddar) — sem cebola');
  const many = itemsText(Array.from({ length: 18 }, (_, index) => item(`Item ${index + 1}`, 1)));
  assert.equal(many.split('\n').length, 16);
  assert.ok(many.endsWith('… e mais 3 item(ns)'));
});

test('a delivery order tells every step with the details the customer cares about', () => {
  assert.equal(message('order_received', order()), [
    'Olá, Maria! Recebemos seu pedido *#42* no Cantina do Zé. 🍽️', '',
    '*Entrega* — Rua das Flores, 123 - Centro', '⏱️ Previsão: cerca de 50 min', '',
    '*Itens*', '• 2x Pizza Calabresa', '• 1x Coca-Cola 2L — gelada', '',
    'Taxa de entrega: R$ 10,00', '*Total:* R$ 89,90', '',
    'Vamos manter você informado por aqui a cada etapa.',
  ].join('\n'));
  assert.equal(message('order_preparing', order()), 'Maria, seu pedido *#42* já está em preparo! 👨‍🍳\n⏱️ Previsão: cerca de 50 min');
  assert.equal(message('order_ready', order()), 'Maria, seu pedido *#42* está pronto! ✅ Assim que o entregador sair, avisamos você por aqui.');
  assert.equal(message('order_out_for_delivery', order()), 'Maria, seu pedido *#42* saiu para entrega com João. 🛵\n📍 Rua das Flores, 123 - Centro');
  assert.equal(message('order_completed', order()), 'Pedido *#42* finalizado. Obrigado, Maria! 💛\n\n*Itens*\n• 2x Pizza Calabresa\n• 1x Coca-Cola 2L — gelada\n\n*Total:* R$ 89,90\n\nVolte sempre ao Cantina do Zé.');
  assert.equal(message('order_cancelled', order()), 'Maria, seu pedido *#42* (R$ 89,90) foi cancelado. Se precisar de ajuda, responda esta mensagem.');
});

test('a pickup order says it is for pickup, with its own estimate and no delivery fee or courier', () => {
  const pickup = order({ channel: OrderChannel.TAKEAWAY, deliveryFee: new Prisma.Decimal(0), deliveryJob: null, total: new Prisma.Decimal('80') });
  assert.equal(message('order_received', pickup), 'Olá, Maria! Recebemos seu pedido *#42* no Cantina do Zé. 🍽️\n\n*Retirada no local*\n⏱️ Previsão: cerca de 30 min\n\n*Itens*\n• 2x Pizza Calabresa\n• 1x Coca-Cola 2L — gelada\n\n*Total:* R$ 80,00\n\nVamos manter você informado por aqui a cada etapa.');
  assert.equal(message('order_ready', pickup), 'Maria, seu pedido *#42* está pronto! ✅ Já pode retirar o seu pedido.');
  assert.equal(message('order_preparing', pickup), 'Maria, seu pedido *#42* já está em preparo! 👨‍🍳\n⏱️ Previsão: cerca de 30 min');
});

test('nothing is invented: no estimate unless the restaurant uses one, none for a scheduled order, no address before there is one, no code-like holes', () => {
  assert.equal(message('order_preparing', order(), settings({ estimatedTime: false })), 'Maria, seu pedido *#42* já está em preparo! 👨‍🍳');
  const scheduled = message('order_received', order({ scheduledFor: new Date('2026-12-05T22:00:00Z') }));
  assert.match(scheduled, /🍽️ Agendado para .+\.\n\n\*Entrega\*/); assert.ok(!scheduled.includes('Previsão'));
  assert.equal(message('order_out_for_delivery', order({ deliveryJob: null })), 'Maria, seu pedido *#42* saiu para entrega. 🛵');
  const counter = order({ channel: OrderChannel.POS, deliveryFee: new Prisma.Decimal(0), deliveryJob: null });
  assert.equal(message('order_ready', counter), 'Maria, seu pedido *#42* está pronto! ✅');
  assert.ok(!message('order_received', counter).includes('Entrega') && !message('order_received', counter).includes('Retirada'));
  for (const key of ['order_received', 'order_preparing', 'order_ready', 'order_out_for_delivery', 'order_completed', 'order_cancelled']) assert.ok(!/\{\{|undefined|null/.test(message(key, counter)), key);
});

test('every order message is on by default and each variable it uses can be used in the restaurant\'s own text', () => {
  for (const key of ['order_received', 'order_preparing', 'order_ready', 'order_out_for_delivery', 'order_completed', 'order_cancelled']) {
    const def = autoMessageDef(key)!;
    assert.equal(def.defaultEnabled, true, key);
    const used = [...def.defaultBody.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)].map(found => found[1]);
    assert.deepEqual(used.filter(name => !def.variables.includes(name)), [], `${key} uses a variable it does not declare`);
    assert.ok(def.defaultBody.length <= 1000, 'fits the editor limit');
  }
});
