// KEETA rename migration — read-only status, backup and integrity check. Run with a DATABASE_URL pointing at the
// target database (production or staging):
//   set DATABASE_URL=postgresql://… && node --import tsx scripts/keeta-migration-status.mjs
// It never writes to the database: the migration itself is applied by `npm run db:deploy` (or the Render
// preDeployCommand), which records it in `_prisma_migrations`. This script backs up every row it would rename
// (including the SEALED credential blobs — the backup keeps the ciphertext, never opening the secrets) and
// verifies the post-migration state.
import { PrismaClient } from '@prisma/client';
import { writeFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const prisma = new PrismaClient();
const provider = (url) => {
  try { const host = new URL(url).host; return host.replace(/:[^:@]*@/, '@***@'); } catch { return 'não configurada'; }
};

const main = async () => {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL não definida. Exemplo: set DATABASE_URL=postgresql://usuario:senha@host:5432/banco?schema=public');
    console.error('A migração em si é aplicada por: npm run db:deploy (com a conexão DIRETA, sem -pooler).');
    process.exitCode = 1;
    return;
  }
  console.log(`Banco alvo: ${provider(url)}`);

  // 1) Migration history (when the chain was applied with migrate deploy; a db push deployment has no history).
  try {
    const applied = await prisma.$queryRawUnsafe<Array<{ migration_name: string }>>(
      `SELECT migration_name FROM "_prisma_migrations" WHERE migration_name LIKE '%keeta%' OR migration_name LIKE '%partner_sync%' ORDER BY finished_at`,
    );
    console.log(`Histórico _prisma_migrations: ${applied.length === 0 ? 'nenhuma registro das migrações keeta/partner (o banco pode ter sido sincronizado com db push)' : applied.map(row => row.migration_name).join(', ')}`);
  } catch (error) {
    console.log(`_prisma_migrations indisponível (${error instanceof Error ? error.code ?? error.message : error}); seguindo com a verificação estrutural.`);
  }

  // 2) Old and new rows, per table.
  const configRows = await prisma.marketplaceProviderConfig.findMany({ where: { provider: { in: ['qita', 'keeta'] } } });
  const setupRows = await prisma.partnerSetup.findMany({ where: { provider: { in: ['qita', 'keeta'] } } });
  const counts = {
    configQita: configRows.filter(row => row.provider === 'qita').length,
    configKeeta: configRows.filter(row => row.provider === 'keeta').length,
    setupQita: setupRows.filter(row => row.provider === 'qita').length,
    setupKeeta: setupRows.filter(row => row.provider === 'keeta').length,
  };
  console.log(`MarketplaceProviderConfig: qita=${counts.configQita} keeta=${counts.configKeeta}`);
  console.log(`PartnerSetup: qita=${counts.setupQita} keeta=${counts.setupKeeta}`);
  const pending = counts.configQita + counts.setupQita;
  console.log(pending === 0 ? 'Nenhuma linha "qita" pendente — a migração já foi aplicada (ou nunca houve registros).' : `${pending} linha(s) "qita" ainda aguardam a migração (aplique com npm run db:deploy).`);

  // 3) Backup of everything the migration touches (sealed credentials stay sealed in the backup file).
  if (pending > 0) {
    const directory = join(process.cwd(), 'db-test-data');
    mkdirSync(directory, { recursive: true });
    const file = join(directory, `keeta-rename-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    writeFileSync(file, JSON.stringify({ takenAt: new Date().toISOString(), configRows, setupRows }, null, 1));
    console.log(`Backup gravado em ${file} (as credenciais permanecem lacradas — o backup guarda o ciphertext).`);
  }

  // 4) Conflict report (a tenant holding BOTH rows): the migration keeps the deliberate keeta row and drops the old one.
  const configTenants = new Map<string, number>();
  for (const row of configRows) configTenants.set(row.tenantId, (configTenants.get(row.tenantId) ?? 0) + (row.provider === 'keeta' ? 2 : 1));
  const conflicts = [...configTenants.entries()].filter(([, weight]) => weight === 3);
  console.log(conflicts.length === 0 ? 'Nenhum conflito qita+keeta no mesmo tenant.' : `Atenção: ${conflicts.length} tenant(s) têm qita E keeta — a migração manterá a linha keeta deliberada e descartará a duplicata qita.`);
};

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());