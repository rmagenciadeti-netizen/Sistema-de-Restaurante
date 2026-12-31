import crypto from 'node:crypto';

// AES-256-GCM sealing of secrets stored in the database (WhatsApp pairing, AI provider key). The key is derived from a server-side secret and a
// purpose label, so a value sealed for one purpose cannot be opened as another, and nothing readable ever leaves the server.
export function sealWith(purpose: string, envNames: string[], plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(purpose, envNames), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${data.toString('base64')}`;
}
export function openWith(purpose: string, envNames: string[], payload: string): string {
  const [version, iv, tag, data] = payload.split(':');
  if (version !== 'v1' || !iv || !tag || data === undefined) throw new Error('INVALID_SEALED_PAYLOAD');
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(purpose, envNames), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}
function deriveKey(purpose: string, envNames: string[]): Buffer {
  const secret = envNames.map(name => process.env[name]).find(Boolean);
  if (!secret) throw new Error(`${envNames.join(' or ')} is required to store secrets`);
  return crypto.createHash('sha256').update(`${purpose}:${secret}`).digest();
}

// ---- Outbound integration credentials (marketplaces: iFood, ...) ----
// Purpose-bound sealing: a value sealed for one provider can never be opened as another provider, even with the same server key.
export const INTEGRATION_SECRET_ENV = ['INTEGRATION_ENCRYPTION_KEY', 'MFA_ENCRYPTION_KEY'];
export const providerCredentialPurpose = (provider: string) => `integration-credentials:${provider}`;
export const sealProviderCredentials = (provider: string, credentials: Record<string, string>): string =>
  sealWith(providerCredentialPurpose(provider), INTEGRATION_SECRET_ENV, JSON.stringify(credentials));
export function openProviderCredentials(provider: string, sealed: string): Record<string, string> {
  return JSON.parse(openWith(providerCredentialPurpose(provider), INTEGRATION_SECRET_ENV, sealed)) as Record<string, string>;
}

// Same AES-256-GCM for binary data (signed documents): iv (12) | auth tag (16) | ciphertext.
export function sealBufferWith(purpose: string, envNames: string[], plain: Buffer): Buffer {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(purpose, envNames), iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}
export function openBufferWith(purpose: string, envNames: string[], sealed: Buffer): Buffer {
  if (sealed.length < 29) throw new Error('INVALID_SEALED_PAYLOAD');
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(purpose, envNames), sealed.subarray(0, 12));
  decipher.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
}
// Purpose-bound key for HMACs (tamper-evident seals); throws like the sealing helpers when no server secret is configured.
export const keyFor = (purpose: string, envNames: string[]): Buffer => deriveKey(purpose, envNames);
