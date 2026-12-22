import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCredentialPayload, credentialFieldsFilled, credentialSummary, homologationLabel, providerBrand, providerBrandFull, PROVIDER_BRAND_IDENTITY } from './marketplace-credentials.ts';

const fields = [
  { key: 'clientId', label: 'Client ID', required: true },
  { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
  { key: 'merchantId', label: 'Merchant ID' },
];

const item = (over = {}) => ({
  provider: 'ifood', label: 'iFood', fields, active: true, credentialsUpdatedAt: '2026-12-20T23:00:00Z', configuredKeys: [], missingRequired: [], ...over,
});

test('marketplace credentials: the payload sends only known, non-empty values and explicit clearances', () => {
  const payload = buildCredentialPayload(fields, { clientId: '  cid-123 ', clientSecret: 'segredo', bogus: 'x', merchantId: '' }, ['merchantId', 'bogus']);
  assert.deepEqual(payload.credentials, { clientId: 'cid-123', clientSecret: 'segredo' }, 'trimmed values, unknown keys refused locally, empty values never sent');
  assert.deepEqual(payload.clearCredentials, ['merchantId'], 'only known keys are cleared; a key being re-saved is not cleared');
});

test('marketplace credentials: re-saving the same key removes it from the clearance list (merge wins)', () => {
  const payload = buildCredentialPayload(fields, { clientId: 'novo' }, ['clientId', 'clientSecret']);
  assert.deepEqual(payload.clearCredentials, ['clientSecret'], 'the key the user just typed is not cleared');
});

test('marketplace credentials: the summary never shows values, only what is configured and what is missing', () => {
  const empty = credentialSummary(item(), () => '20/12/2026 20:00');
  assert.deepEqual(empty, { tone: 'slate', text: 'Sem credenciais cadastradas' });
  const partial = credentialSummary(item({ configuredKeys: ['clientId'], missingRequired: ['clientSecret'] }), () => '20/12/2026 20:00');
  assert.equal(partial.tone, 'amber');
  assert.match(partial.text, /1 campo\(s\) cadastrado\(s\)/);
  assert.match(partial.text, /faltam: clientSecret/);
  assert.ok(!partial.text.includes('cid'), 'no stored value is ever shown');
  const complete = credentialSummary(item({ configuredKeys: ['clientId', 'clientSecret'] }), (value) => value ? '20/12/2026 20:00' : '—');
  assert.equal(complete.tone, 'green');
  assert.match(complete.text, /atualizado em 20\/12\/2026 20:00/);
});

test('marketplace credentials: brand identity per provider (colour + monogram) with a neutral fallback', () => {
  assert.equal(providerBrand('ifood').accent, 'bg-[#EA1D2C]');
  assert.equal(providerBrand('ifood').monogram, 'iF');
  assert.equal(providerBrand('desconhecido').accent, 'bg-slate-600', 'providers without a registered adapter use the neutral tone');
});

test('marketplace credentials: official logos only for brands whose asset was reachable; the rest get an honest wordmark', () => {
  assert.equal(providerBrandFull('ifood').logo, '/brands/ifood.svg', 'official iFood brand file');
  assert.equal(providerBrandFull('mercadopago').accent, '#00B1EA', 'colour taken from the official brand file');
  assert.equal(providerBrandFull('rappi').logo, '/brands/rappi.svg', 'official Rappi logo file installed (Wikimedia Commons, official logo file — fonte em INVENTARIO.md)');
  assert.equal(providerBrandFull('rappi').wordmark, 'Rappi', 'display name kept for aria/title');
  assert.equal(providerBrandFull('cielo').accent, null, 'unconfirmed brand colour stays neutral instead of guessing');
  assert.equal(providerBrandFull('desconhecido').wordmark, 'DE', 'unknown providers use a neutral monogram');
  for (const [slug, brand] of Object.entries(PROVIDER_BRAND_IDENTITY)) {
    assert.ok(brand.label.length > 0 && brand.wordmark.length > 0, `${slug} always has a display name`);
    if (brand.logo) assert.match(brand.logo, /^\/brands\/[a-z0-9-]+\.svg$/, `${slug} logo points at a shipped brand file`);
  }
});

test('marketplace credentials: homologation is honestly pending until the provider certifies the app', () => {
  assert.match(homologationLabel(item({ credentialsUpdatedAt: null })).text, /inicia após o credenciamento/);
  assert.match(homologationLabel(item({ credentialsUpdatedAt: '2026-12-20T23:00:00Z' })).text, /pendente no portal do parceiro/);
});

test('marketplace credentials: the save button only lights up when something was typed', () => {
  assert.equal(credentialFieldsFilled(fields, {}), false);
  assert.equal(credentialFieldsFilled(fields, { merchantId: '   ' }), false, 'whitespace only does not count');
  assert.equal(credentialFieldsFilled(fields, { merchantId: 'm-1' }), true);
});