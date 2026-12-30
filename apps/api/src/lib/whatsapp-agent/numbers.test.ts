import test from 'node:test';
import assert from 'node:assert/strict';
import { isNumberWord, parseQuantityAt, quantityIn, quantityOnly, withoutQuantities } from './numbers';

test('digits from 1 to 999', () => {
  assert.equal(quantityIn(['3']), 3);
  assert.equal(quantityIn(['100']), 100);
  assert.equal(quantityIn(['999']), 999);
  assert.equal(quantityIn(['0']), null);
  assert.equal(quantityIn(['1234']), null);
});

test('number words including tens and hundreds (scope part 2.2)', () => {
  assert.equal(quantityIn(['um']), 1);
  assert.equal(quantityIn(['doze']), 12);
  assert.equal(quantityIn(['treze']), 13);
  assert.equal(quantityIn(['vinte']), 20);
  assert.equal(quantityIn(['vinte', 'e', 'cinco']), 25);
  assert.equal(quantityIn(['trinta', 'e', 'dois']), 32);
  assert.equal(quantityIn(['cem']), 100);
  assert.equal(quantityIn(['cento', 'e', 'vinte']), 120);
  assert.equal(quantityIn(['duzentos']), 200);
  assert.equal(quantityIn(['meia', 'duzia']), 6);
});

test('accents and case are irrelevant', () => {
  assert.equal(quantityIn(['três']), 3);
  assert.equal(quantityIn(['Trinta', 'E', 'Cinco']), 35);
});

test('real request phrases from the scope', () => {
  assert.equal(quantityIn(['quero', '3', 'pasteis', 'de', 'carne']), 3);
  assert.equal(quantityIn(['quero', 'tres', 'pasteis', 'de', 'carne']), 3);
  assert.equal(quantityIn(['me', 've', '2', 'de', 'queijo']), 2);
  assert.equal(quantityIn(['coloca', 'mais', '1']), 1);
  assert.equal(quantityIn(['adiciona', '5', 'unidades']), 5);
  assert.equal(quantityIn(['manda', 'dois', 'de', 'carne', 'e', 'tres', 'de', 'queijo']), 2);
});

test('phrases without quantity return null', () => {
  assert.equal(quantityIn(['quero', 'pastel']), null);
  assert.equal(quantityIn(['de', 'carne']), null);
});

test('quantityOnly: whole message is a correction of the last quantity', () => {
  assert.equal(quantityOnly('dois'), true);
  assert.equal(quantityOnly('só um'), true);
  assert.equal(quantityOnly('na verdade quero dois'), true);
  assert.equal(quantityOnly('100 unidades'), true);
  assert.equal(quantityOnly('vinte e cinco'), true);
  assert.equal(quantityOnly('quero 2 de carne'), false);
  assert.equal(quantityOnly('pastel'), false);
  assert.equal(quantityOnly(''), false);
});

test('withoutQuantities keeps the rest of the phrase', () => {
  assert.deepEqual(withoutQuantities(['mais', 'dois', 'de', 'carne']), ['mais', 'de', 'carne']);
  assert.deepEqual(withoutQuantities(['vinte', 'e', 'cinco', 'pasteis']), ['pasteis']);
  assert.deepEqual(withoutQuantities(['de', 'carne']), ['de', 'carne']);
});

test('isNumberWord guards product search from number words', () => {
  assert.equal(isNumberWord('tres'), true);
  assert.equal(isNumberWord('cem'), true);
  assert.equal(isNumberWord('carne'), false);
  assert.equal(isNumberWord('pastel'), false);
});

test('parseQuantityAt reports how many words it consumed', () => {
  assert.deepEqual(parseQuantityAt(['vinte', 'e', 'cinco', 'pasteis'], 0), { value: 25, length: 3 });
  assert.deepEqual(parseQuantityAt(['3', 'pasteis'], 0), { value: 3, length: 1 });
  assert.equal(parseQuantityAt(['pasteis'], 0), null);
});
