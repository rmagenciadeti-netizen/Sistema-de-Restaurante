import assert from 'node:assert/strict';
import test from 'node:test';
import { openProviderCredentials, sealProviderCredentials } from './secret-box';

test('integration credentials are sealed with AES-256-GCM, tamper-evident and provider-bound', () => {
  const previous = process.env.INTEGRATION_ENCRYPTION_KEY;
  process.env.INTEGRATION_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
  try {
    const sealed = sealProviderCredentials('ifood', { clientId: 'client-id', clientSecret: 's3cr3t-value' });
    assert.ok(!sealed.includes('client-id') && !sealed.includes('s3cr3t-value'), 'nothing readable at rest');
    assert.deepEqual(openProviderCredentials('ifood', sealed), { clientId: 'client-id', clientSecret: 's3cr3t-value' });
    // Authenticated encryption: any flipped bit of the ciphertext must be rejected.
    const [version, iv, tag, body] = sealed.split(':');
    assert.throws(() => openProviderCredentials('ifood', [version, iv, tag, (body[0] === 'A' ? 'B' : 'A') + body.slice(1)].join(':')));
    // Purpose-bound keys: a payload sealed for one provider can never be opened as another.
    assert.throws(() => openProviderCredentials('rappi', sealed));
  } finally {
    if (previous === undefined) delete process.env.INTEGRATION_ENCRYPTION_KEY;
    else process.env.INTEGRATION_ENCRYPTION_KEY = previous;
  }
});