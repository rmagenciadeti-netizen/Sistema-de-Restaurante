// Verificação pós-migration no banco de PRODUÇÃO (Supabase) — lê DATABASE_URL do ambiente (a string direta
// passada pelo titular) e imprime APENAS fatos seguros: migration aplicada, colunas, defaults e contagens.
// Nunca imprime a URL, host ou credencial.
import { Client } from 'pg';
const url = process.env.DATABASE_URL;
if (!url) { console.log('SEM_DATABASE_URL_NO_AMBIENTE'); process.exit(1); }
const client = new Client({ connectionString: url, ssl: /sslmode=disable/.test(url) ? undefined : { rejectUnauthorized: false } });
await client.connect();
const migration = await client.query("SELECT migration_name, finished_at FROM \"_prisma_migrations\" WHERE migration_name = '20261222030000_product_personalization_flags'");
const total = await client.query('SELECT count(*)::int AS n FROM "_prisma_migrations"');
console.log('MIGRATIONS_TOTAL=' + total.rows[0].n);
console.log('MIGRATION_APLICADA=' + (migration.rows.length === 1 && migration.rows[0].finished_at ? 'SIM finalizada em ' + new Date(migration.rows[0].finished_at).toISOString() : 'NAO'));
const columns = await client.query("SELECT column_name, column_default, is_nullable FROM information_schema.columns WHERE table_name = 'Product' AND column_name IN ('allowIngredientRemoval','allowIngredientSubstitution') ORDER BY column_name");
console.log('COLUNAS_ENCONTRADAS=' + JSON.stringify(columns.rows.map(row => ({ coluna: row.column_name, default: row.column_default, nullable: row.is_nullable }))));
if (columns.rows.length === 2) {
  const counts = await client.query('SELECT count(*)::int AS total, count(*) FILTER (WHERE "allowIngredientRemoval")::int AS removal_on, count(*) FILTER (WHERE "allowIngredientSubstitution")::int AS substitution_on FROM "Product"');
  console.log('PRODUTOS_TOTAL=' + counts.rows[0].total, 'REMOCAO_LIGADA=' + counts.rows[0].removal_on, 'SUBSTITUICAO_LIGADA=' + counts.rows[0].substitution_on);
}
await client.end();
