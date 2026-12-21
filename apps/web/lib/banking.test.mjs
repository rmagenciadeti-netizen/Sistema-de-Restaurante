import assert from 'node:assert/strict';
import test from 'node:test';
import { BANK_INSTITUTIONS, bankInstitution, matchBankInstitution, connectionState, accountBalance } from './banking.ts';

test('banking: all fourteen institutions are registered, each with a display name and no invented logos', () => {
  assert.equal(BANK_INSTITUTIONS.length, 14);
  for (const institution of BANK_INSTITUTIONS) {
    assert.ok(institution.label.length > 0 && institution.wordmark.length > 0);
    if (institution.logo) assert.match(institution.logo, /^\/brands\/[a-z0-9-]+\.svg$/, `${institution.slug} points at a shipped brand file`);
  }
  assert.ok(bankInstitution('itau')?.accent, 'Itaú has its unmistakable official orange');
  assert.equal(bankInstitution('sicoob')?.accent, null, 'unconfirmed colours stay neutral instead of guessing');
  assert.equal(bankInstitution('nubank')?.logo, '/brands/nubank.svg');
});

test('banking: a free-text bank name matches its institution accent-insensitively', () => {
  assert.equal(matchBankInstitution('Itaú Unibanco S.A.'), 'itau');
  assert.equal(matchBankInstitution('bradesco'), 'bradesco');
  assert.equal(matchBankInstitution('Banco do Brasil'), 'bb');
  assert.equal(matchBankInstitution('Mercado Pago'), 'mercadopago');
  assert.equal(matchBankInstitution('Banco local'), null);
  assert.equal(matchBankInstitution(null), null);
});

test('banking: connection states are honest — registered is NOT connected', () => {
  const registered = connectionState(true);
  assert.equal(registered.key, 'registered');
  assert.match(registered.hint, /Sem conexão automática/);
  const available = connectionState(false);
  assert.equal(available.key, 'available');
  assert.match(available.hint, /Open Finance/);
  for (const state of [registered, available]) {
    assert.ok(!/^(Conectado|Sincronizando)/.test(state.label), 'no simulated connection state');
    assert.ok(!state.label.includes('Conectado') && !state.label.includes('Sincronizando'));
  }
});

test('banking: the real balance is the opening balance plus paid movements', () => {
  assert.equal(accountBalance(1000, 500, 250), 1250);
  assert.equal(accountBalance(-250.5, 100.25, 0), -150.25);
  assert.equal(accountBalance(0, 0, 0), 0);
});