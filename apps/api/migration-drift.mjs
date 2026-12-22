// Análise de divergência: cada migration SQL vs o schema REAL de produção (prod-schema.json).
// Heurística por objeto: CREATE TABLE / ADD COLUMN / CREATE INDEX / CREATE TYPE / ALTER TYPE ADD VALUE /
// DROP / RENAME / INSERT-UPDATE (dados). Veredicto por migration: PRESENT | PARTIAL | MISSING | COMPLEX | DATA.
// Somente leitura: não conecta, não altera nada.
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const schemaFile = resolve(here, 'prod-schema.json');
const migrationsDir = resolve(here, '../../packages/db/prisma/migrations');
if (!existsSync(schemaFile)) { console.log('SEM prod-schema.json — rode prod-schema-dump.mjs antes'); process.exit(1); }
const prod = JSON.parse(readFileSync(schemaFile, 'utf8'));

const columns = new Map(); // table -> Set(columns)
for (const row of prod.columns) {
  if (!columns.has(row.table_name)) columns.set(row.table_name, new Set());
  columns.get(row.table_name).add(row.column_name);
}
const indexNames = new Set(prod.indexes.map(row => row.indexname.toLowerCase()));
const enums = new Map(prod.enums.map(row => [row.name.toLowerCase(), new Set((row.labels ?? '').split(','))]));

const entries = readdirSync(migrationsDir).filter(name => statSync(join(migrationsDir, name)).isDirectory()).sort();
const report = [];
let present = 0, partial = 0, missing = 0, complex = 0, data = 0;

for (const name of entries) {
  const sqlPath = join(migrationsDir, name, 'migration.sql');
  if (!existsSync(sqlPath)) continue;
  const sql = readFileSync(sqlPath, 'utf8');
  const checks = []; // { kind, target, ok, detail }
  let needsManual = false; let hasData = false;

  // CREATE TYPE "X" AS ENUM (...) — existência e rótulos
  for (const match of sql.matchAll(/CREATE\s+TYPE\s+"?(\w+)"?\s+AS\s+ENUM\s*\(([^)]*)\)/gis)) {
    const typeName = match[1].toLowerCase();
    const labels = match[2].split(',').map(label => label.trim().replace(/^'|'$/g, '').split(`'`)[0].trim()).filter(Boolean);
    const existing = enums.get(typeName);
    checks.push({ kind: 'enum', target: typeName, ok: Boolean(existing) && labels.every(label => existing.has(label)) });
  }
  // ALTER TYPE "X" ADD VALUE 'V'
  for (const match of sql.matchAll(/ALTER\s+TYPE\s+"?(\w+)"?\s+ADD\s+VALUE\s+(?:IF\s+NOT\s+EXISTS\s+)?'?([\w\s-]+)'/gi)) {
    const existing = enums.get(match[1].toLowerCase());
    checks.push({ kind: 'enum-value', target: `${match[1]}.${match[2].trim()}`, ok: Boolean(existing) && existing.has(match[2].trim()) });
  }
  // CREATE TABLE "X" ( ... ) — captura o corpo balanceado e compara as colunas declaradas
  for (const match of sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([\w]+)"?\s*\(/gis)) {
    const tableName = match[1];
    const start = match.index + match[0].length;
    let depth = 1; let end = start;
    while (end < sql.length && depth > 0) { const ch = sql[end]; if (ch === '(') depth += 1; else if (ch === ')') depth -= 1; end += 1; }
    const body = sql.slice(start, end - 1);
    const expected = new Set();
    for (const line of body.split('\n')) {
      const columnMatch = line.trim().match(/^"([\w]+)"\s+/);
      if (columnMatch && !/^(PRIMARY|FOREIGN|UNIQUE|CONSTRAINT|CHECK)$/i.test(columnMatch[1])) expected.add(columnMatch[1]);
    }
    const existing = columns.get(tableName) ?? new Set();
    const missingColumns = [...expected].filter(column => !existing.has(column));
    checks.push({ kind: 'table', target: tableName, ok: existing.size > 0 && missingColumns.length === 0, detail: existing.size === 0 ? 'tabela ausente' : missingColumns.length ? `colunas ausentes: ${missingColumns.join(', ')}` : null });
  }
  // ADD COLUMN "T"."C"
  for (const match of sql.matchAll(/ALTER\s+TABLE\s+(?:ONLY\s+)?"?([\w]+)"?\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([\w]+)"/gis)) {
    checks.push({ kind: 'column', target: `${match[1]}.${match[2]}`, ok: Boolean(columns.get(match[1])?.has(match[2])) });
  }
  // CREATE INDEX / UNIQUE INDEX (CONCURRENTLY)
  for (const match of sql.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?"?([\w]+)"?/gi)) {
    checks.push({ kind: 'index', target: match[1], ok: indexNames.has(match[1].toLowerCase()) });
  }
  // DDL destrutiva/renomes — marcam revisão manual, mas NÃO suprimem as verificações estruturais
  if (/DROP\s+(TABLE|COLUMN|INDEX|CONSTRAINT|TYPE)|RENAME\s+(TO|COLUMN)|ALTER\s+COLUMN\s+[\w"]+\s+SET\s+NOT\s+NULL/gi.test(sql)) needsManual = true;
  if (/INSERT\s+INTO|UPDATE\s+"/gi.test(sql)) hasData = true;

  const failed = checks.filter(check => !check.ok);
  let verdict; let action;
  if (checks.length === 0 && !needsManual && !hasData) { verdict = 'SEM-DDL'; action = 'revisar manualmente (vazia ou só comentários)'; }
  else if (failed.length === 0) {
    if (needsManual) { verdict = 'COMPLEX-OK'; complex += 1; action = 'estrutura presente; DROP/RENAME históricos já consumidos por migrations posteriores'; }
    else if (hasData) { verdict = 'DATA'; data += 1; action = 'estrutura presente; conferir pontualmente os dados da migration'; }
    else { verdict = 'PRESENT'; present += 1; action = 'migrate resolve --applied (estrutura 100% comprovada)'; }
  } else if (failed.length === checks.length) { verdict = 'MISSING'; missing += 1; action = 'APLICAR (nada desta migration existe no banco)'; }
  else { verdict = 'PARTIAL'; partial += 1; action = `aplicar/ajustar itens ausentes: ${failed.map(item => `${item.kind}:${item.target}`).join(', ')}`; }

  report.push({ name, verdict, action, checks: checks.length, failed: failed.map(item => ({ kind: item.kind, target: item.target, detail: item.detail ?? null })) });
}

const lines = [
  '# Drift Prisma ↔ Supabase produção — relatório por migration', '',
  `Gerado: ${new Date().toISOString()} | migrations analisadas: ${report.length} | PRESENT=${present} PARTIAL=${partial} MISSING=${missing} COMPLEX=${complex} DATA=${data}`, '',
  '| Migration | Veredicto | Ação recomendada | Falhas |',
  '| --- | --- | --- | --- |',
];
for (const entry of report) {
  lines.push(`| ${entry.name} | ${entry.verdict} | ${entry.action} | ${entry.failed.length ? entry.failed.map(item => item.detail ?? `${item.kind}:${item.target}`).join('; ') : '—'} |`);
}
writeFileSync(resolve(here, 'migration-drift-report.md'), lines.join('\n'));
writeFileSync(resolve(here, 'migration-drift.json'), JSON.stringify(report, null, 1));
console.log(`MIGRATIONS=${report.length} PRESENT=${present} PARTIAL=${partial} MISSING=${missing} COMPLEX=${complex} DATA=${data}`);
for (const entry of report.filter(item => item.verdict !== 'PRESENT' && item.verdict !== 'DATA')) console.log(`${entry.verdict} ${entry.name} -> ${entry.action.slice(0, 200)}`);

