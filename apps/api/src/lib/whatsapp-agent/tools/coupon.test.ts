import assert from 'node:assert/strict';
import test from 'node:test';
import { couponProblemMessage } from './menu';
import { SEGMENT_LABELS } from './loyalty';
import type { Segment } from '../../crm';

// Honest, specific coupon feedback: the customer hears WHY the discount did not apply (same problems the order engine enforces), never a vague refusal.
test('mensagens de cupom explicam o motivo real da recusa', () => {
  assert.equal(couponProblemMessage('NOT_FOUND', 'NATAL10', null), 'O cupom "NATAL10" não existe ou está inativo neste restaurante.');
  assert.equal(couponProblemMessage('NOT_STARTED', 'NATAL10', null), 'O cupom NATAL10 ainda não começou a valer.');
  assert.equal(couponProblemMessage('EXPIRED', 'NATAL10', null), 'O cupom NATAL10 já venceu.');
  assert.equal(couponProblemMessage('EXHAUSTED', 'NATAL10', null), 'O cupom NATAL10 já esgotou os usos disponíveis.');
  assert.match(couponProblemMessage('MIN_ORDER', 'NATAL10', 80), /exige um pedido de pelo menos R\$ 80,00/);
});

// The VIP the attendant recognizes is the CRM's own deterministic classification; every segment must have a customer-facing label.
test('todos os segmentos do CRM têm rótulo amigável para o atendente citar', () => {
  const segments: Segment[] = ['VIP', 'RECURRING', 'NEW', 'AT_RISK', 'INACTIVE'];
  for (const segment of segments) {
    const label = SEGMENT_LABELS[segment];
    assert.equal(typeof label, 'string');
    assert.ok(label.length > 0);
  }
  assert.equal(SEGMENT_LABELS.VIP, 'Cliente VIP');
  assert.doesNotMatch(SEGMENT_LABELS.VIP, /grátis|desconto/i, 'o rótulo não promete benefício que não está configurado');
});
