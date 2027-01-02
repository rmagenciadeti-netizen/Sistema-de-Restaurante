'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { nowIso, tx } = require('./db');
const { seal, unseal } = require('./lib/crypto');
const { validateDoc, onlyDigits, formatCNPJ, formatCPF, formatCEP } = require('./lib/cnpj');
const { todayISO, addDays, competenceOf, dueDateFor, addMonthsCompetence, diffDays } = require('./lib/dates');
const { gerarBoleto, makePixCopiaECola } = require('./lib/boleto');
const { parseClientImport } = require('./lib/csv');
const { renderPdf } = require('./lib/pdf');
const { sendMail } = require('./lib/smtp');
const { fetchJson, HttpError } = require('./lib/http');
const { dbPath, docsDir, backupDir, ensureDir } = require('./config');

function getSetting(db, key, fallback = {}) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}

function setSetting(db, key, value) {
  const v = typeof value === 'string' ? value : JSON.stringify(value);
  db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(key, v, nowIso());
}

function audit(db, ctx, action, entity, entityId, before, after) {
  db.prepare(`INSERT INTO audit_log (user_id, username, method, path, action, entity, entity_id, before_json, after_json, ip, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(ctx?.user?.id ?? null, ctx?.user?.username ?? null, ctx?.method ?? null, ctx?.path ?? null, action, entity || null,
      entityId == null ? null : String(entityId), before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, ctx?.ip ?? null, nowIso());
}

function nextCounter(db, name) {
  const row = db.prepare('SELECT value FROM counters WHERE name = ?').get(name);
  if (!row) {
    db.prepare('INSERT INTO counters (name, value) VALUES (?, 1)').run(name);
    return 1;
  }
  const next = Number(row.value) + 1;
  db.prepare('UPDATE counters SET value = ? WHERE name = ?').run(next, name);
  return next;
}

function addHistory(db, clientId, type, description, refType = null, refId = null) {
  db.prepare('INSERT INTO client_history (client_id, type, description, ref_type, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(clientId, type, description, refType, refId == null ? null : String(refId), nowIso());
}

function money(n) {
  return `R$ ${Number(n || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

function valorExtenso(value) {
  const n = Number(value || 0);
  const reais = Math.floor(n);
  const cents = Math.round((n - reais) * 100);
  const uni = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
  const dez = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
  const cem = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
  const ate999 = (x) => {
    if (x === 0) return '';
    if (x === 100) return 'cem';
    const c = Math.floor(x / 100), r = x % 100;
    const parts = [];
    if (c) parts.push(cem[c]);
    if (r >= 20) parts.push(dez[Math.floor(r / 10)] + (r % 10 ? ` e ${uni[r % 10]}` : ''));
    else if (r > 0) parts.push(uni[r]);
    return parts.join(' e ');
  };
  const extenso = (x) => {
    if (x === 0) return 'zero';
    const parts = [];
    const mi = Math.floor(x / 1000000), mil = Math.floor((x % 1000000) / 1000), r = x % 1000;
    if (mi) parts.push(`${ate999(mi)} ${mi === 1 ? 'milhão' : 'milhões'}`);
    if (mil) parts.push(`${mil === 1 ? '' : `${ate999(mil)} `}mil`);
    if (r) parts.push(ate999(r));
    return parts.join(' e ');
  };
  let out = `${extenso(reais)} ${reais === 1 ? 'real' : 'reais'}`;
  if (cents) out += ` e ${extenso(cents)} ${cents === 1 ? 'centavo' : 'centavos'}`;
  return out;
}

function enderecoCompleto(c) {
  return [c.endereco, c.numero, c.complemento, c.bairro, c.cidade, c.estado, c.cep ? `CEP ${formatCEP(c.cep)}` : '']
    .filter(Boolean).join(', ');
}

function templateContext(db, client, extra = {}) {
  const empresa = getSetting(db, 'empresa', {});
  const docKind = validateDoc(client.cpf_cnpj);
  const doc = docKind.type === 'cpf' ? formatCPF(client.cpf_cnpj) : formatCNPJ(client.cpf_cnpj);
  return {
    'empresa.razao_social': empresa.razao_social || '', 'empresa.nome_fantasia': empresa.nome_fantasia || '',
    'empresa.cnpj': empresa.cnpj || '', 'empresa.endereco': empresa.endereco || '', 'empresa.cidade': empresa.cidade || '',
    'empresa.telefone': empresa.telefone || '', 'empresa.email': empresa.email || '', 'empresa.responsavel': empresa.responsavel || '',
    'cliente.razao_social': client.razao_social || '', 'cliente.nome_fantasia': client.nome_fantasia || '',
    'cliente.cpf_cnpj': doc || '', 'cliente.endereco_completo': enderecoCompleto(client),
    'cliente.responsavel': client.responsavel || client.razao_social || '', 'cliente.email': client.email || '',
    cidade: empresa.cidade || client.cidade || '', ...extra,
  };
}

function renderPlaceholders(text, values) {
  let out = String(text || '');
  for (const [k, v] of Object.entries(values)) {
    out = out.replaceAll(`{{${k}}}`, String(v ?? ''));
    out = out.replaceAll(`[${k.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}]`, String(v ?? ''));
  }
  return out;
}

function messageValues(db, client, extra = {}) {
  const empresa = getSetting(db, 'empresa', {});
  return {
    nome: client.nome_fantasia || client.razao_social || '',
    empresa: empresa.nome_fantasia || empresa.razao_social || 'RM Agência de TI',
    valor: extra.valorRaw != null ? money(extra.valorRaw) : '', competencia: extra.competencia || '',
    vencimento: extra.vencimento || '', dias: extra.dias != null ? String(extra.dias) : '',
    linha_digitavel: extra.linha_digitavel || '', boleto_numero: extra.boleto_numero || '', contrato: extra.contrato || '',
  };
}

function createClient(db, input, ctx) {
  const check = validateDoc(input.cpf_cnpj);
  if (!check.ok) throw new HttpError('CNPJ/CPF inválido.', 400);
  if (!input.razao_social || !String(input.razao_social).trim()) throw new HttpError('Razão social é obrigatória.', 400);
  const dup = db.prepare('SELECT id FROM clients WHERE cpf_cnpj = ?').get(check.digits);
  if (dup) throw new HttpError('CNPJ/CPF já cadastrado.', 409);
  const now = nowIso();
  const code = nextCounter(db, 'client_code');
  const fields = ['razao_social', 'nome_fantasia', 'ie', 'im', 'data_abertura', 'situacao_cadastral', 'cnae', 'atividade_economica',
    'natureza_juridica', 'endereco', 'numero', 'complemento', 'bairro', 'cidade', 'estado', 'cep', 'telefone', 'whatsapp', 'email',
    'email_financeiro', 'responsavel', 'observacoes', 'status', 'due_day', 'monthly_value', 'contratacao_date', 'cobranca_inicio',
    'periodicidade', 'condicoes_especiais', 'cnpj_consultado_em', 'cep_consultado_em'];
  const vals = fields.map((f) => {
    if (f === 'monthly_value') return Number(input[f] || 0);
    if (f === 'due_day') return input[f] ? Math.min(28, Math.max(1, Number(input[f]))) : null;
    if (f === 'status') return input[f] || 'active';
    if (f === 'periodicidade') return input[f] || 'mensal';
    if (f === 'cep') return input[f] ? onlyDigits(input[f]).slice(0, 8) : null;
    if (f === 'estado') return input[f] ? String(input[f]).toUpperCase().slice(0, 2) : null;
    return input[f] === '' || input[f] === undefined ? null : input[f];
  });
  const cols = ['code', 'doc_type', 'cpf_cnpj', ...fields, 'created_at', 'updated_at'];
  const sql = `INSERT INTO clients (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`;
  const info = db.prepare(sql).run(code, check.type, check.digits, ...vals, now, now);
  const id = Number(info.lastInsertRowid);
  const row = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
  addHistory(db, id, 'cadastro', 'Cliente cadastrado', 'client', id);
  audit(db, ctx, 'create', 'client', id, null, row);
  return row;
}

function updateClient(db, id, input, ctx) {
  const before = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
  if (!before) throw new HttpError('Cliente não encontrado.', 404);
  const fields = ['razao_social', 'nome_fantasia', 'ie', 'im', 'data_abertura', 'situacao_cadastral', 'cnae', 'atividade_economica',
    'natureza_juridica', 'endereco', 'numero', 'complemento', 'bairro', 'cidade', 'estado', 'cep', 'telefone', 'whatsapp', 'email',
    'email_financeiro', 'responsavel', 'observacoes', 'status', 'blocked', 'due_day', 'monthly_value', 'contratacao_date',
    'cobranca_inicio', 'periodicidade', 'condicoes_especiais', 'cnpj_consultado_em', 'cep_consultado_em'];
  const sets = [];
  const vals = [];
  for (const f of fields) {
    if (input[f] === undefined) continue;
    let v = input[f];
    if (f === 'monthly_value') v = Number(v || 0);
    else if (f === 'blocked') v = v ? 1 : 0;
    else if (f === 'due_day') v = v ? Math.min(28, Math.max(1, Number(v))) : null;
    else if (f === 'cep') v = v ? onlyDigits(v).slice(0, 8) : null;
    else if (f === 'estado') v = v ? String(v).toUpperCase().slice(0, 2) : null;
    else if (v === '') v = null;
    sets.push(`${f} = ?`);
    vals.push(v);
  }
  if (input.cpf_cnpj && onlyDigits(input.cpf_cnpj) !== before.cpf_cnpj) {
    const check = validateDoc(input.cpf_cnpj);
    if (!check.ok) throw new HttpError('CNPJ/CPF inválido.', 400);
    const dup = db.prepare('SELECT id FROM clients WHERE cpf_cnpj = ? AND id <> ?').get(check.digits, id);
    if (dup) throw new HttpError('CNPJ/CPF já cadastrado para outro cliente.', 409);
    sets.push('cpf_cnpj = ?', 'doc_type = ?'); vals.push(check.digits, check.type);
  }
  if (!sets.length) return before;
  sets.push('updated_at = ?'); vals.push(nowIso());
  db.prepare(`UPDATE clients SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  const after = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
  addHistory(db, id, 'atualizacao', 'Cadastro atualizado', 'client', id);
  audit(db, ctx, 'update', 'client', id, before, after);
  return after;
}

async function lookupCnpj(cnpj) {
  const d = onlyDigits(cnpj);
  if (!validateDoc(d).ok || validateDoc(d).type !== 'cnpj') throw new HttpError('CNPJ inválido.', 400);
  const res = await fetchJson(`https://brasilapi.com.br/api/cnpj/v1/${d}`);
  if (!res.ok) throw new HttpError(res.status === 404 ? 'CNPJ não encontrado na Receita.' : 'Falha ao consultar CNPJ.', 502);
  const b = res.body || {};
  return {
    cpf_cnpj: d, razao_social: b.razao_social || b.nome_fantasia || '', nome_fantasia: b.nome_fantasia || '',
    situacao_cadastral: b.descricao_situacao_cadastral || '', data_abertura: b.data_inicio_atividade || null,
    cnae: b.cnae_fiscal ? `${b.cnae_fiscal} — ${b.cnae_fiscal_descricao || ''}` : null,
    natureza_juridica: b.natureza_juridica || null,
    endereco: b.logradouro || null, numero: b.numero || null, complemento: b.complemento || null,
    bairro: b.bairro || null, cidade: b.municipio || null, estado: b.uf || null,
    cep: onlyDigits(b.cep || '').slice(0, 8) || null, telefone: b.ddd_telefone_1 ? String(b.ddd_telefone_1) : null,
    email: b.email || null, cnpj_consultado_em: nowIso(),
  };
}

async function lookupCep(cep) {
  const d = onlyDigits(cep);
  if (d.length !== 8) throw new HttpError('CEP inválido.', 400);
  const res = await fetchJson(`https://brasilapi.com.br/api/cep/v1/${d}`);
  if (!res.ok) throw new HttpError(res.status === 404 ? 'CEP não encontrado.' : 'Falha ao consultar CEP.', 502);
  const b = res.body || {};
  return { endereco: b.street || '', bairro: b.neighborhood || '', cidade: b.city || '', estado: b.state || '', cep: d, cep_consultado_em: nowIso() };
}

function importClients(db, text, filename) {
  const existing = new Set(db.prepare('SELECT cpf_cnpj FROM clients').all().map((r) => r.cpf_cnpj));
  const parsed = parseClientImport(text, existing);
  const info = db.prepare('INSERT INTO import_batches (filename, headers_json, rows_json, summary_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(filename || 'import.csv', JSON.stringify(parsed.headers), JSON.stringify(parsed.records), JSON.stringify(parsed.summary), 'preview', nowIso());
  return { id: Number(info.lastInsertRowid), ...parsed };
}

function confirmImport(db, batchId, ctx) {
  const batch = db.prepare('SELECT * FROM import_batches WHERE id = ?').get(batchId);
  if (!batch) throw new HttpError('Lote de importação não encontrado.', 404);
  if (batch.status !== 'preview') throw new HttpError('Lote já processado.', 409);
  const rows = JSON.parse(batch.rows_json);
  const created = [];
  const skipped = [];
  tx(db, () => {
    for (const r of rows) {
      if (!r.valid) { skipped.push({ row: r.row, reason: 'linha inválida' }); continue; }
      if (db.prepare('SELECT id FROM clients WHERE cpf_cnpj = ?').get(r.data.cpf_cnpj)) {
        skipped.push({ row: r.row, reason: 'duplicado' }); continue;
      }
      created.push(createClient(db, r.data, ctx).id);
    }
    db.prepare("UPDATE import_batches SET status = 'confirmed', confirmed_at = ?, created_by = ? WHERE id = ?").run(nowIso(), ctx?.user?.id ?? null, batchId);
  });
  return { batch_id: batchId, created: created.length, skipped: skipped.length, skipped_detail: skipped };
}

function generateContract(db, input, ctx) {
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(input.client_id));
  if (!client) throw new HttpError('Cliente não encontrado.', 404);
  const tpl = input.template_id ? db.prepare('SELECT * FROM contract_templates WHERE id = ?').get(Number(input.template_id)) : null;
  if (!tpl) throw new HttpError('Modelo de contrato não encontrado.', 404);
  const start = input.start_date || todayISO();
  const months = Math.max(1, Number(input.months || 12));
  const end = input.end_date || (() => {
    const d = new Date(`${start}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months); d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  })();
  let modules = [];
  if (Array.isArray(input.modules) && input.modules.length) modules = input.modules;
  else if (typeof input.modules_json === 'string') { try { modules = JSON.parse(input.modules_json); } catch { modules = []; } }
  else modules = db.prepare('SELECT m.name, cm.monthly_value FROM client_modules cm JOIN modules m ON m.id = cm.module_id WHERE cm.client_id = ? AND cm.active = 1').all(client.id);
  const modulesText = modules.length
    ? modules.map((m) => `- ${m.name || m.module_name || m}${m.monthly_value ? ` — ${money(m.monthly_value)}/mês` : ''}`).join('\n')
    : '- Conforme condições comerciais acordadas.';
  const monthly = Number(input.monthly_value != null ? input.monthly_value : (client.monthly_value || 0));
  const dueDay = Number(input.due_day || client.due_day || getSetting(db, 'operacao', {}).dia_vencimento || 10);
  const clauseIds = Array.isArray(input.clause_ids) ? input.clause_ids.map(Number) : [];
  const clauses = clauseIds.length
    ? db.prepare(`SELECT title, body FROM clauses WHERE id IN (${clauseIds.map(() => '?').join(',')}) ORDER BY id`).all(...clauseIds).map((c) => c.body).join('\n\n')
    : '';
  const number = `CT-${new Date().getFullYear()}-${String(nextCounter(db, 'contract_number')).padStart(4, '0')}`;
  const values = templateContext(db, client, {
    'contrato.numero': number, modulos: modulesText, valor_mensal: money(monthly), valor_mensal_extenso: valorExtenso(monthly),
    dia_vencimento: String(dueDay), prazo: String(months), data_inicio: start, data_fim: end,
    condicoes_especiais: client.condicoes_especiais ? `Condições especiais: ${client.condicoes_especiais}` : '',
    clausulas: clauses, data_assinatura: todayISO(),
  });
  const title = renderPlaceholders(tpl.title, values);
  const content = renderPlaceholders(tpl.body, values);
  const now = nowIso();
  const snapshot = JSON.stringify({ client, contract: { number, title, content, monthly_value: monthly, due_day: dueDay, start_date: start, end_date: end, modules }, generated_at: now });
  const info = db.prepare(`INSERT INTO contracts (number, client_id, template_id, title, content, modules_json, monthly_value, due_day, start_date, end_date, version, status, snapshot_json, user_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', ?, ?, ?, ?)`)
    .run(number, client.id, tpl.id, title, content, JSON.stringify(modules), monthly, dueDay, start, end, snapshot, ctx?.user?.id ?? null, now, now);
  const id = Number(info.lastInsertRowid);
  db.prepare('INSERT INTO contract_versions (contract_id, version, snapshot_json, note, user_id, created_at) VALUES (?, 1, ?, ?, ?, ?)')
    .run(id, snapshot, 'Versão gerada', ctx?.user?.id ?? null, now);
  if (monthly > 0 && !client.monthly_value) db.prepare('UPDATE clients SET monthly_value = ?, due_day = ?, updated_at = ? WHERE id = ?').run(monthly, dueDay, now, client.id);
  addHistory(db, client.id, 'contrato', `Contrato ${number} gerado`, 'contract', id);
  audit(db, ctx, 'create', 'contract', id, null, { number, client_id: client.id, monthly_value: monthly });
  return db.prepare('SELECT * FROM contracts WHERE id = ?').get(id);
}

function contractPdf(db, id) {
  const c = db.prepare('SELECT * FROM contracts WHERE id = ?').get(id);
  if (!c) throw new HttpError('Contrato não encontrado.', 404);
  const blocks = [{ text: c.title, size: 14, bold: true }, { text: '' }];
  for (const line of String(c.content).split('\n')) blocks.push({ text: line, size: 10 });
  blocks.push({ text: '' }, { text: `Emitido em ${new Date().toLocaleString('pt-BR')} — ${c.number}`, size: 8 });
  return renderPdf(blocks, { title: c.number });
}

function generateFees(db, competence, ctx) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(competence || ''))) throw new HttpError('Competência inválida (use AAAA-MM).', 400);
  const oper = getSetting(db, 'operacao', {});
  const clients = db.prepare("SELECT * FROM clients WHERE status = 'active' AND blocked = 0").all();
  const created = [];
  tx(db, () => {
    for (const client of clients) {
      const contract = db.prepare("SELECT * FROM contracts WHERE client_id = ? AND status = 'active' AND archived = 0 ORDER BY id DESC").get(client.id);
      const base = contract ? Number(contract.monthly_value) : Number(client.monthly_value || 0);
      if (!(base > 0)) continue;
      if (client.cobranca_inicio && competence < competenceOf(client.cobranca_inicio)) continue;
      if (contract && contract.start_date && competence < competenceOf(contract.start_date)) continue;
      if (contract && contract.end_date && competence > competenceOf(contract.end_date)) continue;
      if (db.prepare('SELECT id FROM fees WHERE client_id = ? AND competence = ?').get(client.id, competence)) continue;
      const dueDay = Number(contract?.due_day || client.due_day || oper.dia_vencimento || 10);
      const dueDate = dueDateFor(competence, dueDay);
      const info = db.prepare(`INSERT INTO fees (client_id, contract_id, competence, amount, total, due_date, status, source, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`)
        .run(client.id, contract?.id ?? null, competence, base, base, dueDate, contract ? 'contract' : 'manual', nowIso(), nowIso());
      created.push(Number(info.lastInsertRowid));
      addHistory(db, client.id, 'mensalidade', `Mensalidade ${competence} gerada — ${money(base)}`, 'fee', info.lastInsertRowid);
    }
  });
  if (created.length) audit(db, ctx, 'generate', 'fee', competence, null, { created: created.length });
  return { competence, created: created.length, ids: created };
}

function applyAdjustment(db, input, ctx) {
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(input.client_id));
  if (!client) throw new HttpError('Cliente não encontrado.', 404);
  const contract = db.prepare("SELECT * FROM contracts WHERE client_id = ? AND status = 'active' AND archived = 0 ORDER BY id DESC").get(client.id);
  const oldValue = Number(contract ? contract.monthly_value : client.monthly_value || 0);
  if (!(oldValue > 0)) throw new HttpError('Cliente sem valor mensal definido.', 400);
  const percent = input.percent != null ? Number(input.percent) : null;
  const fixed = input.fixed_amount != null ? Number(input.fixed_amount) : null;
  const newValue = Number((percent != null ? oldValue * (1 + percent / 100) : oldValue + (fixed || 0)).toFixed(2));
  if (!(newValue > 0)) throw new HttpError('Novo valor inválido.', 400);
  const now = nowIso();
  const info = db.prepare(`INSERT INTO fee_adjustments (client_id, contract_id, old_value, new_value, percent, fixed_amount, index_name, effective_date, status, note, user_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'applied', ?, ?, ?)`)
    .run(client.id, contract?.id ?? null, oldValue, newValue, percent, fixed, input.index_name || null, input.effective_date || todayISO(), input.note || null, ctx?.user?.id ?? null, now);
  db.prepare('UPDATE clients SET monthly_value = ?, updated_at = ? WHERE id = ?').run(newValue, now, client.id);
  if (contract) db.prepare('UPDATE contracts SET monthly_value = ?, updated_at = ? WHERE id = ?').run(newValue, now, contract.id);
  const adj = db.prepare('SELECT * FROM fee_adjustments WHERE id = ?').get(Number(info.lastInsertRowid));
  addHistory(db, client.id, 'reajuste', `Reajuste ${money(oldValue)} → ${money(newValue)}`, 'adjustment', adj.id);
  audit(db, ctx, 'adjust', 'client', client.id, { monthly_value: oldValue }, adj);
  return adj;
}

function issueBoleto(db, id, ctx) {
  const b = db.prepare(`SELECT b.*, bk.code AS bank_code, bk.name AS bank_name, c.razao_social, c.cpf_cnpj
    FROM boletos b LEFT JOIN banks bk ON bk.id = b.bank_id LEFT JOIN clients c ON c.id = b.client_id WHERE b.id = ?`).get(id);
  if (!b) throw new HttpError('Boleto não encontrado.', 404);
  if (!['pending_issue', 'issued'].includes(b.status)) throw new HttpError('Boleto não pode ser emitido neste status.', 409);
  const dir = ensureDir(docsDir());
  const pix = getSetting(db, 'botao_pix', {}).chave_pix;
  const empresa = getSetting(db, 'empresa', {});
  const pixCode = pix ? makePixCopiaECola({ key: pix, name: empresa.nome_fantasia, city: empresa.cidade, amount: b.amount, txid: b.nosso_numero }) : null;
  const filename = `boleto-${b.id}-${b.nosso_numero}.pdf`;
  const blocks = [
    { text: `Boleto Bancário — ${b.bank_name || 'Banco'}`, size: 14, bold: true },
    { text: `Sacado: ${b.razao_social || ''} (${formatCNPJ(b.cpf_cnpj || '')})`, size: 10 },
    { text: `Nosso número: ${b.nosso_numero}`, size: 10 },
    { text: `Vencimento: ${b.due_date}   Valor: ${money(b.amount)}`, size: 10 },
    { text: `Linha digitável: ${b.linha_digitavel}`, size: 9 },
    { text: `Código de barras: ${b.codigo_barras}`, size: 8 },
    ...(b.description ? [{ text: b.description, size: 9 }] : []),
    ...(pixCode ? [{ text: `PIX Copia e Cola: ${pixCode}`, size: 7 }] : []),
  ];
  fs.writeFileSync(path.join(dir, filename), renderPdf(blocks, { title: `Boleto ${b.id}` }));
  db.prepare("UPDATE boletos SET status = 'issued', issued_at = COALESCE(issued_at, ?), pdf_path = ?, pix_code = ?, updated_at = ? WHERE id = ?")
    .run(nowIso(), filename, pixCode, nowIso(), id);
  audit(db, ctx, 'issue', 'boleto', id, null, { filename });
  return db.prepare('SELECT * FROM boletos WHERE id = ?').get(id);
}

function createBoleto(db, input, ctx) {
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(input.client_id));
  if (!client) throw new HttpError('Cliente não encontrado.', 404);
  let amount = Number(input.amount || 0), dueDate = input.due_date, fee = null;
  let competence = input.competence || null, description = input.description || null;
  if (input.fee_id) {
    fee = db.prepare('SELECT * FROM fees WHERE id = ?').get(Number(input.fee_id));
    if (!fee) throw new HttpError('Mensalidade não encontrada.', 404);
    if (!amount) amount = Number(fee.total);
    dueDate = dueDate || fee.due_date;
    competence = competence || fee.competence;
    description = description || `Mensalidade ${fee.competence}`;
  }
  if (!(amount > 0)) throw new HttpError('Valor do boleto inválido.', 400);
  if (!dueDate) dueDate = addDays(todayISO(), 5);
  const bank = input.bank_id
    ? db.prepare('SELECT * FROM banks WHERE id = ?').get(Number(input.bank_id))
    : db.prepare('SELECT * FROM banks WHERE enabled = 1 ORDER BY priority LIMIT 1').get();
  if (!bank) throw new HttpError('Nenhum banco cadastrado.', 400);
  const bankCode = { cora: '112', inter: '077', sicoob: '756', sicredi: '748' }[bank.code] || onlyDigits(bank.code).padStart(3, '0').slice(-3) || '999';
  const seq = nextCounter(db, `boleto_seq_${bank.code}`);
  const generated = gerarBoleto({ bankCode, sequential: seq, amount, dueDate });
  const now = nowIso();
  const info = db.prepare(`INSERT INTO boletos (bank_id, client_id, fee_id, nosso_numero, linha_digitavel, codigo_barras, amount, due_date, competence, description, status, installments, installment_no, installment_total, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_issue', ?, ?, ?, ?, ?)`)
    .run(bank.id, client.id, fee?.id ?? null, generated.nossoNumero, generated.linhaDigitavel, generated.codigoBarras, amount, dueDate, competence, description,
      Number(input.installments || 1), Number(input.installment_no || 1), Number(input.installment_total || 1), now, now);
  const id = Number(info.lastInsertRowid);
  addHistory(db, client.id, 'boleto', `Boleto gerado ${dueDate} — ${money(amount)}`, 'boleto', id);
  audit(db, ctx, 'create', 'boleto', id, null, { amount, dueDate, bank: bank.code });
  return db.prepare('SELECT * FROM boletos WHERE id = ?').get(id);
}

function payBoleto(db, id, input, ctx, source = 'manual') {
  const b = db.prepare('SELECT * FROM boletos WHERE id = ?').get(id);
  if (!b) throw new HttpError('Boleto não encontrado.', 404);
  if (b.status === 'paid') return b;
  if (b.status === 'cancelled') throw new HttpError('Boleto cancelado.', 409);
  const paidAmount = input.paid_amount != null ? Number(input.paid_amount) : Number(b.amount);
  const now = nowIso();
  tx(db, () => {
    db.prepare("UPDATE boletos SET status = 'paid', paid_at = ?, paid_amount = ?, paid_source = ?, updated_at = ? WHERE id = ?").run(now, paidAmount, source, now, id);
    if (b.fee_id) db.prepare("UPDATE fees SET status = 'paid', paid_at = ?, paid_amount = ?, paid_method = ?, updated_at = ? WHERE id = ?").run(now, paidAmount, source, now, b.fee_id);
    addHistory(db, b.client_id, 'pagamento', `Pagamento confirmado — ${money(paidAmount)} (${source})`, 'boleto', id);
  });
  audit(db, ctx, 'pay', 'boleto', id, { status: b.status }, { status: 'paid', paid_amount: paidAmount, source });
  return db.prepare('SELECT * FROM boletos WHERE id = ?').get(id);
}

function createNegotiation(db, input, ctx) {
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(input.client_id));
  if (!client) throw new HttpError('Cliente não encontrado.', 404);
  const feeIds = Array.isArray(input.fee_ids) ? input.fee_ids.map(Number) : [];
  if (!feeIds.length) throw new HttpError('Selecione mensalidades em aberto.', 400);
  const fees = db.prepare(`SELECT * FROM fees WHERE id IN (${feeIds.map(() => '?').join(',')}) AND client_id = ?`).all(...feeIds, client.id);
  if (fees.length !== feeIds.length) throw new HttpError('Mensalidade inválida para o cliente.', 400);
  const original = fees.reduce((s, f) => s + Number(f.total), 0);
  const discount = Number(input.discount || 0);
  const installments = Math.max(1, Number(input.installments || 1));
  const total = Number((original - discount).toFixed(2));
  if (!(total > 0)) throw new HttpError('Total da negociação inválido.', 400);
  const firstDue = input.first_due_date || todayISO();
  const now = nowIso();
  let negotiationId;
  const boletos = [];
  tx(db, () => {
    const info = db.prepare(`INSERT INTO negotiations (client_id, fee_ids_json, original_total, total, discount, installments, first_due_date, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`).run(client.id, JSON.stringify(feeIds), original, total, discount, installments, firstDue, now, now);
    negotiationId = Number(info.lastInsertRowid);
    for (const f of fees) db.prepare("UPDATE fees SET status = 'negotiated', updated_at = ? WHERE id = ?").run(now, f.id);
    const cents = Math.round(total * 100);
    const base = Math.floor(cents / installments);
    let rest = cents - base * installments;
    for (let i = 0; i < installments; i += 1) {
      const value = (base + (rest > 0 ? 1 : 0)) / 100; if (rest > 0) rest -= 1;
      const competence = addMonthsCompetence(competenceOf(firstDue), i);
      const due = i === 0 ? firstDue : dueDateFor(competence, Number(firstDue.slice(8, 10)));
      const b = createBoleto(db, { client_id: client.id, amount: value, due_date: due, competence, description: `Negociação #${negotiationId} — parcela ${i + 1}/${installments}`, bank_id: input.bank_id, installments, installment_no: i + 1, installment_total: installments }, ctx);
      db.prepare('UPDATE boletos SET negotiation_id = ? WHERE id = ?').run(negotiationId, b.id);
      boletos.push(b.id);
    }
    addHistory(db, client.id, 'negociacao', `Negociação #${negotiationId}: ${installments}x — ${money(total)}`, 'negotiation', negotiationId);
  });
  audit(db, ctx, 'create', 'negotiation', negotiationId, null, { total, installments });
  return { negotiation: db.prepare('SELECT * FROM negotiations WHERE id = ?').get(negotiationId), boleto_ids: boletos };
}

function enqueueMessage(db, { client_id, boleto_id, fee_id, template_key, channel, recipient, subject, body, attach_document, scheduled_at, dedupe_key, origin }, ctx) {
  if (dedupe_key) {
    const existing = db.prepare('SELECT id FROM message_queue WHERE dedupe_key = ?').get(dedupe_key);
    if (existing) return { id: existing.id, duplicate: true };
  }
  const client = client_id ? db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(client_id)) : null;
  const fee = fee_id ? db.prepare('SELECT * FROM fees WHERE id = ?').get(Number(fee_id)) : null;
  const boleto = boleto_id ? db.prepare('SELECT * FROM boletos WHERE id = ?').get(Number(boleto_id)) : null;
  const tpl = template_key ? db.prepare('SELECT * FROM message_templates WHERE key = ?').get(template_key) : null;
  const ch = channel || tpl?.channel || 'whatsapp';
  const values = messageValues(db, client || {}, {
    valorRaw: boleto?.amount ?? fee?.total ?? 0, competencia: fee?.competence || boleto?.competence || '',
    vencimento: boleto?.due_date || fee?.due_date || '',
    dias: (boleto?.due_date || fee?.due_date) ? Math.max(0, diffDays(todayISO(), boleto?.due_date || fee?.due_date)) : null,
    linha_digitavel: boleto?.linha_digitavel || '', boleto_numero: boleto?.nosso_numero || '', contrato: '',
  });
  const text = body || renderPlaceholders(tpl?.body || '', values);
  const subj = subject || (tpl?.subject ? renderPlaceholders(tpl.subject, values) : null);
  const to = recipient || (ch === 'email' ? (client?.email_financeiro || client?.email) : (client?.whatsapp || client?.telefone));
  if (!to) throw new HttpError('Destinatário não informado e cliente sem contato.', 400);
  const info = db.prepare(`INSERT INTO message_queue (client_id, boleto_id, fee_id, template_key, channel, recipient, subject, body, attach_document, status, scheduled_at, dedupe_key, origin, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?)`)
    .run(client?.id ?? null, boleto?.id ?? null, fee?.id ?? null, template_key || null, ch, to, subj, text, attach_document ? 1 : 0, scheduled_at || nowIso(), dedupe_key || null, origin || 'manual', ctx?.user?.id ?? null, nowIso());
  audit(db, ctx, 'enqueue', 'message', Number(info.lastInsertRowid), null, { channel: ch, recipient: to });
  return { id: Number(info.lastInsertRowid), duplicate: false };
}

async function processQueue(db, ctx, limit = 50) {
  const now = nowIso();
  const rows = db.prepare("SELECT * FROM message_queue WHERE status = 'queued' AND (scheduled_at IS NULL OR scheduled_at <= ?) ORDER BY id LIMIT ?").all(now, limit);
  const wa = getSetting(db, 'whatsapp', {});
  const smtp = getSetting(db, 'smtp', {});
  const results = [];
  for (const msg of rows) {
    let ok = false, status = 'failed', error = null, ref = null;
    try {
      if (msg.channel === 'whatsapp') {
        if (!wa.base_url) { status = 'awaiting_config'; error = 'WhatsApp não configurado (URL do gerenciador ausente).'; }
        else {
          const headers = { 'content-type': 'application/json' };
          if (wa.token) headers.authorization = `Bearer ${wa.token}`;
          const res = await fetchJson(`${String(wa.base_url).replace(/\/$/, '')}/api/v1/messages/send`, {
            method: 'POST', headers, body: JSON.stringify({ session: wa.session || 'rm-gestao', to: msg.recipient, text: msg.body }),
          });
          if (res.ok) { ok = true; status = 'sent'; ref = res.body?.id || res.body?.messageId || null; }
          else error = `WhatsApp respondeu HTTP ${res.status}`;
        }
      } else if (msg.channel === 'email') {
        if (!smtp.host || !smtp.from) { status = 'awaiting_config'; error = 'SMTP não configurado.'; }
        else {
          const sealedPass = smtp.password_enc ? unseal(smtp.password_enc) : null;
          await sendMail({ host: smtp.host, port: Number(smtp.port || 587), secure: !!smtp.secure, user: smtp.user || undefined, pass: sealedPass || undefined, from: smtp.from, to: msg.recipient, subject: msg.subject || '(sem assunto)', text: msg.body });
          ok = true; status = 'sent';
        }
      } else error = 'Canal desconhecido.';
    } catch (err) { error = err.message; }
    const attempts = Number(msg.attempts || 0) + 1;
    if (!ok && status === 'failed' && attempts < Number(msg.max_attempts || 3)) status = 'queued';
    db.prepare('UPDATE message_queue SET status = ?, attempts = ?, last_attempt_at = ?, sent_at = ?, error = ?, provider_ref = ? WHERE id = ?')
      .run(status, attempts, nowIso(), ok ? nowIso() : null, error, ref, msg.id);
    db.prepare('INSERT INTO send_logs (queue_id, channel, recipient, status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(msg.id, msg.channel, msg.recipient, status, error || 'enviado', nowIso());
    results.push({ id: msg.id, status, error });
  }
  return results;
}

function queueChargeRules(db, competence, ctx) {
  const rules = db.prepare('SELECT * FROM charge_rules WHERE enabled = 1 ORDER BY id').all();
  const today = todayISO();
  const fees = db.prepare("SELECT * FROM fees WHERE competence = ? AND status IN ('open','overdue')").all(competence);
  let queued = 0, skipped = 0;
  for (const fee of fees) {
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(fee.client_id);
    if (!client || client.blocked) continue;
    const boleto = db.prepare('SELECT * FROM boletos WHERE fee_id = ? ORDER BY id DESC').get(fee.id);
    for (const rule of rules) {
      if (addDays(fee.due_date, Number(rule.offset_days || 0)) !== today) continue;
      try {
        const r = enqueueMessage(db, { client_id: client.id, fee_id: fee.id, boleto_id: boleto?.id, template_key: rule.template_key, channel: rule.channel, dedupe_key: `${rule.id}:${fee.id}`, origin: 'scheduler' }, ctx);
        if (r.duplicate) skipped += 1; else queued += 1;
      } catch { skipped += 1; }
    }
  }
  return { queued, skipped, rules: rules.length, fees: fees.length };
}

function expireContracts(db) {
  const info = db.prepare("UPDATE contracts SET status = 'ended', updated_at = ? WHERE status = 'active' AND end_date IS NOT NULL AND end_date < ? AND archived = 0").run(nowIso(), todayISO());
  return Number(info.changes || 0);
}

async function runScheduler(db, ctx) {
  const info = db.prepare('INSERT INTO scheduler_runs (task, started_at) VALUES (?, ?)').run('ciclo', nowIso());
  let ok = false, detail = '';
  try {
    const competence = competenceOf(todayISO());
    const fees = generateFees(db, competence, ctx);
    const charges = queueChargeRules(db, competence, ctx);
    const sent = await processQueue(db, ctx, 30);
    const expired = expireContracts(db);
    detail = JSON.stringify({ fees_created: fees.created, charges, messages: sent.length, expired });
    ok = true;
  } catch (err) { detail = err.message; }
  db.prepare('UPDATE scheduler_runs SET finished_at = ?, ok = ?, detail = ? WHERE id = ?').run(nowIso(), ok ? 1 : 0, detail, Number(info.lastInsertRowid));
  return { ok, detail };
}

function createBackup(db, ctx) {
  const dir = ensureDir(backupDir());
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `rm-gestao-${stamp}.sqlite`;
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  fs.copyFileSync(dbPath(), path.join(dir, filename));
  const stat = fs.statSync(path.join(dir, filename));
  const info = db.prepare('INSERT INTO backups (filename, size_bytes, ok, message, created_at) VALUES (?, ?, 1, ?, ?)').run(filename, stat.size, 'Backup local concluído', nowIso());
  const keep = Math.max(1, Number(getSetting(db, 'operacao', {}).backup_manter || 10));
  for (const old of db.prepare('SELECT * FROM backups ORDER BY id DESC').all().slice(keep)) { try { fs.unlinkSync(path.join(dir, old.filename)); } catch {} }
  audit(db, ctx, 'backup', 'backup', Number(info.lastInsertRowid), null, { filename, size: stat.size });
  return db.prepare('SELECT * FROM backups WHERE id = ?').get(Number(info.lastInsertRowid));
}

function bankPublic(row) {
  const { config_enc, ...rest } = row;
  return { ...rest, has_config: !!config_enc || !!row.has_config };
}

async function testBank(db, id, ctx) {
  const b = db.prepare('SELECT * FROM banks WHERE id = ?').get(id);
  if (!b) throw new HttpError('Banco não encontrado.', 404);
  const config = unseal(b.config_enc);
  if (!b.base_url || !config || !(config.client_id || config.token)) {
    db.prepare("UPDATE banks SET status = 'nao_configurado', last_check_at = ?, last_error = ?, updated_at = ? WHERE id = ?").run(nowIso(), 'Credenciais não configuradas', nowIso(), id);
    db.prepare('INSERT INTO bank_logs (bank_id, operation, ok, message, created_at) VALUES (?, ?, 0, ?, ?)').run(id, 'teste_conexao', 'Credenciais não configuradas', nowIso());
    return { ok: false, configured: false, status: 'nao_configurado', message: 'Banco sem credenciais configuradas. Configure para testar.' };
  }
  try {
    const headers = { accept: 'application/json' };
    if (config.token) headers.authorization = `Bearer ${config.token}`;
    const res = await fetchJson(b.base_url, { headers, timeoutMs: 8000 });
    const ok = res.status < 500;
    const message = `Banco respondeu HTTP ${res.status}`;
    db.prepare('UPDATE banks SET status = ?, last_connection_at = ?, last_check_at = ?, last_error = ?, updated_at = ? WHERE id = ?')
      .run(ok ? 'conectado' : 'erro', ok ? nowIso() : null, nowIso(), ok ? null : message, nowIso(), id);
    db.prepare('INSERT INTO bank_logs (bank_id, operation, ok, message, created_at) VALUES (?, ?, ?, ?, ?)').run(id, 'teste_conexao', ok ? 1 : 0, message, nowIso());
    return { ok, configured: true, status: ok ? 'conectado' : 'erro', message };
  } catch (err) {
    db.prepare("UPDATE banks SET status = 'erro', last_check_at = ?, last_error = ?, updated_at = ? WHERE id = ?").run(nowIso(), err.message, nowIso(), id);
    db.prepare('INSERT INTO bank_logs (bank_id, operation, ok, message, created_at) VALUES (?, ?, 0, ?, ?)').run(id, 'teste_conexao', err.message, nowIso());
    return { ok: false, configured: true, status: 'erro', message: err.message };
  }
}

function saveBank(db, id, input, ctx) {
  const before = db.prepare('SELECT * FROM banks WHERE id = ?').get(id);
  if (!before) throw new HttpError('Banco não encontrado.', 404);
  const sets = ['base_url = ?', 'enabled = ?', 'environment = ?', 'notes = ?', 'updated_at = ?'];
  const vals = [input.base_url ?? before.base_url, input.enabled != null ? (input.enabled ? 1 : 0) : before.enabled,
    input.environment || before.environment, input.notes ?? before.notes, nowIso()];
  if (input.config && typeof input.config === 'object') { sets.push('config_enc = ?', 'has_config = 1'); vals.push(seal(input.config)); }
  db.prepare(`UPDATE banks SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  const after = db.prepare('SELECT * FROM banks WHERE id = ?').get(id);
  audit(db, ctx, 'update', 'bank', id, bankPublic(before), bankPublic(after));
  return bankPublic(after);
}

function dashboard(db, query = {}) {
  const competence = query.competence || competenceOf(todayISO());
  db.prepare("UPDATE fees SET status = 'overdue', updated_at = ? WHERE status = 'open' AND due_date < ?").run(nowIso(), todayISO());
  const fees = db.prepare(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_count,
      SUM(CASE WHEN status = 'overdue' THEN 1 ELSE 0 END) AS overdue_count,
      SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS paid_count,
      COALESCE(SUM(CASE WHEN status IN ('open','overdue') THEN total ELSE 0 END), 0) AS open_amount,
      COALESCE(SUM(CASE WHEN status = 'paid' THEN COALESCE(paid_amount, total) ELSE 0 END), 0) AS paid_amount
    FROM fees WHERE competence = ?`).get(competence);
  const boletos = db.prepare(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS paid,
      SUM(CASE WHEN status = 'pending_issue' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN status = 'issued' THEN 1 ELSE 0 END) AS issued,
      SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled FROM boletos`).get();
  const payable = db.prepare("SELECT COALESCE(SUM(amount),0) AS total, COALESCE(SUM(CASE WHEN status = 'paid' THEN COALESCE(paid_amount, amount) ELSE 0 END),0) AS paid FROM payables").get();
  const withdrawals = db.prepare('SELECT COALESCE(SUM(amount),0) AS total FROM withdrawals').get();
  const received = Number(fees.paid_amount || 0);
  return {
    competence, clients_total: db.prepare('SELECT COUNT(*) AS n FROM clients').get().n,
    clients_active: db.prepare("SELECT COUNT(*) AS n FROM clients WHERE status = 'active' AND blocked = 0").get().n,
    fees: { total: fees.total || 0, open: fees.open_count || 0, overdue: fees.overdue_count || 0, paid: fees.paid_count || 0, open_amount: Number(fees.open_amount || 0), paid_amount: Number(fees.paid_amount || 0) },
    boletos: { total: boletos.total || 0, paid: boletos.paid || 0, pending_issue: boletos.pending || 0, issued: boletos.issued || 0, cancelled: boletos.cancelled || 0 },
    payables_total: Number(payable.total || 0), payables_paid: Number(payable.paid || 0), withdrawals_total: Number(withdrawals.total || 0),
    result: Number((received - Number(payable.paid || 0) - Number(withdrawals.total || 0)).toFixed(2)),
    monthly: db.prepare("SELECT competence, COALESCE(SUM(CASE WHEN status = 'paid' THEN COALESCE(paid_amount, total) ELSE 0 END),0) AS received, COALESCE(SUM(CASE WHEN status IN ('open','overdue') THEN total ELSE 0 END),0) AS open FROM fees GROUP BY competence ORDER BY competence DESC LIMIT 12").all(),
    overdue: db.prepare("SELECT f.id, f.competence, f.total, f.due_date, c.razao_social, c.id AS client_id FROM fees f JOIN clients c ON c.id = f.client_id WHERE f.status = 'overdue' ORDER BY f.due_date LIMIT 20").all(),
  };
}

function buildReport(db, type, query = {}) {
  const competence = query.competence || competenceOf(todayISO());
  if (type === 'receita_cliente') {
    return { title: 'Receita por cliente', headers: ['Cliente', 'Competência', 'Total', 'Recebido', 'Status'],
      rows: db.prepare('SELECT c.razao_social, f.competence, f.status, f.total, COALESCE(f.paid_amount, 0) AS paid_amount FROM fees f JOIN clients c ON c.id = f.client_id WHERE f.competence = ? ORDER BY c.razao_social').all(competence)
        .map((r) => [r.razao_social, r.competence, r.total.toFixed(2), r.paid_amount.toFixed(2), r.status]) };
  }
  if (type === 'receita_banco') {
    return { title: 'Receita por banco', headers: ['Banco', 'Boletos pagos', 'Total recebido'],
      rows: db.prepare("SELECT COALESCE(bk.name, 'Sem banco') AS banco, COUNT(b.id) AS n, COALESCE(SUM(b.paid_amount),0) AS total FROM boletos b LEFT JOIN banks bk ON bk.id = b.bank_id WHERE b.status = 'paid' GROUP BY bk.id ORDER BY total DESC").all()
        .map((r) => [r.banco, r.n, Number(r.total).toFixed(2)]) };
  }
  if (type === 'inadimplencia') {
    return { title: 'Inadimplência (aging)', headers: ['Cliente', 'Competência', 'Vencimento', 'Dias em atraso', 'Valor'],
      rows: db.prepare("SELECT c.razao_social, f.competence, f.due_date, f.total FROM fees f JOIN clients c ON c.id = f.client_id WHERE f.status = 'overdue' ORDER BY f.due_date").all()
        .map((r) => [r.razao_social, r.competence, r.due_date, String(Math.max(0, diffDays(todayISO(), r.due_date))), Number(r.total).toFixed(2)]) };
  }
  if (type === 'financeiro') {
    return { title: 'Resultado financeiro', headers: ['Tipo', 'Descrição', 'Data', 'Valor'],
      rows: [
        ...db.prepare("SELECT 'Recebimento' AS tipo, COALESCE(description, 'Boleto pago') AS descricao, substr(paid_at,1,10) AS data, COALESCE(paid_amount, amount) AS valor FROM boletos WHERE status = 'paid'").all(),
        ...db.prepare("SELECT 'Despesa' AS tipo, name AS descricao, COALESCE(paid_date, due_date) AS data, COALESCE(paid_amount, amount) AS valor FROM payables").all(),
        ...db.prepare("SELECT 'Retirada' AS tipo, description AS descricao, date AS data, amount AS valor FROM withdrawals").all(),
      ].map((r) => [r.tipo, r.descricao, r.data || '', Number(r.valor).toFixed(2)]) };
  }
  if (type === 'mensagens') {
    return { title: 'Mensagens enviadas', headers: ['Data', 'Canal', 'Destinatário', 'Status', 'Detalhe'],
      rows: db.prepare('SELECT created_at, channel, recipient, status, detail FROM send_logs ORDER BY id DESC LIMIT 500').all()
        .map((r) => [r.created_at, r.channel, r.recipient, r.status, r.detail || '']) };
  }
  throw new HttpError('Relatório desconhecido.', 400);
}

function csvEscape(v) {
  const s = String(v ?? '');
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function reportCsv(report) {
  return [report.headers.map(csvEscape).join(';'), ...report.rows.map((r) => r.map(csvEscape).join(';'))].join('\n');
}

module.exports = {
  getSetting, setSetting, audit, nextCounter, addHistory, money, valorExtenso, templateContext, renderPlaceholders, messageValues,
  createClient, updateClient, lookupCnpj, lookupCep, importClients, confirmImport, generateContract, contractPdf,
  generateFees, applyAdjustment, createBoleto, issueBoleto, payBoleto, createNegotiation, enqueueMessage, processQueue,
  queueChargeRules, expireContracts, runScheduler, createBackup, bankPublic, testBank, saveBank, dashboard, buildReport, reportCsv,
};
