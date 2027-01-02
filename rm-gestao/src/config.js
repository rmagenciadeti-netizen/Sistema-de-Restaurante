'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.RM_GESTAO_DATA_DIR || process.env.RM_GESTAO_DB_DIR || path.join(ROOT, 'data');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function dbPath() {
  return process.env.RM_GESTAO_DB || path.join(DATA_DIR, 'rm-gestao.sqlite');
}

function backupDir() {
  return process.env.RM_GESTAO_BACKUP_DIR || path.join(ROOT, 'backups');
}

function docsDir() {
  return process.env.RM_GESTAO_DOCS_DIR || path.join(path.dirname(dbPath()), 'documents');
}

// Chave de criptografia de segredos (AES-256-GCM). Nunca fica no banco.
let cachedKey = null;
function secretKey() {
  if (process.env.RM_GESTAO_SECRET) {
    return crypto.createHash('sha256').update(String(process.env.RM_GESTAO_SECRET)).digest();
  }
  if (cachedKey) return cachedKey;
  const keyFile = path.join(path.dirname(dbPath()), '.rmg-secret.key');
  ensureDir(path.dirname(keyFile));
  let raw;
  if (fs.existsSync(keyFile)) {
    raw = fs.readFileSync(keyFile, 'utf8').trim();
  } else {
    raw = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, raw, { mode: 0o600 });
  }
  cachedKey = crypto.createHash('sha256').update(raw).digest();
  return cachedKey;
}

module.exports = { ROOT, DATA_DIR, ensureDir, dbPath, backupDir, docsDir, secretKey };
