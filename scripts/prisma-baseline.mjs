// ---- Prisma baseline inventory (auditável) ----
// Extrai os efeitos estruturais de cada migration (CREATE TABLE/INDEX/TYPE, ALTER ADD COLUMN) e verifica no banco
// REAL se o efeito já existe. Só comprovadas recebem `migrate resolve --applied`. Índice nominal ausente é aplicado
// (SQL exato da migration) quando corrigível; equivalência é ABSORÇÃO EXATA de colunas (o índice único real contém
// todas as colunas do nominal), nunca por nome. Registros FAILED são recuperados só com efeitos 100% comprovados.
// Uso: DATABASE_URL=… node --import tsx scripts/prisma-baseline.mjs [--resolve]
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
const existsType = async (name) => (await single(`SELECT 1 AS ok FROM pg_type WHERE typname = '${name}'`)).length > 0;
const existsColumn = async (table, column) => (await single(`SELECT 1 AS ok FROM information_schema.columns WHERE table_schema='public' AND table_name='${table}' AND column_name='${column}'`)).length > 0;
const existsConstraint = async (table, name) => (await single(`SELECT 1 AS ok FROM pg_constraint con JOIN pg_class t ON t.oid = con.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname='public' AND t.relname='${table}' AND con.conname='${name}'`)).length > 0;
const uniqueIndexesOf = async (table) => (await single(`SELECT indexdef FROM pg_indexes WHERE tablename = '${table}' AND indexdef ILIKE '%UNIQUE%'`)).map(row => row.indexdef);

// Colunas de um indexdef: corta o WHERE (índices parciais) e extrai o que está entre parênteses do USING.
const columnsOfIndexdef = (indexdef) => {
  const head = indexdef.split(' WHERE ')[0];
  const match = head.match(/USING\s+\w+\s+\((.*)\)\s*$/);
  if (!match) return [];
  return match[1].split(',').map(column => column.trim().replace(/^"/, '').replace(/"$/, ''));
};
// Equivalência por ABSORÇÃO: o índice único real cobre o nominal quando contém todas as suas colunas.
const coveringIndex = async (table, nominalColumns) => {
  for (const indexdef of await uniqueIndexesOf(table)) {
    const real = columnsOfIndexdef(indexdef);
    if (nominalColumns.every(column => real.includes(column))) return { indexdef, real };
  }
  return null;
};
const effectsOf = (sql) => ({
  tables: [...sql.matchAll(/CREATE TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+"([^"]+)"/g)].map(match => match[1]),
  indexes: [...sql.matchAll(/CREATE (?:UNIQUE )?INDEX [^"]*?"([^"]+)"[^;]*?ON "([^"]+)"\s*\(([^)]+)\)/g)].map(match => ({ name: match[1], table: match[2], columns: match[3] })),
  columns: [...sql.matchAll(/ALTER TABLE\s+"([^"]+)"\s+ADD\s+COLUMN(?:\s+IF\s+NOT\s+EXISTS)?\s+"([^"]+)"/g)].map(match => ({ table: match[1], column: match[2] })),
  constraints: [...sql.matchAll(/ALTER TABLE\s+"([^"]+)"\s+ADD CONSTRAINT\s+"([^"]+)"/g)].map(match => ({ table: match[1], name: match[2] })),
  types: [...sql.matchAll(/CREATE TYPE\s+"([^"]+)"/g)].map(match => match[1]),
});
// SQL exato do CREATE INDEX da migration (tolerante a CRLF/LF e comentários no próprio statement).
const indexStatementOf = (sql, indexName) => {
  const normalized = sql.replace(/\r\n/g, '\n');
  const match = normalized.match(new RegExp(`CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?"${indexName}"[\\s\\S]*?;`, 'i'));
  return match ? match[0].replace(/;\s*$/, '') : null;
};

const main = async () => {
  const tableCount = (await single(`SELECT count(*)::int AS c FROM information_schema.tables WHERE table_schema='public'`))[0]?.c;
  console.log(`Tabelas no schema public: ${tableCount}`);
  const baseline = []; const pending = []; const partial = []; const dataOnly = []; const equivalent = [];
  for (const name of names) {
    const sql = readFileSync(join(dir, name, 'migration.sql'), 'utf8');
    const effects = effectsOf(sql);
    const checks = [];
    for (const table of effects.tables) checks.push({ kind: 'table', target: table, ok: await existsTable(table) });
    for (const index of effects.indexes) {
      const byName = await existsIndex(index.name);
      let ok = byName, equivalentBy = null;
      if (!ok) {
        const nominal = index.columns.split(',').map(column => column.trim().replace(/^"/, '').replace(/"$/, ''));
        const cover = await coveringIndex(index.table, nominal);
        if (cover) { ok = true; equivalentBy = cover.indexdef; }
      }
      checks.push({ kind: 'index', target: index.name, ok, equivalent: !byName && ok, equivalentBy });
      if (equivalentBy) equivalent.push({ name, index: index.name, by: equivalentBy });
    }
    for (const column of effects.columns) checks.push({ kind: 'column', target: `${column.table}.${column.column}`, ok: await existsColumn(column.table, column.column) });
    for (const constraint of effects.constraints) checks.push({ kind: 'constraint', target: `${constraint.table}.${constraint.name}`, ok: await existsConstraint(constraint.table, constraint.name) });
    for (const type of effects.types) checks.push({ kind: 'type', target: type, ok: await existsType(type) });
    const missing = checks.filter(check => !check.ok);
    const entry = { name, checks, missing: missing.map(item => `${item.kind}:${item.target}`) };
    if (checks.length === 0) dataOnly.push(entry); else if (missing.length === 0) baseline.push(entry); else if (missing.length === checks.length) pending.push(entry); else partial.push(entry);
  }
  console.log(`=== INVENTARIO === comprovadas: ${baseline.length} | data-only: ${dataOnly.length} | sem efeito (pendentes reais): ${pending.length} | PARCIAIS: ${partial.length}`);
  for (const entry of partial) console.log(`[PARCIAL] ${entry.name} — faltam: ${entry.missing.join(', ')}`);
  for (const entry of equivalent) console.log(`[EQUIVALENTE] ${entry.name} :: índice ${entry.index} absorvido por: ${entry.by.slice(0, 160)}`);

  // KEETA (data-only): the evidence is the absence of legacy `qita` rows in both tables.
  if (dataOnly.some(entry => entry.name.includes('keeta'))) {
    const configRows = await prisma.marketplaceProviderConfig.findMany({ where: { provider: { in: ['qita', 'keeta'] } }, select: { provider: true } });
    const setupRows = await prisma.partnerSetup.findMany({ where: { provider: { in: ['qita', 'keeta'] } }, select: { provider: true } });
    const qita = [...configRows, ...setupRows].filter(row => row.provider === 'qita').length;
    console.log(`[KEETA] linhas qita restantes: ${qita} (0 = renomeação comprovada como aplicada, ou nunca houve registros)`);
    if (qita > 0) pending.push({ name: '20261222010000_keeta_rename', missing: [`linhas qita (${qita})`], checks: [{ kind: 'data', target: 'qita->keeta', ok: false }] });
  }

  if (!resolve) { console.log('(inventário apenas — reexecute com --resolve para marcar as comprovadas, aplicar os efeitos ausentes e recuperar FAILED)'); return; }
  const resolveIfNew = async (name, applied, redeploy, failed) => {
    if (failed.has(name)) {
      console.log(`Recuperando FAILED via resolve --rolled-back + deploy (idempotente): ${name}`);
      execFileSync('npx', ['prisma@5.22.0', 'migrate', 'resolve', '--rolled-back', name, '--schema', 'packages/db/prisma/schema.prisma'], { stdio: 'inherit', shell: true });
      redeploy.add(name);
      return;
    }
    if (applied.has(name)) return;
    execFileSync('npx', ['prisma@5.22.0', 'migrate', 'resolve', '--applied', name, '--schema', 'packages/db/prisma/schema.prisma'], { stdio: 'inherit', shell: true });
    applied.add(name);
  };
  const appliedRows = await single(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`);
  const applied = new Set(appliedRows.map(row => row.migration_name));
  const failedRows = await single(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL`);
  const failed = new Set(failedRows.map(row => row.migration_name));
  const redeploy = new Set();
  console.log(`Já registradas como aplicadas: ${applied.size} | FAILED: ${failed.size} (serão ignoradas nos resolves)`);

  // Parciais corrigíveis: aplica o SQL exato do índice ausente e passa a comprovada. Parcial não corrigível bloqueia.
  for (const entry of partial) {
    const indexMissing = entry.checks.filter(check => check.kind === 'index' && !check.ok);
    const othersMissing = entry.checks.filter(check => check.kind !== 'index' && !check.ok);
    if (othersMissing.length > 0 || indexMissing.length !== entry.missing.length) {
      console.error(`[PARCIAL NAO CORRIGIVEL] ${entry.name} — efeitos não-índice ausentes: ${othersMissing.map(item => item.target).join(', ')} — interrompido sem marcar nada.`);
      process.exitCode = 2;
      return;
    }
    const sql = readFileSync(join(dir, entry.name, 'migration.sql'), 'utf8');
    for (const check of indexMissing) {
      const statement = indexStatementOf(sql, check.target);
      if (!statement) { console.error(`[INDICE AUSENTE SEM SQL] ${entry.name} :: ${check.target} — interrompido.`); process.exitCode = 3; return; }
      console.log(`Aplicando efeito ausente de ${entry.name}: ${statement.replace(/\s+/g, ' ').slice(0, 140)}`);
      await prisma.$executeRawUnsafe(statement);
    }
    entry.applied = true;
  }
  for (const entry of partial.filter(entry => entry.applied)) await resolveIfNew(entry.name, applied, redeploy, failed);
  for (const entry of baseline) {
    if (!applied.has(entry.name) && !failed.has(entry.name)) await resolveIfNew(entry.name, applied, redeploy, failed);
  }
  // Recuperação de registros FAILED (finished_at IS NULL): resolve --rolled-back e re-aplicação idempotente via deploy.
  const failedList = await single(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL`);
  for (const row of failedList) {
    const name = row.migration_name;
    const sql = readFileSync(join(dir, name, 'migration.sql'), 'utf8');
    const effects = effectsOf(sql);
    let okAll = true;
    for (const index of effects.indexes) {
      const byName = await existsIndex(index.name);
      const nominal = index.columns.split(',').map(column => column.trim().replace(/^"/, '').replace(/"$/, ''));
      okAll = okAll && (byName || (await coveringIndex(index.table, nominal)) !== null);
    }
    for (const column of effects.columns) okAll = okAll && (await existsColumn(column.table, column.column));
    for (const constraint of effects.constraints) okAll = okAll && (await existsConstraint(constraint.table, constraint.name));
    for (const table of effects.tables) okAll = okAll && (await existsTable(table));
    for (const type of effects.types) okAll = okAll && (await existsType(type));
    if (okAll) {
      console.log(`Recuperando registro FAILED com efeitos comprovados: ${name} (resolve --rolled-back; deploy idempotente re-aplica)`);
      execFileSync('npx', ['prisma@5.22.0', 'migrate', 'resolve', '--rolled-back', name, '--schema', 'packages/db/prisma/schema.prisma'], { stdio: 'inherit', shell: true });
      redeploy.add(name);
    } else { console.error(`[FAILED NAO RECUPERAVEL] ${name} — efeitos ainda ausentes — interrompido.`); process.exitCode = 4; return; }
  }
  if (redeploy.size > 0) {
    console.log(`Re-aplicando (idempotente) ${redeploy.size} migration(s) recuperadas: ${[...redeploy].join(', ')}`);
    execFileSync('npx', ['prisma@5.22.0', 'migrate', 'deploy', '--schema', 'packages/db/prisma/schema.prisma'], { stdio: 'inherit', shell: true });
  }
  const stillPending = pending.filter(entry => !entry.name.startsWith('20261222010000_keeta_rename') || dataOnly.some(dataEntry => dataEntry.name === '20261222010000_keeta_rename'));
  const dataOnlyPending = dataOnly.filter(entry => pending.some(pendingEntry => pendingEntry.name === entry.name));
  const toApply = [...stillPending, ...dataOnlyPending.filter(entry => !stillPending.includes(entry))];
  if (toApply.length > 0 || redeploy.size > 0) {
    console.log(`Aplicando de fato ${toApply.length} migration(s) com efeito ausente: ${toApply.map(entry => entry.name).join(', ')}`);
    execFileSync('npx', ['prisma@5.22.0', 'migrate', 'deploy', '--schema', 'packages/db/prisma/schema.prisma'], { stdio: 'inherit', shell: true });
  } else console.log('Nenhuma migration com efeito ausente — o deploy não precisou aplicar nada.');
  const failedAfter = await single(`SELECT count(*)::int AS c FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL`);
  console.log(`Registros FAILED após a operação: ${failedAfter[0]?.c}`);

  const history = await single(`SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY finished_at DESC LIMIT 10`);
  console.log('=== _prisma_migrations (10 mais recentes) ===');
  for (const row of history) console.log(`${row.migration_name} @ ${row.finished_at?.toISOString?.() ?? row.finished_at}`);
  const after = await single(`SELECT count(*)::int AS c FROM information_schema.tables WHERE table_schema='public'`);
  console.log(`Tabelas no schema public após a operação: ${after[0]?.c}`);
};

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());


