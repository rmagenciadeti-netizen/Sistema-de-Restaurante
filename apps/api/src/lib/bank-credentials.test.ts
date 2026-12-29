import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BANK_CREDENTIAL_INSTITUTIONS, findBankServiceDef, missingRequiredKeys, validateBankCredentialValues,
} from './bank-credentials';

test('bank credentialing catalog mirrors the single web institution catalog (no institution left without definitions)', () => {
  const source = readFileSync(join(__dirname, '../../../web/lib/banking.ts'), 'utf8');
  const start = source.indexOf('export const BANK_INSTITUTIONS');
  const end = source.indexOf('];', start);
  const block = source.slice(start, end);
  const webSlugs = [...block.matchAll(/slug:\s*'([a-z0-9-]+)'/g)].map(match => match[1]);
  const apiSlugs = BANK_CREDENTIAL_INSTITUTIONS.map(item => item.slug);
  assert.deepEqual([...apiSlugs].sort(), [...webSlugs].sort());
  assert.ok(apiSlugs.includes('cresol'));
});

test('each institution has its own service list; fields never mix institutions and required fields are explicit', () => {
  for (const institution of BANK_CREDENTIAL_INSTITUTIONS) {
    for (const service of institution.services) {
      assert.ok(service.fields.length > 0, `${institution.slug}/${service.key} has fields`);
      assert.equal(new Set(service.fields.map(field => field.key)).size, service.fields.length, `${institution.slug}/${service.key} has unique keys`);
      for (const field of service.fields) {
        assert.ok(field.label.length > 0 && field.maxLength > 0, `${institution.slug}/${service.key}/${field.key} is described`);
      }
    }
  }
  const cresol = findBankServiceDef('cresol', 'boleto');
  assert.ok(cresol, 'Cresol boleto service exists');
  assert.equal(cresol.auth, 'OAUTH2');
  assert.equal(cresol.grantType, 'password');
  assert.ok(cresol.fields.some(field => field.key === 'username' && field.required));
  assert.ok(!cresol.fields.some(field => field.key === 'certificatePfx'), 'Cresol does not require an A1 certificate');
  assert.equal(findBankServiceDef('cresol', 'statement'), undefined, 'Cresol does not offer a statement API service');
  assert.equal(findBankServiceDef('nubank', 'statement'), undefined, 'Nubank has no PJ API service');
  const mp = findBankServiceDef('mercadopago', 'pix');
  assert.ok(mp && mp.auth === 'BEARER');
  assert.equal(mp.fields.find(field => field.key === 'apiUrl')?.defaultValue, 'https://api.mercadopago.com');
});

test('each bank has its own credential form, documented fields and official sources', () => {
  for (const slug of ['sicredi', 'sicoob', 'bb', 'caixa', 'itau', 'bradesco', 'santander', 'inter', 'c6', 'btg']) {
    const service = findBankServiceDef(slug, 'pix');
    assert.ok(service, `${slug} has pix`);
    assert.equal(service.auth, 'OAUTH2');
    for (const key of ['clientId', 'clientSecret', 'certificatePfx', 'certificatePassword', 'tokenUrl', 'apiUrl']) {
      assert.ok(service.fields.some(field => field.key === key && field.required), `${slug}/pix requires ${key}`);
    }
    assert.ok(service.fields.every(field => field.label && field.help && field.group), `${slug}/pix documents every field`);
    const boleto = findBankServiceDef(slug, 'boleto');
    assert.ok(boleto, `${slug} has boleto`);
    assert.ok(boleto.fields.some(field => field.key !== 'clientId' && field.required && !['clientSecret', 'certificatePfx', 'certificatePassword', 'tokenUrl', 'apiUrl'].includes(field.key)), `${slug}/boleto has a bank-specific required field`);
  }
  const signatures: Record<string, string[]> = {
    sicredi: ['cooperativa', 'posto', 'cedente'],
    sicoob: ['numeroCliente', 'numeroContaCorrente'],
    bb: ['appKey', 'convenio', 'carteira', 'variacao', 'modalidade'],
    caixa: ['beneficiaryCode', 'modalidade'],
    itau: ['apiKey', 'agency', 'account', 'accountDigit', 'wallet'],
    bradesco: ['beneficiaryCode', 'wallet'],
    santander: ['applicationKey', 'workspace', 'beneficiaryCode'],
    inter: ['accountNumber', 'scopes'],
  };
  for (const [slug, keys] of Object.entries(signatures)) {
    const keysInForm = new Set(findBankServiceDef(slug, 'boleto')!.fields.map(field => field.key));
    for (const key of keys) assert.ok(keysInForm.has(key), `${slug}/boleto exposes ${key}`);
  }
  assert.deepEqual(findBankServiceDef('sicoob', 'pix')!.fields.map(field => field.key), ['clientId', 'clientSecret', 'certificatePfx', 'certificatePassword', 'tokenUrl', 'apiUrl']);
  assert.equal(findBankServiceDef('inter', 'pix')!.fields.find(field => field.key === 'tokenUrl')?.defaultValueByEnvironment?.PRODUCTION, 'https://cdpj.partners.bancointer.com.br/oauth/v2/token');
  assert.equal(findBankServiceDef('bb', 'boleto')!.fields.find(field => field.key === 'tokenUrl')?.defaultValue, 'https://oauth.bb.com.br/oauth/token');
  assert.equal(findBankServiceDef('sicredi', 'pix')!.fields.find(field => field.key === 'apiUrl')?.defaultValueByEnvironment?.HOMOLOGATION, 'https://api-pix-h.sicredi.com.br');
  const picpay = findBankServiceDef('picpay', 'pix')!;
  assert.equal(picpay.auth, 'API_KEY');
  assert.equal(picpay.headerName, 'x-seller-token');
  assert.ok(!findBankServiceDef('mercadopago', 'pix')!.fields.some(field => field.key === 'certificatePfx'));
  assert.equal(findBankServiceDef('mercadopago', 'webhooks')!.fields.find(field => field.key === 'webhookSecret')?.required, true);
  const interPix = findBankServiceDef('inter', 'pix')!;
  assert.equal(validateBankCredentialValues(interPix, { scopes: 'boleto-cobranca.write pix.write extrato.read' }, 'PRODUCTION').ok, true);
  for (const institution of BANK_CREDENTIAL_INSTITUTIONS) {
    assert.ok(institution.research, `${institution.slug} has research metadata`);
    for (const source of institution.research!.sources) assert.match(source.url, /^https:\/\//);
  }
});

test('validation rejects unknown fields, malformed URLs, insecure production URLs, invalid base64 and spaces', () => {
  const def = findBankServiceDef('sicoob', 'pix')!;
  const unknown = validateBankCredentialValues(def, { bogus: 'x' }, 'HOMOLOGATION');
  assert.equal(unknown.ok, false);
  assert.match(unknown.errors.join(' '), /bogus/);
  const httpProd = validateBankCredentialValues(def, { tokenUrl: 'http://api.example.com/token', apiUrl: 'https://api.example.com' }, 'PRODUCTION');
  assert.equal(httpProd.ok, false);
  assert.match(httpProd.errors.join(' '), /HTTPS/);
  const httpHomolog = validateBankCredentialValues(def, { tokenUrl: 'http://127.0.0.1:9/token', apiUrl: 'http://127.0.0.1:9' }, 'HOMOLOGATION');
  assert.equal(httpHomolog.ok, true, 'HTTP is accepted only in homologation');
  const credsInUrl = validateBankCredentialValues(def, { apiUrl: 'https://user:pass@api.example.com' }, 'PRODUCTION');
  assert.equal(credsInUrl.ok, false);
  const badBase64 = validateBankCredentialValues(def, { certificatePfx: 'not base64!!' }, 'PRODUCTION');
  assert.equal(badBase64.ok, false);
  const spaced = validateBankCredentialValues(def, { clientId: 'abc def' }, 'PRODUCTION');
  assert.equal(spaced.ok, false);
  const good = validateBankCredentialValues(def, { clientId: 'app-1', clientSecret: 'secret', certificatePfx: Buffer.from('pfx-bytes').toString('base64'), certificatePassword: 'pw', tokenUrl: 'https://api.example.com/token', apiUrl: 'https://api.example.com' }, 'PRODUCTION');
  assert.equal(good.ok, true);
  assert.equal(missingRequiredKeys(def, good.cleaned).length, 0);
});
