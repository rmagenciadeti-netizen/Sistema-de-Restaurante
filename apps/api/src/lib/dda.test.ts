import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dedupeKeyOf, duplicateProblem, payableAlreadyExists, payableDraft, rankSuppliers, settledValue, statementPaysBoleto, supplierMatches } from './dda';

const boleto = { typeableLine: '03399.123 45678.9012 34567.890123 9 12340000012345', originalAmount: 100, interestAmount: 5, penaltyAmount: 0, discountAmount: 0 };

test('the typeable line is the dedupe key: same boleto never enters twice', () => {
  const key = dedupeKeyOf(boleto);
  assert.ok(key && key.length >= 36, 'the normalized line is the identity');
  assert.equal(dedupeKeyOf({ typeableLine: boleto.typeableLine.replace(/[.\s]/g, '') }), key, 'punctuation does not change the identity');
  assert.equal(dedupeKeyOf({ typeableLine: '12' }), null, 'short garbage is not an identity');
  assert.equal(duplicateProblem([key ?? ''], boleto), true);
  assert.equal(duplicateProblem([key ?? ''], { ...boleto, typeableLine: '03399.999 88888.7777 66666.555555 9 99990000099999' }), false);
});

test('supplier identification matches by document only, with the same CNPJ root flagged', () => {
  assert.equal(supplierMatches('12.345.678/0001-90', '12345678000190'), true);
  assert.equal(supplierMatches('12345678000190', '98765432000155'), false);
  assert.equal(supplierMatches(null, '12345678000190'), false);
  const suppliers = [
    { id: 'a', name: 'Distribuidora Alfa', document: '12.345.678/0002-71' },
    { id: 'b', name: 'Distribuidora Alfa Matriz', document: '12345678000190' },
    { id: 'c', name: 'Outra', document: null },
  ];
  const ranked = rankSuppliers(suppliers, '12345678000190');
  assert.equal(ranked.exact?.id, 'b', 'the exact document wins');
  assert.ok(ranked.sameRoot.some(item => item.id === 'a'), 'same-root branches come back for confirmation');
});

test('the settled value uses the informed amount or sums the fees the source sent', () => {
  assert.equal(settledValue({ originalAmount: 100, currentAmount: 105.5 }), 105.5);
  assert.equal(settledValue({ originalAmount: 100, interestAmount: 5, penaltyAmount: 2, discountAmount: 3 }), 104);
});

test('the payable draft carries the document reference and never invents fees', () => {
  const draft = payableDraft({ ...boleto, beneficiaryName: 'Distribuidora Alfa', dueAt: '2026-12-28T12:00:00.000Z', titleId: 'TIT-4587' }, 'sup-1');
  assert.equal(draft.supplierId, 'sup-1');
  assert.equal(draft.amount, 105);
  assert.equal(draft.documentNumber, 'TIT-4587');
  assert.ok(draft.notes.includes('Linha digitável'), 'the notes keep the reference for the audit');
});

test('a boleto never generates two payable entries', () => {
  const entry = { documentNumber: 'TIT-4587', supplierId: 'sup-1', description: 'DDA · Distribuidora Alfa' };
  assert.equal(payableAlreadyExists(entry, { ...boleto, titleId: 'TIT-4587' }, 'sup-1'), true, 'same document number');
  assert.equal(payableAlreadyExists({ ...entry, documentNumber: null }, { ...boleto, titleId: null }, 'sup-1'), true, 'same supplier + DDA prefix');
  assert.equal(payableAlreadyExists({ ...entry, supplierId: 'other' }, boleto, 'sup-1'), false, 'a different entry is not a duplicate');
});

test('a bank statement line pays the boleto only when the typeable line appears and the value matches', () => {
  const digits = boleto.typeableLine.replace(/\D/g, '');
  assert.equal(statementPaysBoleto(`PAG BOLETO ${digits}`, 105, boleto), true);
  assert.equal(statementPaysBoleto(`PAG BOLETO ${digits}`, 90, boleto), false, 'partial payment is never auto-matched');
  assert.equal(statementPaysBoleto('PAG BOLETO outro', 105, boleto), false);
});
