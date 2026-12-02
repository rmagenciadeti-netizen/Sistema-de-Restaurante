import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { accessCode, accessCodeText, CODE_WINDOW_MS, validAccessCode } from './account-code';
import { readCustomerToken, signCustomerToken } from './store-account';
import { signAccessToken } from '../middleware/auth';

process.env.JWT_SECRET = 'u'.repeat(32);
const T0 = Date.UTC(2026, 11, 2, 12, 0, 0);

test('access code: six digits, the same inside a window, different for another phone or restaurant', () => {
  const code = accessCode('tenant-a', '11977776666', T0);
  assert.match(code, /^\d{6}$/);
  assert.equal(accessCode('tenant-a', '11977776666', T0 + 60_000), code, 'asking twice in the same window gives the same code');
  assert.notEqual(accessCode('tenant-a', '11977775555', T0), code);
  assert.notEqual(accessCode('tenant-b', '11977776666', T0), code);
});

test('access code: valid for its window and the next one, never before or after, never for someone else', () => {
  const windowStart = Math.floor(T0 / CODE_WINDOW_MS) * CODE_WINDOW_MS;
  const code = accessCode('tenant-a', '11977776666', windowStart + 1000);
  assert.equal(validAccessCode('tenant-a', '11977776666', code, windowStart + CODE_WINDOW_MS - 1), true);
  assert.equal(validAccessCode('tenant-a', '11977776666', code, windowStart + 2 * CODE_WINDOW_MS - 1), true, 'the next window still accepts it');
  assert.equal(validAccessCode('tenant-a', '11977776666', code, windowStart + 2 * CODE_WINDOW_MS), false, 'after 10 minutes it is gone');
  assert.equal(validAccessCode('tenant-b', '11977776666', code, windowStart + 1000), false, 'another restaurant');
  assert.equal(validAccessCode('tenant-a', '11977775555', code, windowStart + 1000), false, 'another phone');
  for (const bad of ['', '12345', '1234567', 'abcdef', '12 345']) assert.equal(validAccessCode('tenant-a', '11977776666', bad, T0), false, `"${bad}" is not a code`);
  assert.match(accessCodeText({ restaurante: 'Vitrine', codigo: '123456' }), /Vitrine.*\*123456\*[\s\S]*10 minutos/);
});

test('customer session: a token of its own that staff routes never accept, and staff tokens never open an account', () => {
  const token = signCustomerToken('tenant-a', 'customer-1');
  assert.deepEqual(readCustomerToken(token), { tenantId: 'tenant-a', customerId: 'customer-1' });
  const staff = signAccessToken({ userId: 'user-1', tenantId: 'tenant-a', unitId: null, role: 'ADMIN' });
  assert.equal(readCustomerToken(staff), null, 'a staff token is not a customer');
  assert.throws(() => jwt.verify(token, process.env.JWT_SECRET!, { issuer: 'rm-restaurant-api' }), 'a customer token is not accepted where the staff issuer is required');
  assert.equal(readCustomerToken(`${token}x`), null, 'a tampered token');
  assert.equal(readCustomerToken(jwt.sign({ typ: 'store-customer', tid: 'tenant-a', cid: 'c' }, 'z'.repeat(32), { issuer: 'rm-storefront' })), null, 'signed with another key');
  assert.equal(readCustomerToken(jwt.sign({ typ: 'other', tid: 'tenant-a', cid: 'c' }, process.env.JWT_SECRET!, { issuer: 'rm-storefront' })), null, 'another kind of token');
  assert.equal(readCustomerToken(jwt.sign({ typ: 'store-customer', tid: 'tenant-a', cid: 'c' }, process.env.JWT_SECRET!, { issuer: 'rm-storefront', expiresIn: -10 })), null, 'expired');
});
