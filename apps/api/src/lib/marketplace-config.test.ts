import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { webhookTokenOk } from './marketplace-config';

const ENV_KEY = 'RM_CONNECT_WEBHOOK_TOKEN';
const previous = process.env[ENV_KEY];

afterEach(() => {
  if (previous === undefined) delete process.env[ENV_KEY]; else process.env[ENV_KEY] = previous;
});

test('bridge webhook guard is fail-closed: without the configured token every request is refused', () => {
  delete process.env[ENV_KEY];
  assert.equal(webhookTokenOk(undefined), false, 'missing header with no configured token must NOT pass');
  assert.equal(webhookTokenOk('anything'), false, 'any header with no configured token must NOT pass');
  assert.equal(webhookTokenOk(''), false);
});

test('bridge webhook guard accepts only the exact configured token (timing-safe comparison)', () => {
  process.env[ENV_KEY] = 'rmint_bridge_secret_value';
  assert.equal(webhookTokenOk('rmint_bridge_secret_value'), true);
  assert.equal(webhookTokenOk(undefined), false);
  assert.equal(webhookTokenOk(''), false);
  assert.equal(webhookTokenOk('rmint_bridge_secret_valu'), false, 'prefix of the token must not pass');
  assert.equal(webhookTokenOk('rmint_bridge_secret_valueX'), false, 'longer value must not pass');
  assert.equal(webhookTokenOk('RMINT_BRIDGE_SECRET_VALUE'), false, 'case differences must not pass');
  assert.equal(webhookTokenOk(12345 as unknown), false, 'non-string headers never pass');
});