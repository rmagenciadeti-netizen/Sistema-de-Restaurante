import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhoneBR, phoneVariants, toWhatsappDigits } from './whatsapp-auto';

test('normalizePhoneBR keeps the 55 of a local number with DDD 55', () => {
  assert.equal(normalizePhoneBR('55999998888'), '5555999998888');
  assert.equal(normalizePhoneBR('(55) 99999-8888'), '5555999998888');
  assert.equal(normalizePhoneBR('5555999998888'), '5555999998888');
  assert.equal(normalizePhoneBR('(55) 3222-1234'), '555532221234');
  assert.equal(normalizePhoneBR('555532221234'), '555532221234');
});

test('normalizePhoneBR adds the country code for mobile and landline numbers from any DDD', () => {
  assert.equal(normalizePhoneBR('11999990001'), '5511999990001');
  assert.equal(normalizePhoneBR('5511999990001'), '5511999990001');
  assert.equal(normalizePhoneBR('21988887777'), '5521988887777');
  assert.equal(normalizePhoneBR('5521988887777'), '5521988887777');
  assert.equal(normalizePhoneBR('1133334444'), '551133334444');
  assert.equal(normalizePhoneBR('551133334444'), '551133334444');
});

test('normalizePhoneBR rejects inputs that are not a Brazilian phone number', () => {
  assert.equal(normalizePhoneBR('1'), '');
  assert.equal(normalizePhoneBR('10999998888'), '');
  assert.equal(normalizePhoneBR('11888887777'), '');
  assert.equal(normalizePhoneBR('+14155550100'), '');
});

test('the same mobile number written with or without the ninth digit is one canonical number; landlines are untouched', () => {
  for (const written of ['556692036329', '5566992036329', '66992036329', '6692036329', '(66) 9203-6329']) assert.equal(normalizePhoneBR(written), '5566992036329', written);
  assert.deepEqual(phoneVariants('6692036329'), ['5566992036329', '556692036329']);
  assert.deepEqual(phoneVariants('6635312222'), ['556635312222']);
});

test('toWhatsappDigits keeps the previous fallback for inputs it cannot normalize', () => {
  assert.equal(toWhatsappDigits('1'), '1');
  assert.equal(toWhatsappDigits('5599000000000'), '5599000000000');
  assert.equal(toWhatsappDigits('11999990001'), '5511999990001');
});
