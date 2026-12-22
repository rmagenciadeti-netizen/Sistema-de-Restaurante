import { Client } from 'pg';
const c = new Client({ host: '127.0.0.1', port: 5433, user: 'postgres', password: 'postgres', database: 'rm' });
await c.connect();
const t = await c.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_name='Tenant'");
const m = await c.query('SELECT count(*)::int AS n FROM "_prisma_migrations"');
const last = await c.query('SELECT migration_name FROM "_prisma_migrations" ORDER BY finished_at DESC NULLS LAST LIMIT 3');
console.log('TenantTable=' + t.rows[0].n, 'Migrations=' + m.rows[0].n, 'Last=' + last.rows.map(r => r.migration_name).join(','));
await c.end();
