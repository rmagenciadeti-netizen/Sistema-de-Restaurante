import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCnpj, isValidCnpj, normalizeCnpj } from './cnpj';

test('validates CNPJ check digits, with or without mask', () => {
  assert.equal(isValidCnpj('11.222.333/0001-81'), true);
  assert.equal(isValidCnpj('11222333000181'), true);
  assert.equal(isValidCnpj('11.222.333/0001-82'), false);
  assert.equal(isValidCnpj('00000000000000'), false);
  assert.equal(isValidCnpj('123'), false);
  assert.equal(formatCnpj('11222333000181'), '11.222.333/0001-81');
});

test('validates the alphanumeric CNPJ issued by the Receita Federal since July 2026', () => {
  // Official example of the Receita Federal technical note.
  assert.equal(isValidCnpj('12.ABC.345/01DE-35'), true);
  assert.equal(isValidCnpj('12abc34501de35'), true);
  assert.equal(isValidCnpj('12.ABC.345/01DE-36'), false);
  assert.equal(isValidCnpj('AAAAAAAAAAAAAA'), false);
  assert.equal(normalizeCnpj('12.abc.345/01de-35'), '12ABC34501DE35');
  assert.equal(formatCnpj('12ABC34501DE35'), '12.ABC.345/01DE-35');
});
