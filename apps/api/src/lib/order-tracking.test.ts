import test from 'node:test';
import assert from 'node:assert/strict';
import { OrderChannel, OrderStatus } from '@prisma/client';
import { trackingState, trackingSteps, trackingToken, validTrackingToken } from './order-tracking';

process.env.JWT_SECRET = 't'.repeat(32);
const order = (over: Partial<Parameters<typeof trackingState>[0]> = {}) => ({ status: OrderStatus.OPEN, channel: OrderChannel.DELIVERY, scheduledFor: null, releasedAt: null, holdReason: null, deliveryJob: null, ...over });
const titles = [{ key: 'PREPARING', title: 'Na chapa', active: true }, { key: 'READY_PICKUP', title: 'Pode retirar', active: true }];

test('tracking state: what the customer is told at each moment of the order', () => {
  assert.equal(trackingState(order()), 'RECEIVED');
  assert.equal(trackingState(order({ status: OrderStatus.PREPARING })), 'PREPARING');
  assert.equal(trackingState(order({ status: OrderStatus.READY })), 'READY');
  assert.equal(trackingState(order({ status: OrderStatus.READY, deliveryJob: { status: 'ASSIGNED' } })), 'READY');
  assert.equal(trackingState(order({ status: OrderStatus.READY, deliveryJob: { status: 'PICKED_UP' } })), 'OUT_FOR_DELIVERY');
  assert.equal(trackingState(order({ status: OrderStatus.READY, deliveryJob: { status: 'DELIVERED' } })), 'DELIVERED', 'the courier closes the delivery before the restaurant closes the order');
  assert.equal(trackingState(order({ status: OrderStatus.COMPLETED })), 'DELIVERED');
  assert.equal(trackingState(order({ status: OrderStatus.COMPLETED, channel: OrderChannel.TAKEAWAY })), 'COMPLETED');
  assert.equal(trackingState(order({ status: OrderStatus.CANCELLED })), 'CANCELLED');
});

test('tracking state: held orders wait for the restaurant, scheduled ones for their time, refused ones say so', () => {
  assert.equal(trackingState(order({ holdReason: 'STORE_CONFIRMATION', scheduledFor: new Date() })), 'AWAITING_ACCEPTANCE');
  assert.equal(trackingState(order({ holdReason: 'QR_CONFIRMATION', scheduledFor: new Date() })), 'AWAITING_ACCEPTANCE');
  assert.equal(trackingState(order({ holdReason: 'STORE_CONFIRMATION', scheduledFor: new Date(), releasedAt: new Date() })), 'RECEIVED', 'accepted');
  assert.equal(trackingState(order({ holdReason: 'STORE_CONFIRMATION', scheduledFor: new Date(), status: OrderStatus.CANCELLED })), 'REFUSED');
  assert.equal(trackingState(order({ scheduledFor: new Date(Date.now() + 3_600_000) })), 'SCHEDULED');
  assert.equal(trackingState(order({ scheduledFor: new Date(), releasedAt: new Date() })), 'RECEIVED');
});

test('tracking steps: delivery, pickup and table have their own last stages, with the restaurant\'s names', () => {
  const states = (channel: OrderChannel, state: Parameters<typeof trackingSteps>[1]) => trackingSteps(channel, state, titles).map(step => `${step.label}:${step.state}`);
  assert.deepEqual(states(OrderChannel.DELIVERY, 'PREPARING'), ['Pedido recebido:done', 'Na chapa:current', 'Pronto:todo', 'Saiu para entrega:todo', 'Entregue:todo']);
  assert.deepEqual(states(OrderChannel.DELIVERY, 'DELIVERED'), ['Pedido recebido:done', 'Na chapa:done', 'Pronto:done', 'Saiu para entrega:done', 'Entregue:done']);
  assert.deepEqual(states(OrderChannel.TAKEAWAY, 'READY'), ['Pedido recebido:done', 'Na chapa:done', 'Pode retirar:current', 'Retirado:todo']);
  assert.deepEqual(states(OrderChannel.TABLE, 'RECEIVED'), ['Pedido recebido:current', 'Na chapa:todo', 'Pronto:todo', 'Entregue na mesa:todo']);
  assert.ok(states(OrderChannel.DELIVERY, 'CANCELLED').every(step => step.endsWith(':todo')), 'a cancelled order shows no progress');
  assert.equal(states(OrderChannel.DELIVERY, 'AWAITING_ACCEPTANCE')[0], 'Pedido recebido:current');
});

test('tracking token: opens one order and nothing else', () => {
  const token = trackingToken('order-1');
  assert.match(token, /^[\w-]{32}$/);
  assert.equal(validTrackingToken('order-1', token), true);
  assert.equal(validTrackingToken('order-2', token), false);
  assert.equal(validTrackingToken('order-1', token.slice(0, 31)), false);
  assert.equal(validTrackingToken('order-1', ''), false);
  const original = process.env.JWT_SECRET; process.env.JWT_SECRET = 'u'.repeat(32);
  assert.equal(validTrackingToken('order-1', token), false, 'a different server secret does not honour old links');
  process.env.JWT_SECRET = original;
});
