import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhoneBR, toWhatsappDigits } from './whatsapp-auto';

test('normalizePhoneBR keeps the 55 of a local number with DDD 55', () => {
  assert.equal(normalizePhoneBR('55999998888'), '5555999998888');
  assert.equal(normalizePhoneBR('(55) 99999-8888'), '5555999998888');
  assert.equal(normalizePhoneBR('5555999998888'), '5555999998888');
});

test('normalizePhoneBR adds the country code for mobile and landline numbers', () => {
  assert.equal(normalizePhoneBR('11999990001'), '5511999990001');
  assert.equal(normalizePhoneBR('5511999990001'), '5511999990001');
  assert.equal(normalizePhoneBR('1133334444'), '551133334444');
  assert.equal(normalizePhoneBR('1'), '');
});

test('toWhatsappDigits keeps the previous fallback for inputs it cannot normalize', () => {
  assert.equal(toWhatsappDigits('1'), '1');
  assert.equal(toWhatsappDigits('5599000000000'), '5599000000000');
  assert.equal(toWhatsappDigits('11999990001'), '5511999990001');
});
