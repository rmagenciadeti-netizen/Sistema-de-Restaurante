import assert from 'node:assert/strict';
import test from 'node:test';
import { canSyncCharge, CHARGE_STATUS_LABEL, CHARGE_STATUS_TONE, pixCodeOf, providersWithQuery } from './charges-display.ts';

const charge = (over = {}) => ({
  id: 'c1', orderId: 'o1', provider: 'cielo', method: 'PIX', status: 'PENDING', amount: '45.70', createdAt: '2026-12-20T20:00:00Z', ...over,
});

test('charges: statuses speak Portuguese and carry the right colour', () => {
  assert.equal(CHARGE_STATUS_LABEL.PAID, 'Paga');
  assert.equal(CHARGE_STATUS_LABEL.PENDING, 'Pendente');
  assert.equal(CHARGE_STATUS_TONE.PAID, 'green');
  assert.equal(CHARGE_STATUS_TONE.FAILED, 'red');
});

test('charges: only a pending charge of a provider with authenticated consultation can be synced', () => {
  const withQuery = ['cielo'];
  assert.equal(canSyncCharge(charge(), withQuery), true);
  assert.equal(canSyncCharge(charge({ status: 'PAID' }), withQuery), false, 'a paid charge is closed; syncing again is refused by the API anyway');
  assert.equal(canSyncCharge(charge({ provider: 'outro' }), withQuery), false, 'a provider without consultation offers no sync button');
});

test('charges: the PIX code appears only while pending, ready to be copied', () => {
  assert.equal(pixCodeOf(charge({ qrPayload: '000201…' })), '000201…');
  assert.equal(pixCodeOf(charge({ qrPayload: '000201…', status: 'PAID' })), null, 'a paid charge does not need the code anymore');
  assert.equal(pixCodeOf(charge({ qrPayload: null })), null);
});

test('charges: the providers list marks which ones offer authenticated consultation', () => {
  assert.deepEqual(providersWithQuery(['cielo', 'desconhecido', 'focusnfe']), ['cielo'], 'unknown providers are not promised a sync they do not have');
  assert.deepEqual(providersWithQuery([]), []);
});