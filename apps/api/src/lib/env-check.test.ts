import assert from 'node:assert/strict';
import test from 'node:test';
import { checkProductionEnv, checkWorkerEnv } from './env-check';

const good = { NODE_ENV: 'production', JWT_SECRET: 'q7Zk2mVx9LpR4tYw8NbC3dFhJ6sA1gUe0oIiXzMn', MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), DATABASE_URL: 'postgresql://u:p@db-abcdefghijk.supabase.co:5432/db?sslmode=require', CORS_ORIGIN: 'https://app.example', RM_RESTAURANT_URL: 'https://app.example', RM_ADMIN_URL: 'https://admin.example', MIGRATION_BACKUP_DIR: '/data/b', MIGRATION_BACKUP_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('hex'), FISCAL_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64') } as NodeJS.ProcessEnv;

test('a complete production configuration passes without errors', () => assert.deepEqual(checkProductionEnv(good), { errors: [], warnings: [] }));

test('a Supabase production URL also requires an explicit sslmode (pooler and direct hosts)', () => {
  for (const host of ['aws-0-sa-east-1.pooler.supabase.com', 'db.xxxxxxxxxxxx.supabase.co']) {
    const withoutSsl = { ...good, DATABASE_URL: `postgresql://u:p@${host}:6543/postgres` } as NodeJS.ProcessEnv;
    const { errors } = checkProductionEnv(withoutSsl);
    assert.ok(errors.some(message => /provedor gerenciado \(Supabase\)/.test(message)), `${host} without sslmode must be refused`);
    const withSsl = { ...good, DATABASE_URL: `postgresql://u:p@${host}:6543/postgres?sslmode=require` } as NodeJS.ProcessEnv;
    assert.deepEqual(checkProductionEnv(withSsl), { errors: [], warnings: [] }, `${host} with sslmode=require passes`);
  }
});

test('a Neon DATABASE_URL is refused outright: Supabase is the only official database (no silent fallback)', () => {
  const { errors } = checkProductionEnv({ ...good, DATABASE_URL: 'postgresql://u:p@ep-x.neon.tech/db?sslmode=require' } as NodeJS.ProcessEnv);
  assert.equal(errors.length, 1, errors.join('|'));
  assert.ok(/Supabase/.test(errors[0]) && /Neon/.test(errors[0]), errors[0]);
});

test('example and weak secrets, bad keys, missing origins and Supabase without SSL are refused; messages never contain values', () => {
  const bad = { ...good, JWT_SECRET: 'replace-with-a-random-secret-at-least-32-characters', MFA_ENCRYPTION_KEY: 'curta', DATABASE_URL: 'postgresql://u:SENHA-SECRETA@db-abcdefghijk.supabase.co:5432/db', CORS_ORIGIN: '*', RM_ADMIN_URL: '' } as NodeJS.ProcessEnv;
  const { errors } = checkProductionEnv(bad);
  assert.equal(errors.length, 5, errors.join('|'));
  assert.ok(errors.some(e => e.startsWith('JWT_SECRET')) && errors.some(e => e.startsWith('MFA_ENCRYPTION_KEY')) && errors.some(e => /sslmode/.test(e)) && errors.some(e => e.startsWith('CORS_ORIGIN')) && errors.some(e => e.startsWith('RM_ADMIN_URL')));
  assert.equal(errors.join().includes('SENHA-SECRETA') || errors.join().includes('curta'), false);
  assert.ok(checkProductionEnv({ ...good, JWT_SECRET: 'a'.repeat(40) }).errors.some(e => e.startsWith('JWT_SECRET')), 'low entropy');
});

test('backup variables only warn (the migration stays blocked), a malformed backup key is an error', () => {
  const missing = { ...good, MIGRATION_BACKUP_DIR: '', MIGRATION_BACKUP_ENCRYPTION_KEY: '' } as NodeJS.ProcessEnv;
  const result = checkProductionEnv(missing);
  assert.equal(result.errors.length, 0); assert.equal(result.warnings.length, 2);
  assert.equal(checkProductionEnv({ ...good, MIGRATION_BACKUP_ENCRYPTION_KEY: 'xx' } as NodeJS.ProcessEnv).errors.length, 1);
});

const worker = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@aws-0-sa-east-1.pooler.supabase.com:6543/db?sslmode=require', MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), RM_RESTAURANT_URL: 'https://app.example' } as NodeJS.ProcessEnv;

test('the worker only needs the database, the encryption key and the store URL; API-only settings are not required', () => {
  assert.deepEqual(checkWorkerEnv(worker), { errors: [], warnings: [] });
});

test('a worker without database or key, or with a bad one, is refused; messages never contain values', () => {
  const missing = checkWorkerEnv({ NODE_ENV: 'production' } as NodeJS.ProcessEnv);
  assert.deepEqual(missing.errors.map(e => e.split(':')[0]).sort(), ['DATABASE_URL', 'MFA_ENCRYPTION_KEY']);
  const bad = checkWorkerEnv({ ...worker, DATABASE_URL: 'postgresql://u:SENHA-SECRETA@db-abcdefghijk.supabase.co:5432/db', MFA_ENCRYPTION_KEY: 'curta', WHATSAPP_TEMPLATES: '{nao-e-json' } as NodeJS.ProcessEnv);
  assert.equal(bad.errors.length, 3, bad.errors.join('|'));
  assert.equal(bad.errors.join().includes('SENHA-SECRETA') || bad.errors.join().includes('curta') || bad.errors.join().includes('nao-e-json'), false);
});

test('a worker pointing at Neon is refused: Supabase is the only official database', () => {
  const neon = checkWorkerEnv({ ...worker, DATABASE_URL: 'postgresql://u:p@ep-x.neon.tech/db?sslmode=require' } as NodeJS.ProcessEnv);
  assert.equal(neon.errors.length, 1, neon.errors.join('|'));
  assert.ok(/Supabase/.test(neon.errors[0]), neon.errors[0]);
});

test('worker warnings: missing store URL and half-configured optional channels', () => {
  const result = checkWorkerEnv({ ...worker, RM_RESTAURANT_URL: '', WHATSAPP_TOKEN: 'x', AI_API_KEY: 'y' } as NodeJS.ProcessEnv);
  assert.equal(result.errors.length, 0);
  assert.deepEqual(result.warnings.map(w => w.split(':')[0].split(' ')[0]).sort(), ['AI_API_KEY', 'RM_RESTAURANT_URL', 'WHATSAPP_TOKEN,']);
});
