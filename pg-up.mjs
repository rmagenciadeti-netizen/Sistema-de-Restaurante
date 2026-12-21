import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';

const pg = new EmbeddedPostgres({ databaseDir: 'db-test-data', user: 'postgres', password: 'postgres', port: 5433, persistent: true, initdbFlags: ['--encoding=UTF8'] });
await pg.initialise();
await pg.start();
await pg.createDatabase('rmtest');
fs.writeFileSync('pg-node.pid', String(process.pid));
console.log('PG_UP');
// The embedded postgres is shut down when the Node process exits: keep this process alive on purpose.
setInterval(() => {}, 1 << 30);
