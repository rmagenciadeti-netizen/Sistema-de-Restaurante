'use strict';

const path = require('node:path');
const express = require('express');
const { openDb } = require('./db');
const { seed } = require('./seed');
const { hashPassword, verifyPassword, randomToken, sha256, timingSafeEqualStr } = require('./lib/crypto');
const { HttpError } = require('./lib/http');
const { todayISO, competenceOf } = require('./lib/dates');
const { nowIso } = require('./db');
const S = require('./services');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const COOKIE = 'rmg_session';

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createApp(db, options = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));
  app.use(express.urlencoded({ extended: false, limit: '4mb' }));

  function ctxOf(req) {
    return { user: req.user || null, ip: req.ip, method: req.method, path: req.path };
  }

  function auth(req, res, next) {
    const token = parseCookies(req)[COOKIE];
    if (!token) return res.status(401).json({ message: 'Faça login para continuar.' });
    const session = db.prepare('SELECT s.*, u.username, u.name, u.email, u.role, u.active, u.must_change_password FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?').get(sha256(token));
    if (!session || session.expires_at < nowIso() || !session.active) return res.status(401).json({ message: 'Sessão expirada. Faça login novamente.' });
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      const csrf = req.headers['x-csrf-token'];
      if (!csrf || !timingSafeEqualStr(String(csrf), session.csrf)) return res.status(403).json({ message: 'Token de segurança inválido. Recarregue a página.' });
    }
    req.session = session;
    req.user = { id: session.user_id, username: session.username, name: session.name, email: session.email, role: session.role, must_change_password: !!session.must_change_password };
    next();
  }

  function adminOnly(req, res, next) {
    if (req.user?.role !== 'admin') return res.status(403).json({ message: 'Apenas administradores.' });
    next();
  }

  const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
    const status = err instanceof HttpError ? err.status : (err?.status || 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ message: err.message || 'Erro interno.' });
  });

  app.get('/api/health', (req, res) => res.json({ ok: true, service: 'rm-gestao', time: nowIso() }));

  app.post('/api/login', wrap(async (req, res) => {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const failures = db.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND success = 0 AND created_at > ?').get(req.ip, since).n;
    if (failures >= 10) throw new HttpError('Muitas tentativas. Aguarde 15 minutos.', 429);
    const user = db.prepare('SELECT * FROM users WHERE (username = ? OR email = ?) AND active = 1').get(username, username);
    const ok = user && verifyPassword(password, user.password_hash);
    db.prepare('INSERT INTO login_attempts (username, ip, success, created_at) VALUES (?, ?, ?, ?)').run(username, req.ip, ok ? 1 : 0, nowIso());
    if (!ok) throw new HttpError('Usuário ou senha inválidos.', 401);
    const token = randomToken(32);
    const csrf = randomToken(24);
    const now = Date.now();
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso());
    db.prepare('INSERT INTO sessions (token_hash, user_id, csrf, ip, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(sha256(token), user.id, csrf, req.ip, new Date(now).toISOString(), new Date(now + SESSION_TTL_MS).toISOString());
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), user.id);
    res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`);
    S.audit(db, { user, ip: req.ip, method: 'POST', path: '/api/login' }, 'login', 'user', user.id, null, null);
    res.json({ user: { id: user.id, username: user.username, name: user.name, email: user.email, role: user.role, must_change_password: !!user.must_change_password }, csrf });
  }));

  app.post('/api/logout', auth, wrap(async (req, res) => {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.session.token_hash);
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    res.json({ ok: true });
  }));

  app.get('/api/me', auth, (req, res) => res.json({ user: req.user, csrf: req.session.csrf }));

  app.post('/api/change-password', auth, wrap(async (req, res) => {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!verifyPassword(req.body.current_password || '', user.password_hash)) throw new HttpError('Senha atual incorreta.', 400);
    if (String(req.body.new_password || '').length < 8) throw new HttpError('Nova senha deve ter ao menos 8 caracteres.', 400);
    if (String(req.body.new_password) === String(req.body.current_password || '')) throw new HttpError('A nova senha deve ser diferente da atual.', 400);
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(req.body.new_password), user.id);
    res.json({ ok: true });
  }));

  app.get('/api/dashboard', auth, wrap(async (req, res) => res.json(S.dashboard(db, req.query))));

  app.get('/api/clients', auth, wrap(async (req, res) => {
    const q = `%${String(req.query.q || '').trim()}%`;
    const rows = db.prepare(`SELECT * FROM clients WHERE (? = '%%' OR razao_social LIKE ? OR nome_fantasia LIKE ? OR cpf_cnpj LIKE ?) ORDER BY razao_social`).all(q, q, q, q);
    res.json({ items: rows });
  }));
  app.get('/api/clients/:id', auth, wrap(async (req, res) => {
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(req.params.id));
    if (!client) throw new HttpError('Cliente não encontrado.', 404);
    const history = db.prepare('SELECT * FROM client_history WHERE client_id = ? ORDER BY id DESC').all(client.id);
    const fees = db.prepare('SELECT * FROM fees WHERE client_id = ? ORDER BY id DESC').all(client.id);
    const contracts = db.prepare('SELECT id, number, title, status, monthly_value, start_date, end_date FROM contracts WHERE client_id = ? ORDER BY id DESC').all(client.id);
    const boletos = db.prepare('SELECT * FROM boletos WHERE client_id = ? ORDER BY id DESC').all(client.id);
    res.json({ client, history, fees, contracts, boletos });
  }));
  app.post('/api/clients', auth, wrap(async (req, res) => res.status(201).json(S.createClient(db, req.body || {}, ctxOf(req)))));
  app.put('/api/clients/:id', auth, wrap(async (req, res) => res.json(S.updateClient(db, Number(req.params.id), req.body || {}, ctxOf(req)))));
  app.get('/api/lookup/cnpj/:cnpj', auth, wrap(async (req, res) => res.json(await S.lookupCnpj(req.params.cnpj))));
  app.get('/api/lookup/cep/:cep', auth, wrap(async (req, res) => res.json(await S.lookupCep(req.params.cep))));
  app.post('/api/clients/import/preview', auth, wrap(async (req, res) => res.json(S.importClients(db, req.body.text || '', req.body.filename))));
  app.post('/api/clients/import/:id/confirm', auth, wrap(async (req, res) => res.json(S.confirmImport(db, Number(req.params.id), ctxOf(req)))));
  app.get('/api/clients/import/:id', auth, wrap(async (req, res) => {
    const b = db.prepare('SELECT * FROM import_batches WHERE id = ?').get(Number(req.params.id));
    if (!b) throw new HttpError('Lote não encontrado.', 404);
    res.json({ ...b, headers: JSON.parse(b.headers_json), rows: JSON.parse(b.rows_json), summary: JSON.parse(b.summary_json) });
  }));

  app.get('/api/products', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM products ORDER BY id').all() })));
  app.get('/api/modules', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM modules ORDER BY name').all() })));
  app.get('/api/clients/:id/modules', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT cm.*, m.name FROM client_modules cm JOIN modules m ON m.id = cm.module_id WHERE cm.client_id = ?').all(Number(req.params.id)) })));
  app.post('/api/clients/:id/modules', auth, wrap(async (req, res) => {
    const c = db.prepare('SELECT id FROM clients WHERE id = ?').get(Number(req.params.id));
    if (!c) throw new HttpError('Cliente não encontrado.', 404);
    const m = db.prepare('SELECT id FROM modules WHERE id = ?').get(Number(req.body.module_id));
    if (!m) throw new HttpError('Módulo não encontrado.', 404);
    const info = db.prepare('INSERT INTO client_modules (client_id, module_id, monthly_value, start_date, active, notes, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
      .run(c.id, m.id, Number(req.body.monthly_value || 0), req.body.start_date || todayISO(), req.body.notes || null, nowIso());
    res.status(201).json(db.prepare('SELECT * FROM client_modules WHERE id = ?').get(Number(info.lastInsertRowid)));
  }));

  app.get('/api/contract-templates', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM contract_templates ORDER BY id').all() })));
  app.post('/api/contract-templates', auth, wrap(async (req, res) => {
    const now = nowIso();
    const info = db.prepare('INSERT INTO contract_templates (name, title, body, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
      .run(String(req.body.name || 'Modelo'), String(req.body.title || ''), String(req.body.body || ''), now, now);
    res.status(201).json(db.prepare('SELECT * FROM contract_templates WHERE id = ?').get(Number(info.lastInsertRowid)));
  }));
  app.get('/api/clauses', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM clauses ORDER BY category, title').all() })));
  app.post('/api/clauses', auth, wrap(async (req, res) => {
    const now = nowIso();
    const info = db.prepare('INSERT INTO clauses (category, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(req.body.category || 'Geral', String(req.body.title || ''), String(req.body.body || ''), now, now);
    res.status(201).json(db.prepare('SELECT * FROM clauses WHERE id = ?').get(Number(info.lastInsertRowid)));
  }));
  app.get('/api/contracts', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT c.*, cl.razao_social FROM contracts c JOIN clients cl ON cl.id = c.client_id ORDER BY c.id DESC').all() })));
  app.post('/api/contracts/generate', auth, wrap(async (req, res) => res.status(201).json(S.generateContract(db, req.body || {}, ctxOf(req)))));
  app.get('/api/contracts/:id/pdf', auth, wrap(async (req, res) => {
    res.setHeader('content-type', 'application/pdf');
    res.setHeader('content-disposition', `inline; filename=contrato-${Number(req.params.id)}.pdf`);
    res.send(S.contractPdf(db, Number(req.params.id)));
  }));

  app.get('/api/fees', auth, wrap(async (req, res) => {
    const rows = db.prepare(`SELECT f.*, c.razao_social FROM fees f JOIN clients c ON c.id = f.client_id ${req.query.competence ? 'WHERE f.competence = ?' : ''} ORDER BY f.id DESC LIMIT 500`)
      .all(...(req.query.competence ? [req.query.competence] : []));
    res.json({ items: rows });
  }));
  app.post('/api/fees/generate', auth, wrap(async (req, res) => res.json(S.generateFees(db, req.body.competence || competenceOf(todayISO()), ctxOf(req)))));
  app.put('/api/fees/:id/pay', auth, wrap(async (req, res) => {
    const fee = db.prepare('SELECT * FROM fees WHERE id = ?').get(Number(req.params.id));
    if (!fee) throw new HttpError('Mensalidade não encontrada.', 404);
    if (fee.status === 'paid') return res.json(fee);
    db.prepare("UPDATE fees SET status = 'paid', paid_at = ?, paid_amount = ?, updated_at = ? WHERE id = ?")
      .run(nowIso(), Number(req.body.paid_amount || fee.total), nowIso(), fee.id);
    S.addHistory(db, fee.client_id, 'pagamento', `Mensalidade ${fee.competence} marcada como paga`, 'fee', fee.id);
    S.audit(db, ctxOf(req), 'pay', 'fee', fee.id, fee, { status: 'paid' });
    res.json(db.prepare('SELECT * FROM fees WHERE id = ?').get(fee.id));
  }));
  app.put('/api/fees/:id/cancel', auth, wrap(async (req, res) => {
    const fee = db.prepare('SELECT * FROM fees WHERE id = ?').get(Number(req.params.id));
    if (!fee) throw new HttpError('Mensalidade não encontrada.', 404);
    db.prepare("UPDATE fees SET status = 'cancelled', updated_at = ? WHERE id = ?").run(nowIso(), fee.id);
    S.audit(db, ctxOf(req), 'cancel', 'fee', fee.id, fee, { status: 'cancelled' });
    res.json(db.prepare('SELECT * FROM fees WHERE id = ?').get(fee.id));
  }));
  app.post('/api/adjustments', auth, wrap(async (req, res) => res.status(201).json(S.applyAdjustment(db, req.body || {}, ctxOf(req)))));
  app.get('/api/adjustments', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT a.*, c.razao_social FROM fee_adjustments a JOIN clients c ON c.id = a.client_id ORDER BY a.id DESC').all() })));

  app.get('/api/banks', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM banks ORDER BY priority').all().map(S.bankPublic) })));
  app.put('/api/banks/:id', auth, adminOnly, wrap(async (req, res) => res.json(S.saveBank(db, Number(req.params.id), req.body || {}, ctxOf(req)))));
  app.post('/api/banks/:id/test', auth, wrap(async (req, res) => res.json(await S.testBank(db, Number(req.params.id), ctxOf(req)))));

  app.get('/api/boletos', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT b.*, c.razao_social, bk.name AS bank_name FROM boletos b JOIN clients c ON c.id = b.client_id LEFT JOIN banks bk ON bk.id = b.bank_id ORDER BY b.id DESC LIMIT 500').all() })));
  app.post('/api/boletos', auth, wrap(async (req, res) => res.status(201).json(S.createBoleto(db, req.body || {}, ctxOf(req)))));
  app.post('/api/boletos/batch', auth, wrap(async (req, res) => {
    const ids = Array.isArray(req.body.fee_ids) ? req.body.fee_ids : [];
    const out = [];
    for (const feeId of ids) {
      const fee = db.prepare('SELECT * FROM fees WHERE id = ?').get(Number(feeId));
      if (!fee) continue;
      const b = S.createBoleto(db, { client_id: fee.client_id, fee_id: fee.id, bank_id: req.body.bank_id }, ctxOf(req));
      out.push(S.issueBoleto(db, b.id, ctxOf(req)));
    }
    res.status(201).json({ items: out });
  }));
  app.post('/api/boletos/:id/issue', auth, wrap(async (req, res) => res.json(S.issueBoleto(db, Number(req.params.id), ctxOf(req)))));
  app.put('/api/boletos/:id/pay', auth, wrap(async (req, res) => res.json(S.payBoleto(db, Number(req.params.id), req.body || {}, ctxOf(req), 'manual'))));
  app.post('/api/boletos/:id/cancel', auth, wrap(async (req, res) => {
    const b = db.prepare('SELECT * FROM boletos WHERE id = ?').get(Number(req.params.id));
    if (!b) throw new HttpError('Boleto não encontrado.', 404);
    if (b.status === 'paid') throw new HttpError('Boleto pago não pode ser cancelado.', 409);
    db.prepare("UPDATE boletos SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE id = ?").run(nowIso(), nowIso(), b.id);
    S.audit(db, ctxOf(req), 'cancel', 'boleto', b.id, b, { status: 'cancelled' });
    res.json(db.prepare('SELECT * FROM boletos WHERE id = ?').get(b.id));
  }));
  app.get('/api/boletos/:id/pdf', auth, wrap(async (req, res) => {
    const b = db.prepare('SELECT * FROM boletos WHERE id = ?').get(Number(req.params.id));
    if (!b) throw new HttpError('Boleto não encontrado.', 404);
    if (!b.pdf_path) { S.issueBoleto(db, b.id, ctxOf(req)); }
    const file = db.prepare('SELECT pdf_path FROM boletos WHERE id = ?').get(b.id).pdf_path;
    res.setHeader('content-type', 'application/pdf');
    res.setHeader('content-disposition', `inline; filename=${file}`);
    res.sendFile(path.join(require('./config').docsDir(), file));
  }));

  app.post('/api/webhooks/:bankCode', wrap(async (req, res) => {
    const bank = db.prepare('SELECT * FROM banks WHERE code = ?').get(req.params.bankCode);
    if (!bank) throw new HttpError('Banco desconhecido.', 404);
    const eventKey = String(req.headers['x-webhook-id'] || req.body?.event_id || req.body?.id || '').trim();
    if (!eventKey) throw new HttpError('Evento sem identificador.', 400);
    const cfg = require('./lib/crypto').unseal(bank.config_enc) || {};
    const signature = req.headers['x-webhook-signature'] || '';
    const expected = cfg.webhook_secret ? require('./lib/crypto').hmacSha256(JSON.stringify(req.body || {}), cfg.webhook_secret) : null;
    const valid = expected ? timingSafeEqualStr(String(signature), expected) : false;
    const dup = db.prepare('SELECT id FROM webhook_events WHERE bank_code = ? AND event_key = ?').get(bank.code, eventKey);
    if (dup) return res.json({ ok: true, duplicate: true });
    const info = db.prepare('INSERT INTO webhook_events (bank_code, event_key, payload_json, signature_valid, processed, received_at) VALUES (?, ?, ?, ?, 0, ?)')
      .run(bank.code, eventKey, JSON.stringify(req.body || {}), valid ? 1 : 0, nowIso());
    if (!cfg.webhook_secret || !valid) {
      db.prepare('UPDATE webhook_events SET process_result = ?, processed_at = ? WHERE id = ?').run('Assinatura não validada — conciliação manual necessária', nowIso(), Number(info.lastInsertRowid));
      return res.status(202).json({ ok: false, signature_valid: false, message: 'Evento registrado, assinatura não validada.' });
    }
    const boletoId = Number(req.body?.boleto_id || 0);
    const boleto = boletoId ? db.prepare('SELECT * FROM boletos WHERE id = ?').get(boletoId) : null;
    if (boleto && boleto.status !== 'paid') S.payBoleto(db, boleto.id, { paid_amount: req.body?.paid_amount ?? boleto.amount, paid_date: req.body?.paid_date }, { method:'POST', path:req.path, ip:req.ip, user:null }, `webhook:${bank.code}`);
    db.prepare('UPDATE webhook_events SET processed = 1, process_result = ?, processed_at = ? WHERE id = ?')
      .run(boleto ? `Boleto ${boleto.id} conciliado` : 'Evento recebido sem boleto correspondente', nowIso(), Number(info.lastInsertRowid));
    res.json({ ok: true, reconciled: !!boleto });
  }));

  app.post('/api/negotiations', auth, wrap(async (req, res) => res.status(201).json(S.createNegotiation(db, req.body || {}, ctxOf(req)))));
  app.get('/api/negotiations', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT n.*, c.razao_social FROM negotiations n JOIN clients c ON c.id = n.client_id ORDER BY n.id DESC').all() })));

  app.get('/api/payables', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM payables ORDER BY due_date DESC').all() })));
  app.post('/api/payables', auth, wrap(async (req, res) => {
    const b = req.body || {};
    if (!b.name || !(Number(b.amount) > 0) || !b.due_date) throw new HttpError('Nome, valor e vencimento são obrigatórios.', 400);
    const info = db.prepare('INSERT INTO payables (name, category, supplier, supplier_doc, amount, due_date, status, recurrence, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(b.name, b.category || 'Geral', b.supplier || null, b.supplier_doc || null, Number(b.amount), b.due_date, 'open', b.recurrence || 'unica', b.notes || null, nowIso(), nowIso());
    S.audit(db, ctxOf(req), 'create', 'payable', Number(info.lastInsertRowid), null, b);
    res.status(201).json(db.prepare('SELECT * FROM payables WHERE id = ?').get(Number(info.lastInsertRowid)));
  }));
  app.put('/api/payables/:id/pay', auth, wrap(async (req, res) => {
    const p = db.prepare('SELECT * FROM payables WHERE id = ?').get(Number(req.params.id));
    if (!p) throw new HttpError('Conta a pagar não encontrada.', 404);
    db.prepare("UPDATE payables SET status = 'paid', paid_date = ?, paid_amount = ?, payment_method = ?, updated_at = ? WHERE id = ?")
      .run(req.body.paid_date || todayISO(), Number(req.body.paid_amount || p.amount), req.body.payment_method || null, nowIso(), p.id);
    S.audit(db, ctxOf(req), 'pay', 'payable', p.id, p, { status: 'paid' });
    res.json(db.prepare('SELECT * FROM payables WHERE id = ?').get(p.id));
  }));

  app.get('/api/withdrawals', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM withdrawals ORDER BY date DESC, id DESC').all() })));
  app.post('/api/withdrawals', auth, wrap(async (req, res) => {
    const b = req.body || {};
    if (!(Number(b.amount) > 0)) throw new HttpError('Valor inválido.', 400);
    const info = db.prepare('INSERT INTO withdrawals (type, description, amount, date, account_id, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(b.type || 'retirada', b.description || 'Retirada', Number(b.amount), b.date || todayISO(), b.account_id || null, b.notes || null, nowIso());
    S.audit(db, ctxOf(req), 'create', 'withdrawal', Number(info.lastInsertRowid), null, b);
    res.status(201).json(db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(Number(info.lastInsertRowid)));
  }));

  app.get('/api/templates', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM message_templates ORDER BY id').all() })));
  app.put('/api/templates/:id', auth, wrap(async (req, res) => {
    const t = db.prepare('SELECT * FROM message_templates WHERE id = ?').get(Number(req.params.id));
    if (!t) throw new HttpError('Modelo não encontrado.', 404);
    db.prepare('UPDATE message_templates SET name = ?, subject = ?, body = ?, active = ?, updated_at = ? WHERE id = ?')
      .run(req.body.name ?? t.name, req.body.subject ?? t.subject, req.body.body ?? t.body, req.body.active != null ? (req.body.active ? 1 : 0) : t.active, nowIso(), t.id);
    res.json(db.prepare('SELECT * FROM message_templates WHERE id = ?').get(t.id));
  }));
  app.get('/api/charge-rules', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM charge_rules ORDER BY offset_days').all() })));
  app.put('/api/charge-rules/:id', auth, wrap(async (req, res) => {
    const r = db.prepare('SELECT * FROM charge_rules WHERE id = ?').get(Number(req.params.id));
    if (!r) throw new HttpError('Regra não encontrada.', 404);
    db.prepare('UPDATE charge_rules SET label = ?, offset_days = ?, template_key = ?, channel = ?, enabled = ?, updated_at = ? WHERE id = ?')
      .run(req.body.label ?? r.label, Number(req.body.offset_days ?? r.offset_days), req.body.template_key ?? r.template_key, req.body.channel ?? r.channel, req.body.enabled != null ? (req.body.enabled ? 1 : 0) : r.enabled, nowIso(), r.id);
    res.json(db.prepare('SELECT * FROM charge_rules WHERE id = ?').get(r.id));
  }));

  app.get('/api/queue', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT q.*, c.razao_social FROM message_queue q LEFT JOIN clients c ON c.id = q.client_id ORDER BY q.id DESC LIMIT 300').all() })));
  app.post('/api/queue', auth, wrap(async (req, res) => res.status(201).json(S.enqueueMessage(db, { ...req.body, origin: 'manual' }, ctxOf(req)))));
  app.post('/api/queue/process', auth, wrap(async (req, res) => res.json({ results: await S.processQueue(db, ctxOf(req), Number(req.body.limit || 50)) })));
  app.post('/api/queue/:id/retry', auth, wrap(async (req, res) => {
    const q = db.prepare('SELECT * FROM message_queue WHERE id = ?').get(Number(req.params.id));
    if (!q) throw new HttpError('Mensagem não encontrada.', 404);
    db.prepare("UPDATE message_queue SET status = 'queued', error = NULL WHERE id = ?").run(q.id);
    res.json(await (async () => { await S.processQueue(db, ctxOf(req), 50); return db.prepare('SELECT * FROM message_queue WHERE id = ?').get(q.id); })());
  }));
  app.get('/api/whatsapp/status', auth, wrap(async (req, res) => {
    const wa = S.getSetting(db, 'whatsapp', {});
    let sessions = [];
    if (wa.base_url) {
      try {
        const r = await require('./lib/http').fetchJson(`${String(wa.base_url).replace(/\/$/, '')}/api/v1/whatsapp/sessions`, { headers: wa.token ? { authorization: `Bearer ${wa.token}` } : {}, timeoutMs: 6000 });
        if (r.ok) sessions = r.body?.sessions || r.body?.items || [];
      } catch (err) { return res.json({ configured: true, reachable: false, error: err.message, sessions: [] }); }
    }
    res.json({ configured: !!wa.base_url, reachable: !!wa.base_url, session: wa.session || 'rm-gestao', sessions });
  }));

  app.get('/api/settings', auth, wrap(async (req, res) => {
    const out = {};
    for (const key of ['empresa', 'operacao', 'whatsapp', 'smtp', 'botao_pix']) {
      const v = S.getSetting(db, key, {});
      if (key === 'smtp' && v.password_enc) { delete v.password_enc; v.has_password = true; }
      if (key === 'whatsapp' && v.token) { delete v.token; v.has_token = true; }
      out[key] = v;
    }
    res.json(out);
  }));
  app.put('/api/settings/:key', auth, adminOnly, wrap(async (req, res) => {
    const allowed = ['empresa', 'operacao', 'whatsapp', 'smtp', 'botao_pix'];
    if (!allowed.includes(req.params.key)) throw new HttpError('Configuração desconhecida.', 400);
    const value = { ...(req.body || {}) };
    if (req.params.key === 'smtp' && value.password) { value.password_enc = require('./lib/crypto').seal(String(value.password)); delete value.password; value.configured = true; }
    if (req.params.key === 'whatsapp' && value.token && !String(value.token).startsWith('v1:')) { value.token = require('./lib/crypto').seal(String(value.token)); }
    if (req.params.key === 'whatsapp') value.configured = !!value.base_url;
    S.setSetting(db, req.params.key, value);
    S.audit(db, ctxOf(req), 'update', 'settings', req.params.key, null, Object.keys(value));
    res.json({ ok: true });
  }));

  app.get('/api/reports', auth, wrap(async (req, res) => {
    const types = ['receita_cliente', 'receita_banco', 'inadimplencia', 'financeiro', 'mensagens'];
    res.json({ items: types.map((t) => ({ type: t, title: S.buildReport(db, t, req.query).title })) });
  }));
  app.get('/api/reports/:type', auth, wrap(async (req, res) => {
    const report = S.buildReport(db, req.params.type, req.query);
    if (req.query.format === 'csv') {
      res.setHeader('content-type', 'text/csv; charset=utf-8');
      res.setHeader('content-disposition', `attachment; filename=${req.params.type}.csv`);
      return res.send(S.reportCsv(report));
    }
    res.json(report);
  }));

  app.get('/api/audit', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 300').all() })));
  app.get('/api/backups', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM backups ORDER BY id DESC').all() })));
  app.post('/api/backups', auth, adminOnly, wrap(async (req, res) => res.status(201).json(S.createBackup(db, ctxOf(req)))));
  app.post('/api/scheduler/run', auth, wrap(async (req, res) => res.json(await S.runScheduler(db, ctxOf(req)))));
  app.get('/api/scheduler', auth, wrap(async (req, res) => res.json({ items: db.prepare('SELECT * FROM scheduler_runs ORDER BY id DESC LIMIT 50').all() })));
  app.get('/api/users', auth, adminOnly, wrap(async (req, res) => res.json({ items: db.prepare('SELECT id, username, name, role, active, created_at, last_login_at FROM users ORDER BY id').all() })));
  app.post('/api/users', auth, adminOnly, wrap(async (req, res) => {
    const b = req.body || {};
    if (!b.username || String(b.password || '').length < 8) throw new HttpError('Usuário e senha (mín. 8) são obrigatórios.', 400);
    const info = db.prepare('INSERT INTO users (username, name, email, password_hash, role, active, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, 1, 1, ?)')
      .run(String(b.username).trim(), b.name || b.username, String(b.email || '').trim() || null, hashPassword(b.password), b.role === 'admin' ? 'admin' : 'operator', nowIso());
    S.audit(db, ctxOf(req), 'create', 'user', Number(info.lastInsertRowid), null, { username: b.username, role: b.role || 'operator' });
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  }));

  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ message: 'Rota não encontrada.' });
    next();
  });
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (res.headersSent) return;
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ message: 'JSON inválido.' });
    console.error(err);
    res.status(500).json({ message: 'Erro interno.' });
  });
  return app;
}

function start() {
  const db = openDb();
  seed(db);
  const app = createApp(db);
  const port = Number(process.env.PORT || 3050);
  const host = process.env.HOST || '127.0.0.1';
  const server = app.listen(port, host, () => console.log(`[rm-gestao] ouvindo em http://${host}:${port}`));
  const timer = setInterval(async () => {
    try {
      const last = db.prepare("SELECT * FROM scheduler_runs WHERE task = 'ciclo' ORDER BY id DESC LIMIT 1").get();
      if (!last || Date.now() - Date.parse(last.started_at) > 15 * 60 * 1000) await S.runScheduler(db, { user: null, method: 'scheduler', path: '/cron', ip: 'local' });
    } catch (err) { console.error('[rm-gestao] scheduler:', err.message); }
  }, 60 * 1000);
  timer.unref();
  return { server, db };
}

if (require.main === module) start();

module.exports = { createApp, start };
