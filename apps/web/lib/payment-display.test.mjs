import assert from 'node:assert/strict';
import test from 'node:test';
import { chosenPayment, collectionNote, currentOption, editableMethods, localMethods, methodChosenBy, paymentName } from './payment-display.ts';
import { DEFAULT_PAYMENT_METHODS } from './types-ops.ts';

const money = value => `R$ ${Number(value).toFixed(2).replace('.', ',')}`;
const options = [
  { id: 'm1', name: 'Dinheiro', equivalent: 'CASH', allowChange: true, showLocal: true },
  { id: 'm2', name: 'Pix da casa', equivalent: 'PIX', allowChange: false, showLocal: true },
  { id: 'm3', name: 'Só online', equivalent: 'OTHER', allowChange: false, showLocal: false },
];

test('payments: the system shows the name the restaurant configured, or the kind when there is none', () => {
  assert.equal(paymentName({ method: 'PIX', methodLabel: 'Pix da casa' }), 'Pix da casa');
  assert.equal(paymentName({ method: 'CREDIT_CARD', methodLabel: null }), 'Crédito');
  assert.equal(paymentName({ method: 'ALGO_NOVO' }), 'ALGO_NOVO');
});

test('payments: what the customer chose is told to the cashier and the courier, with the change to bring', () => {
  assert.equal(chosenPayment({ paymentLabel: 'Dinheiro', paymentEquivalent: 'CASH', paymentChangeFor: '100.00' }, money), 'Dinheiro · troco para R$ 100,00');
  assert.equal(chosenPayment({ paymentLabel: 'Pix da casa', paymentEquivalent: 'PIX', paymentChangeFor: null }, money), 'Pix da casa');
  assert.equal(chosenPayment({ paymentLabel: 'Dinheiro', paymentEquivalent: 'CASH', paymentChangeFor: 0 }, money), 'Dinheiro');
  assert.equal(chosenPayment({ paymentLabel: null, paymentEquivalent: null, paymentChangeFor: null }, money), null, 'a counter order has no choice to show');
});

test('payments: the cash register preselects the method the customer chose, even when it was recreated, and offers only the methods of the counter', () => {
  assert.deepEqual(localMethods(options).map(option => option.id), ['m1', 'm2']);
  assert.equal(methodChosenBy({ paymentMethodId: 'm2', paymentLabel: 'Pix da casa', paymentEquivalent: 'PIX' }, options)?.id, 'm2');
  assert.equal(methodChosenBy({ paymentMethodId: 'old', paymentLabel: 'Pix da casa', paymentEquivalent: 'PIX' }, options)?.id, 'm2', 'by name and kind when the id is gone');
  assert.equal(methodChosenBy({ paymentMethodId: 'old', paymentLabel: 'Pix da casa', paymentEquivalent: 'CASH' }, options), null, 'the same name of another kind is not it');
  assert.equal(methodChosenBy({ paymentMethodId: null, paymentLabel: null, paymentEquivalent: null }, options), null);
  assert.equal(methodChosenBy({ paymentMethodId: 'default-CASH', paymentLabel: 'Dinheiro', paymentEquivalent: 'CASH' }, DEFAULT_PAYMENT_METHODS)?.id, 'default-CASH', 'the usual methods use the same ids as the API');
});

test('payments: editing a payment lists the system methods and never loses the name that was recorded', () => {
  assert.deepEqual(editableMethods(options, { method: 'PIX', methodLabel: 'Pix da casa' }).map(option => option.name), ['Dinheiro', 'Pix da casa']);
  assert.deepEqual(editableMethods(options, { method: 'PIX', methodLabel: null }).map(option => option.name), ['Dinheiro', 'Pix da casa'], 'an older payment with only a kind');
  const kept = editableMethods(options, { method: 'VOUCHER', methodLabel: 'Ticket Antigo' });
  assert.deepEqual(kept.map(option => [option.name, option.equivalent]), [['Ticket Antigo', 'VOUCHER'], ['Dinheiro', 'CASH'], ['Pix da casa', 'PIX']], 'a method that no longer exists stays selectable');
  assert.equal(currentOption(kept, { method: 'VOUCHER', methodLabel: 'Ticket Antigo' })?.name, 'Ticket Antigo');
  assert.equal(currentOption(options, { method: 'CASH', methodLabel: null })?.id, 'm1');
});

test('payments: the courier and the kitchen see what is left to collect, and nothing once the order is paid', () => {
  const online = { paymentLabel: 'Dinheiro', paymentEquivalent: 'CASH', paymentChangeFor: '100.00', total: '82.50' };
  assert.equal(collectionNote({ ...online, payments: [] }, money), 'Dinheiro · troco para R$ 100,00');
  assert.equal(collectionNote({ ...online, payments: [{ amount: '30.00' }] }, money), 'Dinheiro · troco para R$ 100,00 · já pago R$ 30,00', 'a partial payment is told');
  assert.equal(collectionNote({ ...online, payments: [{ amount: '82.50' }] }, money), null, 'paid in full: nothing to collect');
  assert.equal(collectionNote({ paymentLabel: null, total: '40.00', payments: [] }, money), null, 'a counter order has no choice to collect');
});
