'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { dbPath, ensureDir } = require('./config');

const nowIso = () => new Date().toISOString();

const ADMIN_EMAIL = 'rmagenciadeti@gmail.com';

const MIGRATIONS = [
  {
    name: '001-inicial',
    sql: `
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','operator')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  ip TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT,
  ip TEXT,
  success INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_login_attempts_ip ON login_attempts(ip, created_at);
CREATE INDEX idx_login_attempts_user ON login_attempts(username, created_at);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  username TEXT,
  method TEXT,
  path TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  before_json TEXT,
  after_json TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_created ON audit_log(created_at);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);

CREATE TABLE clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code INTEGER NOT NULL UNIQUE,
  razao_social TEXT NOT NULL,
  nome_fantasia TEXT,
  doc_type TEXT NOT NULL DEFAULT 'CNPJ' CHECK (doc_type IN ('CNPJ','CPF')),
  cpf_cnpj TEXT NOT NULL UNIQUE,
  ie TEXT,
  im TEXT,
  data_abertura TEXT,
  situacao_cadastral TEXT,
  cnae TEXT,
  atividade_economica TEXT,
  natureza_juridica TEXT,
  endereco TEXT,
  numero TEXT,
  complemento TEXT,
  bairro TEXT,
  cidade TEXT,
  estado TEXT,
  cep TEXT,
  telefone TEXT,
  whatsapp TEXT,
  email TEXT,
  email_financeiro TEXT,
  responsavel TEXT,
  observacoes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  blocked INTEGER NOT NULL DEFAULT 0 CHECK (blocked IN (0,1)),
  due_day INTEGER CHECK (due_day IS NULL OR (due_day BETWEEN 1 AND 28)),
  monthly_value REAL NOT NULL DEFAULT 0,
  contratacao_date TEXT,
  cobranca_inicio TEXT,
  periodicidade TEXT NOT NULL DEFAULT 'mensal',
  condicoes_especiais TEXT,
  cnpj_consultado_em TEXT,
  cep_consultado_em TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_clients_razao ON clients(razao_social);
CREATE INDEX idx_clients_status ON clients(status);

CREATE TABLE client_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  description TEXT NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_client_history_client ON client_history(client_id, created_at);

CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE modules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  default_value REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE client_modules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE RESTRICT,
  monthly_value REAL NOT NULL DEFAULT 0,
  start_date TEXT,
  end_date TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (client_id, module_id, start_date)
);
CREATE INDEX idx_client_modules_client ON client_modules(client_id);

CREATE TABLE contract_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE clauses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE template_clauses (
  template_id INTEGER NOT NULL REFERENCES contract_templates(id) ON DELETE CASCADE,
  clause_id INTEGER NOT NULL REFERENCES clauses(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (template_id, clause_id)
);

CREATE TABLE contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  template_id INTEGER REFERENCES contract_templates(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  modules_json TEXT NOT NULL DEFAULT '[]',
  monthly_value REAL NOT NULL DEFAULT 0,
  due_day INTEGER,
  start_date TEXT,
  end_date TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expiring','ended','cancelled')),
  snapshot_json TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  user_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_contracts_client ON contracts(client_id);
CREATE INDEX idx_contracts_status ON contracts(status);

CREATE TABLE contract_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  note TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_contract_versions_contract ON contract_versions(contract_id);

CREATE TABLE fee_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL,
  old_value REAL NOT NULL,
  new_value REAL NOT NULL,
  percent REAL,
  fixed_amount REAL,
  index_name TEXT,
  effective_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('simulated','applied','cancelled')),
  note TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE fees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL,
  competence TEXT NOT NULL,
  amount REAL NOT NULL,
  discount REAL NOT NULL DEFAULT 0,
  addition REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','overdue','cancelled','negotiated','paused')),
  paid_at TEXT,
  paid_amount REAL,
  paid_method TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('contract','manual','negotiation')),
  adjustment_id INTEGER REFERENCES fee_adjustments(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (contract_id, competence)
);
CREATE INDEX idx_fees_client ON fees(client_id);
CREATE INDEX idx_fees_competence ON fees(competence);
CREATE INDEX idx_fees_status ON fees(status);
CREATE INDEX idx_fees_due ON fees(due_date);

CREATE TABLE banks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 99,
  environment TEXT NOT NULL DEFAULT 'homologacao',
  base_url TEXT,
  config_enc TEXT,
  has_config INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'nao_configurado',
  last_connection_at TEXT,
  last_check_at TEXT,
  last_operation TEXT,
  last_error TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE bank_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bank_id INTEGER REFERENCES banks(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'conta' CHECK (kind IN ('conta','caixa')),
  agency TEXT,
  account_number TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE negotiations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  fee_ids_json TEXT NOT NULL,
  original_total REAL NOT NULL,
  total REAL NOT NULL,
  discount REAL NOT NULL DEFAULT 0,
  installments INTEGER NOT NULL,
  first_due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','fulfilled','cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE boletos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bank_id INTEGER REFERENCES banks(id) ON DELETE SET NULL,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  fee_id INTEGER REFERENCES fees(id) ON DELETE SET NULL,
  negotiation_id INTEGER REFERENCES negotiations(id) ON DELETE SET NULL,
  nosso_numero TEXT NOT NULL UNIQUE,
  linha_digitavel TEXT NOT NULL,
  codigo_barras TEXT NOT NULL,
  amount REAL NOT NULL,
  discount REAL NOT NULL DEFAULT 0,
  fine REAL NOT NULL DEFAULT 0,
  interest REAL NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  competence TEXT,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'pending_issue' CHECK (status IN ('pending_issue','issued','paid','cancelled','error','processing')),
  installments INTEGER NOT NULL DEFAULT 1,
  installment_no INTEGER NOT NULL DEFAULT 1,
  installment_total INTEGER NOT NULL DEFAULT 1,
  provider_id TEXT,
  provider_status TEXT,
  pdf_path TEXT,
  pix_code TEXT,
  issue_error TEXT,
  issued_at TEXT,
  paid_at TEXT,
  paid_amount REAL,
  paid_source TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_boletos_client ON boletos(client_id);
CREATE INDEX idx_boletos_fee ON boletos(fee_id);
CREATE INDEX idx_boletos_bank ON boletos(bank_id);
CREATE INDEX idx_boletos_status ON boletos(status);
CREATE INDEX idx_boletos_due ON boletos(due_date);
CREATE INDEX idx_boletos_provider ON boletos(provider_id);

CREATE TABLE webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bank_code TEXT NOT NULL,
  event_key TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  signature_valid INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  process_result TEXT,
  received_at TEXT NOT NULL,
  processed_at TEXT
);

CREATE TABLE bank_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bank_id INTEGER REFERENCES banks(id) ON DELETE CASCADE,
  operation TEXT NOT NULL,
  ok INTEGER NOT NULL,
  message TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_bank_logs_bank ON bank_logs(bank_id, created_at);

CREATE TABLE payables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  supplier TEXT,
  supplier_doc TEXT,
  amount REAL NOT NULL,
  due_date TEXT NOT NULL,
  paid_date TEXT,
  paid_amount REAL,
  payment_method TEXT,
  account_id INTEGER REFERENCES bank_accounts(id) ON DELETE SET NULL,
  recurrence TEXT NOT NULL DEFAULT 'unica' CHECK (recurrence IN ('unica','semanal','mensal','anual','personalizada')),
  recurrence_end TEXT,
  notes TEXT,
  receipt_path TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','cancelled')),
  parent_id INTEGER REFERENCES payables(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_payables_due ON payables(due_date);
CREATE INDEX idx_payables_status ON payables(status);

CREATE TABLE withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('proprietario','prolabore','lucros','reembolso','adiantamento','outros')),
  description TEXT NOT NULL,
  amount REAL NOT NULL,
  date TEXT NOT NULL,
  account_id INTEGER REFERENCES bank_accounts(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_withdrawals_date ON withdrawals(date);

CREATE TABLE message_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp','email','ambos')),
  subject TEXT,
  body TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE charge_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  label TEXT NOT NULL,
  offset_days INTEGER NOT NULL DEFAULT 0,
  template_key TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp','email','ambos')),
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE message_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  boleto_id INTEGER REFERENCES boletos(id) ON DELETE SET NULL,
  fee_id INTEGER REFERENCES fees(id) ON DELETE SET NULL,
  template_key TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp','email')),
  recipient TEXT,
  subject TEXT,
  body TEXT NOT NULL,
  attach_document INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','failed','awaiting_config','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  scheduled_at TEXT,
  last_attempt_at TEXT,
  sent_at TEXT,
  error TEXT,
  provider_ref TEXT,
  dedupe_key TEXT UNIQUE,
  origin TEXT NOT NULL DEFAULT 'manual',
  created_by INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_queue_status ON message_queue(status, scheduled_at);
CREATE INDEX idx_queue_client ON message_queue(client_id);

CREATE TABLE send_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  queue_id INTEGER REFERENCES message_queue(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  recipient TEXT,
  status TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE whatsapp_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'desconectado',
  qr_text TEXT,
  connected_at TEXT,
  last_check_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  message TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE scheduler_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  ok INTEGER,
  detail TEXT
);

CREATE TABLE import_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT NOT NULL,
  headers_json TEXT NOT NULL,
  rows_json TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'preview' CHECK (status IN ('preview','confirmed','cancelled')),
  created_by INTEGER,
  created_at TEXT NOT NULL,
  confirmed_at TEXT
);
`
  }
];

function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

function migrate(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    applied_at TEXT NOT NULL
  )`);
  const applied = new Set(db.prepare('SELECT name FROM migrations').all().map((r) => r.name));
  for (const m of MIGRATIONS) {
    if (applied.has(m.name)) continue;
    tx(db, () => {
      db.exec(m.sql);
      db.prepare('INSERT INTO migrations (name, applied_at) VALUES (?, ?)').run(m.name, nowIso());
    });
  }
  const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  let addedPasswordFlag = false;
  if (!userCols.has('email')) db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  if (!userCols.has('must_change_password')) {
    db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
    addedPasswordFlag = true;
  }
  db.prepare("UPDATE users SET email = ? WHERE (email IS NULL OR email = '') AND role = 'admin'").run(ADMIN_EMAIL);
  if (addedPasswordFlag) db.prepare("UPDATE users SET must_change_password = 1 WHERE role = 'admin'").run();
}

function openDb(file) {
  const target = file || dbPath();
  if (target !== ':memory:') ensureDir(path.dirname(target));
  const db = new DatabaseSync(target);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  migrate(db);
  return db;
}

module.exports = { openDb, migrate, tx, nowIso, MIGRATIONS, ADMIN_EMAIL };
