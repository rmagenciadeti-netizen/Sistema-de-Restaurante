// Inventário somente-leitura do schema de PRODUÇÃO (Supabase) para auditoria de migrations.
// Lê DATABASE_URL do ambiente ou de packages/db/.env.production (chave DATABASE_DIRECT_URL).
// Nunca imprime a URL, host ou credencial. Escreve JSON de metadados (estrutura, não dados).
import { Client } from 'pg';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
let url = process.env.DATABASE_URL ?? '';
if (!url) {
  const envFile = resolve(here, '../../packages/db/.env.production');
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      const eq = trimmed.indexOf('=');
      if (eq > 0 && trimmed.slice(0, eq).trim() === 'DATABASE_DIRECT_URL') url = trimmed.slice(eq + 1).trim().replace(/^["']+|["']+$/g, '');
    }
  }
}
if (!url) { console.log('SEM_DATABASE_URL'); process.exit(1); }
// Parse explícito (evita quirks do pg-connection-string com senhas especiais) — a URL nunca é impressa.
// Erros de URL NUNCA devem ecoar o valor: captura silenciosa com mensagem genérica.
let parsed;
try { parsed = new URL(url); } catch { console.log('URL_INVALIDA_NO_ARQUIVO (detalhes ocultos por segurança)'); process.exit(1); }
const config = {
  host: parsed.hostname,
  port: Number(parsed.port || 5432),
  user: decodeURIComponent(parsed.username),
  password: decodeURIComponent(parsed.password),
  database: decodeURIComponent(parsed.pathname.replace(/^\//, '')) || 'postgres',
  ssl: { rejectUnauthorized: false },
};
const client = new Client(config);
await client.connect();

const migrationsTable = await client.query("SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS exists");
const migrationRows = migrationsTable.rows[0].exists
  ? await client.query('SELECT migration_name, finished_at IS NOT NULL AS finished FROM "_prisma_migrations" ORDER BY migration_name')
  : { rows: [] };
const tables = await client.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");
const columns = await client.query("SELECT table_name, column_name, data_type, column_default, is_nullable, character_maximum_length, numeric_precision, numeric_scale FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name, ordinal_position");
const indexes = await client.query("SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY tablename, indexname");
const enums = await client.query("SELECT t.typname AS name, string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS labels FROM pg_type t JOIN pg_enum e ON t.oid = e.enumtypid JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname='public' GROUP BY t.typname ORDER BY t.typname");
const fks = await client.query("SELECT tc.table_name AS \"table\", tc.constraint_name, kcu.column_name AS \"column\", rc.delete_rule, rc.update_rule FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema JOIN information_schema.referential_constraints rc ON rc.constraint_name = tc.constraint_name AND rc.constraint_schema = tc.table_schema WHERE tc.table_schema='public' AND tc.constraint_type='FOREIGN KEY' ORDER BY tc.table_name, tc.constraint_name");

writeFileSync(resolve(here, 'prod-schema.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  migrationsTableExists: migrationsTable.rows[0].exists,
  appliedMigrations: migrationRows.rows.map(row => ({ name: row.migration_name, finished: row.finished })),
  tableCount: tables.rows[0].n,
  columns: columns.rows,
  indexes: indexes.rows,
  enums: enums.rows,
  foreignKeys: fks.rows,
}, null, 1));
console.log('MIGRATIONS_TABLE_EXISTS=' + migrationsTable.rows[0].exists);
console.log('APPLIED_MIGRATIONS=' + migrationRows.rows.length);
if (migrationRows.rows.length) console.log('APPLIED_NAMES=' + migrationRows.rows.map(row => row.migration_name).join(','));
console.log('TABLES=' + tables.rows[0].n);
console.log('COLUMNS=' + columns.rows.length, 'INDEXES=' + indexes.rows.length, 'ENUMS=' + enums.rows.length, 'FKS=' + fks.rows.length);
await client.end();
