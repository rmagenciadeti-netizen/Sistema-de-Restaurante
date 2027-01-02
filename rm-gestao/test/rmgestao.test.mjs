import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { THEMES, STORAGE_KEY, contrastRatio, generateRandomPalette, randomTheme, loadTheme, saveTheme } from '../public/theme.mjs';

const tmp = mkdtempSync(path.join(tmpdir(), 'rm-gestao-test-'));
process.env.RM_GESTAO_DB = path.join(tmp, 'test.sqlite');
process.env.RM_GESTAO_BACKUP_DIR = path.join(tmp, 'backups');
process.env.RM_GESTAO_DOCS_DIR = path.join(tmp, 'docs');
const require = createRequire(import.meta.url);
const { openDb } = require('../src/db');
const S = require('../src/services');
const { validateDoc } = require('../src/lib/cnpj');
const B = require('../src/lib/boleto');
const { seed } = require('../src/seed');
const { hashPassword } = require('../src/lib/crypto');
const { createApp } = require('../src/server');

function fixture(db) {
  seed(db);
  return db;
}

test.after(() => rmSync(tmp, { recursive: true, force: true }));
const DOC = '11222333000181';

test('light, dark and random themes retain readable contrast and persist', () => {
  for (const mode of ['light', 'dark']) {
    for (const vars of [THEMES[mode].vars, ...Array.from({ length: 120 }, (_, i) => generateRandomPalette(() => i / 120, mode))]) {
      for (const bg of ['--panel', '--panel-2', '--bg']) assert.ok(contrastRatio(vars['--text'], vars[bg]) >= 4.5);
      assert.ok(contrastRatio(vars['--muted'], vars['--panel']) >= 4.5);
      assert.ok(contrastRatio(vars['--accent-text'], vars['--accent']) >= 4.5);
    }
  }
  const data = new Map();
  const storage = { getItem: k => data.get(k) || null, setItem: (k, v) => data.set(k, v) };
  const random = randomTheme('dark', () => 0.5);
  saveTheme(storage, random);
  assert.ok(data.has(STORAGE_KEY));
  assert.deepEqual(loadTheme(storage).vars, random.vars);
  assert.equal(loadTheme(storage).mode, 'random');
  assert.equal(loadTheme({ getItem: () => null }).mode, 'dark');
});

test('document and boleto format validation', () => {
  assert.equal(validateDoc(DOC).ok, true);
  assert.equal(validateDoc('11222333000182').ok, false);
  const boleto = B.gerarBoleto({ bankCode: '403', sequential: 7, amount: 1234.56, dueDate: '2027-02-10', carteira: '09', conta: '12345' });
  assert.equal(boleto.codigoBarras.length, 44);
  assert.equal(boleto.linhaDigitavel.length, 47);
  assert.match(boleto.linhaDigitavel, /^\d{47}$/);
  assert.equal(boleto.fatorVencimento, B.fatorVencimento('2027-02-10'));
  assert.equal(B.vencimentoFromFator(boleto.fatorVencimento), '2027-02-10');
});

test('client, contract, fee generation, adjustment and payment', () => {
  const db = fixture(openDb(':memory:'));
  try {
    const ctx = { user: { id: 1 } };
    const client = S.createClient(db, { cpf_cnpj: DOC, razao_social: 'Test Company', monthly_value: 500, due_day: 10 }, ctx);
    assert.equal(client.doc_type, validateDoc(DOC).type);
    const template = db.prepare('SELECT * FROM contract_templates LIMIT 1').get();
    const contract = S.generateContract(db, { client_id: client.id, template_id: template.id, start_date: '2027-01-01', months: 12 }, ctx);
    assert.match(contract.content, /Test Company/);
    assert.equal(contract.monthly_value, 500);
    assert.equal(contract.end_date, '2027-12-31');
    assert.equal(S.generateFees(db, '2027-01', ctx).created, 1);
    assert.equal(S.generateFees(db, '2027-01', ctx).created, 0);
    const adj = S.applyAdjustment(db, { client_id: client.id, percent: 10 }, ctx);
    assert.equal(adj.new_value, 550);
    const fee = db.prepare('SELECT * FROM fees LIMIT 1').get();
    const bank = db.prepare('SELECT * FROM banks ORDER BY priority LIMIT 1').get();
    const boleto = S.createBoleto(db, { client_id: client.id, fee_id: fee.id, bank_id: bank.id }, ctx);
    assert.equal(boleto.linha_digitavel.length, 47);
    assert.equal(boleto.codigo_barras.length, 44);
    assert.equal(S.payBoleto(db, boleto.id, { paid_amount: 500 }, ctx).status, 'paid');
    assert.equal(db.prepare('SELECT status FROM fees WHERE id = ?').get(fee.id).status, 'paid');
    assert.equal(S.dashboard(db, { competence: '2027-01' }).fees.paid_amount, 500);
  } finally { db.close(); }
});

test('queue deduplicates and unconfigured bank is not reported connected', async () => {
  const db = fixture(openDb(':memory:'));
  try {
    const ctx = { user: { id: 1 } };
    const client = S.createClient(db, { cpf_cnpj: DOC, razao_social: 'Test Company', monthly_value: 300 }, ctx);
    const msg = { client_id: client.id, channel: 'whatsapp', recipient: '11999998888', body: 'Test message', dedupe_key: 'test-message' };
    const first = S.enqueueMessage(db, msg, ctx);
    const again = S.enqueueMessage(db, msg, ctx);
    assert.equal(again.id, first.id);
    assert.equal(again.duplicate, true);
    const bank = db.prepare('SELECT * FROM banks LIMIT 1').get();
    const result = await S.testBank(db, bank.id, ctx);
    assert.equal(result.ok, false);
    assert.equal(result.configured, false);
  } finally { db.close(); }
});

test('HTTP authentication, CSRF, CRUD, audit, backup and CSV', async () => {
  const db = fixture(openDb());
  const password = randomBytes(24).toString('hex');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = 1').run(hashPassword(password));
  const app = createApp(db);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (url, method = 'GET', body, csrf) => {
    const headers = { cookie };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (csrf) headers['x-csrf-token'] = csrf;
    const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text();
    return { status: res.status, data };
  };
  try {
    const index = await fetch(`${base}/`);
    assert.equal(index.status, 200);
    const html = await index.text();
    assert.match(html, /id="app"/);
    assert.match(html, /app\.js/);
    for (const asset of ['/app.js', '/theme.mjs', '/styles.css']) {
      assert.equal((await fetch(base + asset)).status, 200, asset);
    }
    const spa = await fetch(`${base}/clientes`);
    assert.equal(spa.status, 200);
    assert.match(await spa.text(), /app\.js/);
    assert.equal((await call('/api/me')).status, 401);
    const login = await call('/api/login', 'POST', { username: 'admin', password });
    assert.equal(login.status, 200);
    const csrf = login.data.csrf;
    assert.ok(csrf);
    assert.equal((await call('/api/clients', 'POST', {})).status, 403);
    const client = await call('/api/clients', 'POST', { cpf_cnpj: DOC, razao_social: 'HTTP Test Company', monthly_value: 200 }, csrf);
    assert.equal(client.status, 201);
    assert.equal((await call(`/api/clients/${client.data.id}`)).status, 200);
    const audit = await call('/api/audit');
    assert.ok(audit.data.items.some(item => item.action === 'create'));
    const backup = await call('/api/backups', 'POST', {}, csrf);
    assert.equal(backup.status, 201);
    assert.ok(existsSync(path.join(tmp, 'backups', backup.data.filename)));
    assert.equal((await call('/api/reports/financeiro?format=csv')).status, 200);
    assert.equal((await call('/api/logout', 'POST', {}, csrf)).status, 200);
    assert.equal((await call('/api/me')).status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});
