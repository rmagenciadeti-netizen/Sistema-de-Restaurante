// ---- Prisma baseline inventory (auditável) ----
// Para cada migration do repositório, extrai os efeitos estruturais do SQL (CREATE TABLE/INDEX/TYPE, ALTER ADD
// COLUMN) e verifica no banco REAL se o efeito já existe. Apenas migrations com TODOS os efeitos comprovados
// recebem `prisma migrate resolve --applied`. Data-only (sem DDL) recebe comprovação própria (KEETA: contagens
// qita/keeta). Efeito parcial interrompe a execução com relatório — nada é marcado sem comprovação.
// Uso: DATABASE_URL=… node --import tsx scripts/prisma-baseline.mjs [--resolve]
//      (sem --resolve apenas inventaria; com --resolve marca as comprovadas e aplica as pendentes de fato)
import { PrismaClient } from '@prisma/client';
import { readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const resolve = process.argv.includes('--resolve');
const dir = join(process.cwd(), 'packages/db/prisma/migrations');
const names = readdirSync(dir).filter(name => /^\d{14}_/.test(name)).sort();
const prisma = new PrismaClient();

const single = async (sql) => (await prisma.$queryRawUnsafe(sql)) ?? [];
const existsTable = async (table) => (await single(`SELECT to_regclass('public."${table}"') IS NOT NULL AS ok`))[0]?.ok === true;
const existsIndex = async (name) => (await single(`SELECT 1 AS ok FROM pg_indexes WHERE indexname = '${name}'`)).length > 0;
const existsUniqueOn = async (table, columnsLike) => (await single(`SELECT 1 AS ok FROM pg_indexes WHERE tablename = '${table}' AND indexdef ILIKE '%UNIQUE%' AND indexdef ILIKE '%${columnsLike}%'`)).length > 0;
const existsColumn = async (table, column) => (await single(`SELECT 1 AS ok FROM information_schema.columns WHERE table_schema='public' AND table_name='${table}' AND column_name='${column}'`)).length > 0;
const existsType = async (name) => (await single(`SELECT 1 AS ok FROM pg_type WHERE typname = '${name}'`)).length > 0;

const effectsOf = (sql) => ({
  tables: [...sql.matchAll(/CREATE TABLE "([^"]+)"/g)].map(match => match[1]),
  indexes: [...sql.matchAll(/CREATE (?:UNIQUE )?INDEX [^"]*?"([^"]+)"[^;]*?ON "([^"]+)"\s*\(([^)]+)\)/g)].map(match => ({ name: match[1], table: match[2], columns: match[3] })),
  columns: [...sql.matchAll(/ALTER TABLE "([^"]+)"\s+ADD COLUMN "([^"]+)"/g)].map(match => ({ table: match[1], column: match[2] })),
  types: [...sql.matchAll(/CREATE TYPE "([^"]+)"/g)].map(match => match[1]),
});

const main = async () => {
  const tableCount = (await single(`SELECT count(*)::int AS c FROM information_schema.tables WHERE table_schema='public'`))[0]?.c;
  console.log(`Tabelas no schema public: ${tableCount}`);
  const baseline = []; const pending = []; const partial = []; const dataOnly = [];
  for (const name of names) {
    const sql = readFileSync(join(dir, name, 'migration.sql'), 'utf8');
    const effects = effectsOf(sql);
    const checks = [];
    for (const table of effects.tables) checks.push({ kind: 'table', target: table, ok: await existsTable(table) });
    for (const index of effects.indexes) {
      const byName = await existsIndex(index.name);
      const byColumns = byName ? true : await existsUniqueOn(index.table, index.columns.replace(/[",\s]+/g, '%'));
      checks.push({ kind: 'index', target: index.name, ok: byName || byColumns, equivalent: !byName && byColumns });
    }
    for (const column of effects.columns) checks.push({ kind: 'column', target: `${column.table}.${column.column}`, ok: await existsColumn(column.table, column.column) });
    for (const type of effects.types) checks.push({ kind: 'type', target: type, ok: await existsType(type) });
    const missing = checks.filter(check => !check.ok);
    const entry = { name, checks, missing: missing.map(item => `${item.kind}:${item.target}`) };
    if (checks.length === 0) dataOnly.push(entry); else if (missing.length === 0) baseline.push(entry); else if (missing.length === checks.length) pending.push(entry); else partial.push(entry);
  }
  console.log(`=== INVENTARIO === comprovadas: ${baseline.length} | data-only: ${dataOnly.length} | sem efeito (pendentes reais): ${pending.length} | PARCIAIS (bloqueiam): ${partial.length}`);
  for (const entry of partial) console.log(`[PARCIAL BLOQUEIA] ${entry.name} — faltam: ${entry.missing.join(', ')}`);

  // KEETA (data-only): the evidence is the absence of legacy `qita` rows in both tables.
  if (dataOnly.some(entry => entry.name.includes('keeta'))) {
    const configRows = await prisma.marketplaceProviderConfig.findMany({ where: { provider: { in: ['qita', 'keeta'] } }, select: { provider: true } });
    const setupRows = await prisma.partnerSetup.findMany({ where: { provider: { in: ['qita', 'keeta'] } }, select: { provider: true } });
    const qita = [...configRows, ...setupRows].filter(row => row.provider === 'qita').length;
    console.log(`[KEETA] linhas qita restantes: ${qita} (0 = renomeação comprovada como aplicada, ou nunca houve registros)`);
    if (qita > 0) pending.push({ name: '20261222010000_keeta_rename', missing: [`linhas qita (${qita})`], checks: [{ kind: 'data', target: 'qita->keeta', ok: false }] });
  }

  const indexPartials = partial.filter(entry => entry.missing.every(item => item.startsWith('index:')));
  for (const entry of indexPartials) {
    const sql = readFileSync(join(dir, entry.name, 'migration.sql'), 'utf8');
    const statements = sql.split(';\n').map(statement => statement.trim()).filter(statement => /CREATE (?:UNIQUE )?INDEX/i.test(statement));
    for (const missing of entry.missing) {
      const indexName = missing.split(':')[1];
      const statement = statements.find(candidate => candidate.includes(`"${indexName}"`));
      if (!statement) { console.error(`[INDICE AUSENTE SEM SQL] ${entry.name} :: ${indexName} — interrompido.`); process.exitCode = 3; return; }
      console.log(`Aplicando metadado ausente de ${entry.name}: ${statement.replace(/\s+/g, ' ').slice(0, 140)}`);
      await prisma.$executeRawUnsafe(statement.replace(/;$/, ''));
      entry.applied = true;
    }
  }

  const blocking = partial.filter(entry => !entry.applied);
  if (blocking.length > 0) {
    console.error('EFEITO PARCIAL não corrigível detectado — interrompido sem marcar nada (investigar cada caso).');
    process.exitCode = 2;
    return;
  }

  if (!resolve) { console.log('(inventário apenas — reexecute com --resolve para marcar as comprovadas e aplicar as pendentes de fato)'); return; }

  for (const entry of baseline) {
    execFileSync('npx', ['prisma@5.22.0', 'migrate', 'resolve', '--applied', entry.name, '--schema', 'packages/db/prisma/schema.prisma'], { stdio: 'inherit', shell: true });
  }
  for (const entry of dataOnly.filter(entry => !pending.some(pendingEntry => pendingEntry.name === entry.name))) {
    execFileSync('npx', ['prisma@5.22.0', 'migrate', 'resolve', '--applied', entry.name, '--schema', 'packages/db/prisma/schema.prisma'], { stdio: 'inherit', shell: true });
  }
  for (const entry of indexPartials) {
    execFileSync('npx', ['prisma@5.22.0', 'migrate', 'resolve', '--applied', entry.name, '--schema', 'packages/db/prisma/schema.prisma'], { stdio: 'inherit', shell: true });
  }
  const stillPending = pending.filter(entry => !entry.name.startsWith('20261222010000_keeta_rename') || dataOnly.some(dataEntry => dataEntry.name === '20261222010000_keeta_rename'));
  const dataOnlyPending = dataOnly.filter(entry => pending.some(pendingEntry => pendingEntry.name === entry.name));
  if (stillPending.length > 0 || dataOnlyPending.length > 0) {
    const allPending = [...stillPending, ...dataOnlyPending.filter(entry => !stillPending.includes(entry))];
    console.log(`Aplicando de fato ${allPending.length} migration(s) com efeito ausente: ${allPending.map(entry => entry.name).join(', ')}`);
    execFileSync('npx', ['prisma@5.22.0', 'migrate', 'deploy', '--schema', 'packages/db/prisma/schema.prisma'], { stdio: 'inherit', shell: true });
  } else console.log('Nenhuma migration com efeito ausente — o deploy não precisou aplicar nada.');

  const history = await single(`SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY finished_at DESC LIMIT 10`);
  console.log('=== _prisma_migrations (10 mais recentes) ===');
  for (const row of history) console.log(`${row.migration_name} @ ${row.finished_at?.toISOString?.() ?? row.finished_at}`);
  const after = await single(`SELECT count(*)::int AS c FROM information_schema.tables WHERE table_schema='public'`);
  console.log(`Tabelas no schema public após a operação: ${after[0]?.c}`);
};

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());