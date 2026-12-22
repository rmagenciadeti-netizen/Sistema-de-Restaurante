import test from 'node:test';
import assert from 'node:assert/strict';
import { probeDatabase, readiness } from './readiness';

// Minimal stand-in for the Prisma client: only `$queryRaw` (tagged template) is used by the probe.
const fakeDb = (query: () => Promise<unknown>) => ({ $queryRaw: ((_strings: TemplateStringsArray, ..._values: unknown[]) => query()) as unknown as never });

test('probeDatabase: a reachable database is ok, with latency and no error code', async () => {
  const probe = await probeDatabase(fakeDb(async () => [{ ok: 1 }]));
  assert.equal(probe.ok, true);
  assert.equal(probe.code, null);
  assert.ok(Number.isInteger(probe.latencyMs) && probe.latencyMs >= 0);
});

test('probeDatabase: an unreachable database is reported with its Prisma code, never as healthy and never with the message', async () => {
  const probe = await probeDatabase(fakeDb(async () => { throw Object.assign(new Error("Can't reach database server at secret-host.example:6543"), { code: 'P1001' }); }));
  assert.equal(probe.ok, false);
  assert.equal(probe.code, 'P1001');
  assert.equal(JSON.stringify(probe).includes('secret-host'), false, 'the host stays on the server');
});

test('probeDatabase: a database that does not answer in time is not ok (timeout) and the caller gets an answer', async () => {
  const probe = await probeDatabase(fakeDb(() => new Promise(() => undefined)), 30);
  assert.equal(probe.ok, false);
  assert.equal(probe.code, null);
  assert.ok(probe.latencyMs >= 25, `waited at least the timeout (was ${probe.latencyMs} ms)`);
});

test('readiness: ready only when the database answers; the report carries the probe and a timestamp', async () => {
  const good = await readiness(fakeDb(async () => [{ ok: 1 }]));
  assert.equal(good.ready, true);
  assert.equal(good.database.ok, true);
  assert.ok(!Number.isNaN(Date.parse(good.checkedAt)));
  const bad = await readiness(fakeDb(async () => { throw Object.assign(new Error('timeout'), { code: 'P1008' }); }));
  assert.equal(bad.ready, false);
  assert.equal(bad.database.ok, false);
  assert.equal(bad.database.code, 'P1008');
});
