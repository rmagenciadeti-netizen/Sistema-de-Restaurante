import assert from 'node:assert/strict';
import { test } from 'node:test';
import { derivePartnerStatus, establishmentComplete, homologationProtocol } from './partner-setup';
import { MARKETPLACE_PROVIDER_FIELDS, RM_CONNECT_PARTNERS, SUPPORTED_MARKETPLACE_PROVIDERS } from './marketplace-provider-config';

const base = { establishmentComplete: true, credentialsConfigured: true, missingRequiredCredentials: 0, lastTestOk: true, protocol: null, externalStatus: null, suspended: false, lastCycleFailed: false, ordersFlowing: false };

test('the partner status derives from real facts, in precedence order', () => {
  assert.equal(derivePartnerStatus({ ...base, suspended: true }).status, 'SUSPENDED');
  assert.equal(derivePartnerStatus({ ...base, establishmentComplete: false, credentialsConfigured: false }).status, 'AWAITING_CREDENTIALS');
  assert.equal(derivePartnerStatus({ ...base, establishmentComplete: false }).status, 'AWAITING_DATA');
  assert.equal(derivePartnerStatus({ ...base, credentialsConfigured: false, missingRequiredCredentials: 2 }).status, 'AWAITING_CREDENTIALS');
  assert.equal(derivePartnerStatus({ ...base, lastTestOk: null }).status, 'TEST_PENDING');
  assert.equal(derivePartnerStatus({ ...base, lastTestOk: false }).status, 'ERROR');
  assert.equal(derivePartnerStatus(base).status, 'CONNECTION_VALIDATED', 'tested but not yet requested');
  assert.equal(derivePartnerStatus({ ...base, protocol: 'RM-HOM-2026-000001' }).status, 'HOMOLOGATION_REQUESTED');
  assert.equal(derivePartnerStatus({ ...base, protocol: 'RM-HOM-2026-000001', externalStatus: 'IN_ANALYSIS' }).status, 'IN_PARTNER_ANALYSIS');
  assert.equal(derivePartnerStatus({ ...base, protocol: 'RM-HOM-2026-000001', externalStatus: 'APPROVED' }).status, 'PRODUCTION_RELEASED');
  assert.equal(derivePartnerStatus({ ...base, protocol: 'RM-HOM-2026-000001', externalStatus: 'APPROVED', ordersFlowing: true }).status, 'OPERATIONAL');
  assert.equal(derivePartnerStatus({ ...base, protocol: 'RM-HOM-2026-000001', externalStatus: 'APPROVED', ordersFlowing: true, lastCycleFailed: true }).status, 'DEGRADED');
  assert.equal(derivePartnerStatus({ ...base, externalStatus: 'REJECTED' }).status, 'REJECTED');
});

test('every derived status explains what is missing, who provides it and the action', () => {
  const derived = derivePartnerStatus({ ...base, credentialsConfigured: false, missingRequiredCredentials: 3 });
  assert.ok(derived.missing.every(entry => entry.what && entry.who && entry.action));
  const approved = derivePartnerStatus({ ...base, protocol: 'RM-HOM-2026-000001', externalStatus: 'APPROVED' });
  assert.match(approved.missing[0]?.who ?? '', /parceiro/i, 'the pending piece belongs to the partner');
});

test('the homologation protocol is stable in shape and unique in practice', () => {
  const one = homologationProtocol(new Date('2026-12-21T12:00:00Z'), 0.123456);
  const two = homologationProtocol(new Date('2026-12-21T12:00:00Z'), 0.654321);
  assert.match(one, /^RM-HOM-2026-\d{6}$/);
  assert.notEqual(one, two);
});

test('establishment completeness requires CNPJ, legal name and the partner store code', () => {
  assert.equal(establishmentComplete({ cnpj: '12345678000190', legalName: 'Restaurante LTDA', storeCode: 'LOJA-1' }), true);
  assert.equal(establishmentComplete({ cnpj: '', legalName: 'Restaurante LTDA', storeCode: 'LOJA-1' }), false);
  assert.equal(establishmentComplete({ cnpj: '12345678000190', legalName: 'R', storeCode: 'LOJA-1' }), false);
  assert.equal(establishmentComplete({ cnpj: '12345678000190', legalName: 'Restaurante LTDA', storeCode: '' }), false);
});

test('the RM Connect catalog carries every partner the owner required, each with its own credential model', () => {
  // Marketplaces/canais de pedido: iFood, 99Food, Rappi, Delivery Much, KEETA, Aiqfome, Delivery Direto, Anota AI.
  // Hubs e gerenciadores de entrega: Delivery Manager, Helpness, Primavera, MT Entregas, Nova, Happy.
  const required = ['ifood', '99food', 'rappi', 'delivery-much', 'keeta', 'aiqfome', 'delivery-direto', 'anota-ai', 'delivery-manager', 'helpness', 'primavera', 'mt-entregas', 'nova', 'happy'];
  for (const provider of required) assert.ok((SUPPORTED_MARKETPLACE_PROVIDERS as readonly string[]).includes(provider), `missing partner ${provider}`);
  // QITA was a wrong name for the KEETA marketplace: the correction keeps the provider list free of it.
  assert.ok(!(SUPPORTED_MARKETPLACE_PROVIDERS as readonly string[]).includes('qita'), 'qita must not remain in the catalog (corrected to keeta)');
  assert.equal(RM_CONNECT_PARTNERS.keeta.category, 'MARKETPLACE');
  assert.match(RM_CONNECT_PARTNERS.keeta.label, /KEETA/);
  // Each partner has its own field model; only honest modes appear.
  for (const provider of SUPPORTED_MARKETPLACE_PROVIDERS) {
    const entry = RM_CONNECT_PARTNERS[provider];
    assert.ok(entry.label.length > 1);
    assert.ok(['DIRECT', 'BRIDGE', 'PENDING_PARTNER'].includes(entry.mode));
    assert.ok(MARKETPLACE_PROVIDER_FIELDS[provider].fields.length >= 3, `${provider} needs its own credential fields`);
    assert.ok(MARKETPLACE_PROVIDER_FIELDS[provider].fields.some(field => field.required), `${provider} needs required fields`);
    assert.ok(typeof entry.note === 'string' && entry.note.length > 10, `${provider} must say what is pending`);
    assert.ok(Array.isArray(entry.requestChannel.requirements) && entry.requestChannel.requirements.length > 0, `${provider} must state how to request the integration`);
  }
  // The DIRECT adapters are the ones really implemented (iFood Merchant API, KEETA Open Delivery); everything
  // else states how it works today.
  assert.equal(RM_CONNECT_PARTNERS.ifood.mode, 'DIRECT');
  assert.equal(RM_CONNECT_PARTNERS.keeta.mode, 'DIRECT', 'the KEETA Open Delivery adapter is implemented per the official v1.0.7 spec');
  assert.ok(RM_CONNECT_PARTNERS.helpness.mode === 'PENDING_PARTNER');
  assert.ok(RM_CONNECT_PARTNERS.primavera.mode === 'PENDING_PARTNER');
  // No partner shares the iFood field model (each authentication is its own).
  const ifoodKeys = MARKETPLACE_PROVIDER_FIELDS.ifood.fields.map(field => field.key).join(',');
  for (const provider of SUPPORTED_MARKETPLACE_PROVIDERS) {
    if (provider === 'ifood') continue;
    assert.notEqual(MARKETPLACE_PROVIDER_FIELDS[provider].fields.map(field => field.key).join(','), ifoodKeys, `${provider} must not copy the iFood form`);
  }
  // The KEETA model follows the official Open Delivery auth (clientId/clientSecret + the Software Service
  // merchantId); there is no separate webhook secret — the signature is HMAC with the client secret.
  const keetaKeys = MARKETPLACE_PROVIDER_FIELDS.keeta.fields.map(field => field.key);
  for (const key of ['clientId', 'clientSecret', 'merchantId']) assert.ok(keetaKeys.includes(key), `keeta needs ${key}`);
  assert.ok(!keetaKeys.includes('webhookSecret'), 'keeta signs webhooks with the client secret (no separate webhook secret)');
});
