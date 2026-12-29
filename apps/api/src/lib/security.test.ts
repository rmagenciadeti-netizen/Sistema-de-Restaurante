import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { once } from 'node:events';
import { prisma } from './prisma';
import { installStandardGroups } from './access/test-support';

test('API security controls and tenant authentication', async () => {
  process.env.CORS_ORIGIN = 'http://localhost:3000,https://restaurant.example';
  process.env.JWT_SECRET = 'a-secret-with-at-least-32-characters';
  const { app, parseAllowedOrigins } = await import('../index');
  assert.deepEqual(parseAllowedOrigins(undefined), []);
  assert.deepEqual(parseAllowedOrigins(' https://restaurant.example, http://localhost:3000 '), ['https://restaurant.example', 'http://localhost:3000']);
  for (const invalid of ['*', 'null', 'https://restaurant.example/path', 'https://user@restaurant.example']) {
    assert.throws(() => parseAllowedOrigins(invalid), /exact HTTP/);
  }
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const originalFindUnique = prisma.user.findUnique;
  const originalUpdate = prisma.user.update;
  const originalAuditCreate = prisma.auditLog.create;
  // Readiness (/health) probes the database with `SELECT 1`: stubbed here so this security test never depends on a real
  // database and can also prove the honest 503 when the probe fails.
  const originalQueryRaw = prisma.$queryRaw;
  let databaseProbeFails = false;
  (prisma as any).$queryRaw = async () => { if (databaseProbeFails) throw Object.assign(new Error('private database details'), { code: 'P1001' }); return [{ ok: 1 }]; };
  const passwordHash = bcrypt.hashSync('correct-password', 4);
  let tenantStatus = 'TRIAL';
  let accountStatus = 'ACTIVE';
  let tenantId: string | null = 'tenant-1';
  let authVersion = 0;
  let databaseFails = false;
  (prisma.user as any).findUnique = async (args: any) => {
    if (databaseFails) throw new Error('private database details');
    if (args.select && !args.select.status) return { id: 'user-1', name: 'User', email: 'user@example.com', role: 'ADMIN', tenantId: 'tenant-1', unitId: null };
    return { id: 'user-1', name: 'User', email: 'user@example.com', passwordHash, role: 'ADMIN', status: accountStatus, tenantId, unitId: null, authVersion, tenant: tenantId ? { status: tenantStatus, license: null, modules: [] } : null };
  };
  (prisma.user as any).update = async ({ data }: any) => { if (data?.authVersion?.increment) authVersion += data.authVersion.increment; return { id: 'user-1' }; };
  (prisma.auditLog as any).create = async () => ({ id: 'audit-1' });
  const restoreGroups = installStandardGroups();
  const login = () => fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'user@example.com', password: 'correct-password' }) });
  try {
    const health = await fetch(`${base}/health`, { headers: { origin: 'https://restaurant.example' } });
    assert.equal(health.headers.get('access-control-allow-origin'), 'https://restaurant.example');
    assert.equal(health.headers.get('access-control-allow-credentials'), 'true');
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-powered-by'), null);
    const preflight = await fetch(`${base}/auth/login`, { method: 'OPTIONS', headers: { origin: 'https://restaurant.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://restaurant.example');
    assert.match(preflight.headers.get('access-control-allow-methods') ?? '', /POST/);
    assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /X-CSRF-Token/i);
    const attacker = { headers: { origin: 'https://restaurant.example.attacker.test' } };
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'development';
      const devRejected = await fetch(`${base}/health`, attacker);
      assert.equal(devRejected.status, 403, 'even in development an arbitrary origin is never reflected');
      assert.equal(devRejected.headers.get('access-control-allow-origin'), null);
      assert.equal((await fetch(`${base}/health`, { headers: { origin: 'http://localhost:3000' } })).headers.get('access-control-allow-origin'), 'http://localhost:3000');
      assert.equal((await fetch(`${base}/health`, { headers: { origin: 'https://preview-123.vercel.run' } })).headers.get('access-control-allow-origin'), 'https://preview-123.vercel.run');
      process.env.NODE_ENV = 'production';
      const rejected = await fetch(`${base}/health`, attacker);
      assert.equal(rejected.status, 403);
      assert.equal(rejected.headers.get('access-control-allow-origin'), null);
      assert.equal((await fetch(`${base}/health`, { headers: { origin: 'https://preview-123.vercel.run' } })).status, 403, 'preview hosts are not reflected in production');
    } finally {
      if (originalEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = originalEnv;
    }
    assert.equal((await fetch(`${base}/health`)).status, 200);
    // Readiness: /health is 200 only while the database answers; an unreachable database is a 503, never a healthy 200.
    assert.equal((await fetch(`${base}/health/live`)).status, 200, 'liveness does not depend on the database');
    databaseProbeFails = true;
    const unavailable = await fetch(`${base}/health`);
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { status: 'unavailable' }, 'public health exposes only the status, never database or release details');
    assert.deepEqual(await (await fetch(`${base}/health/live`)).json(), { status: 'ok' });
    assert.equal((await fetch(`${base}/health/live`)).status, 200, 'liveness stays 200 while the database is down');
    databaseProbeFails = false;
    const readyAgain = await fetch(`${base}/health`);
    assert.equal(readyAgain.status, 200);
    assert.deepEqual(await readyAgain.json(), { status: 'ok' });
    // Detailed diagnostics live behind a protected route: a valid monitoring token or a MASTER_ADMIN session, never anonymous.
    assert.equal((await fetch(`${base}/health/detail`)).status, 401);
    assert.equal((await fetch(`${base}/health/worker`)).status, 401);
    process.env.HEALTH_CHECK_TOKEN = 'health-monitor-token-for-tests';
    const detail = await fetch(`${base}/health/detail`, { headers: { 'x-health-token': 'health-monitor-token-for-tests' } });
    assert.equal(detail.status, 200);
    const detailBody = await detail.json() as { status: string; service: string; database: { ok: boolean }; worker: unknown };
    assert.equal(detailBody.status, 'ok'); assert.equal(detailBody.service, 'rm-restaurant-api'); assert.equal(detailBody.database.ok, true);
    assert.equal((await fetch(`${base}/health/detail`, { headers: { 'x-health-token': 'wrong-token-value-here-0000000' } })).status, 401);
    delete process.env.HEALTH_CHECK_TOKEN;
    const malformed = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { message: 'Invalid JSON body' });
    const oversized = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: 'x'.repeat(1024 * 1024) }) });
    assert.equal(oversized.status, 413);

    const trial = await login();
    assert.equal(trial.status, 200);
    const trialBody = await trial.json() as Record<string, unknown>;
    assert.equal('accessToken' in trialBody, false, 'the session token is never exposed in the response body');
    const trialSetCookie = trial.headers.getSetCookie();
    const sessionCookie = trialSetCookie.find(value => value.startsWith('rm_session='));
    const csrfCookie = trialSetCookie.find(value => value.startsWith('rm_csrf='));
    assert(sessionCookie, 'login sets the HttpOnly session cookie');
    assert.match(sessionCookie, /HttpOnly/i);
    assert.match(sessionCookie, /SameSite=Lax/i);
    assert.match(sessionCookie, /Path=\//);
    assert.equal(Boolean(csrfCookie), true, 'login sets the CSRF double-submit cookie');
    const sessionValue = sessionCookie!.split(';')[0];
    const csrfPair = csrfCookie!.split(';')[0];
    const csrfValue = decodeURIComponent(csrfPair.split('=')[1]);
    const cookie = `${sessionValue}; ${csrfPair}`;
    const me = () => fetch(`${base}/auth/me`, { headers: { cookie } });
    assert.equal((await me()).status, 200);
    // Cookie-authenticated writes need the CSRF header matching the readable cookie; reads do not.
    const forged = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { cookie } });
    assert.equal(forged.status, 403);
    assert.equal((await forged.json() as { code?: string }).code, 'CSRF_INVALID');
    assert.equal((await fetch(`${base}/auth/logout`, { method: 'POST', headers: { cookie, 'x-csrf-token': 'not-the-cookie' } })).status, 403);
    // A valid CSRF header sent from a foreign Origin (or marked cross-site by the browser) is still refused.
    assert.equal((await fetch(`${base}/auth/logout`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfValue, origin: 'https://evil.example' } })).status, 403);
    assert.equal((await fetch(`${base}/auth/logout`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfValue, 'sec-fetch-site': 'cross-site' } })).status, 403);
    // Even an origin the CORS layer permits (another local port) is not the host serving the request nor a configured app origin: CSRF validation refuses it.
    const foreignAllowedOrigin = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfValue, origin: 'http://127.0.0.1:3001' } });
    assert.equal(foreignAllowedOrigin.status, 403);
    assert.equal((await foreignAllowedOrigin.json() as { code?: string }).code, 'CSRF_INVALID');
    // Origin of the host serving the request is accepted; so is a configured app origin.
    const sameHostOrigin = new URL(base).origin;
    const migrate = await fetch(`${base}/auth/refresh`, { method: 'POST', headers: { authorization: `Bearer ${decodeURIComponent(sessionValue.split('=')[1])}`, origin: sameHostOrigin } });
    assert.equal(migrate.status, 200, 'a legacy bearer token can be exchanged for a cookie session with the same host origin');
    assert.match(migrate.headers.getSetCookie().join('\n'), /rm_session=.*HttpOnly/i);
    const loggedOut = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfValue, origin: sameHostOrigin } });
    assert.equal(loggedOut.status, 204);
    assert.match(loggedOut.headers.getSetCookie().join('\n'), /rm_session=;.*HttpOnly/i);
    assert.equal((await me()).status, 401, 'logout revokes the session immediately');
    authVersion = 0;
    authVersion = 1;
    assert.equal((await me()).status, 401, 'changing the credential version revokes existing sessions');
    authVersion = 0;
    tenantId = null;
    assert.equal((await login()).status, 401);
    assert.equal((await me()).status, 403);
    tenantId = 'tenant-1';
    tenantStatus = 'ACTIVE';
    assert.equal((await login()).status, 200);
    for (const status of ['SUSPENDED', 'BLOCKED']) {
      tenantStatus = status;
      assert.equal((await login()).status, 401);
      assert.equal((await me()).status, 403);
    }
    tenantStatus = 'TRIAL';
    accountStatus = 'BLOCKED';
    assert.equal((await login()).status, 401);
    assert.equal((await me()).status, 401);
    accountStatus = 'ACTIVE';
    databaseFails = true;
    const failure = await me();
    assert.equal(failure.status, 500);
    assert.deepEqual(await failure.json(), { message: 'Internal server error' });
    databaseFails = false;
    let response: Response | undefined;
    for (let i = 0; i < 12; i++) {
      response = await login();
      if (response.status === 429) break;
    }
    assert.equal(response?.status, 429);
    assert.equal(response?.headers.get('x-ratelimit-limit'), null);
    assert(response?.headers.get('ratelimit'));
    assert.equal((await fetch(`${base}/health`)).status, 200);
    // The same assertion as before (some of the burst is throttled), sent in batches: 300 simultaneous
    // connections against a loopback listener get refused by the Windows backlog itself, which would report an
    // infrastructure ECONNREFUSED instead of the throttle the API actually applies.
    const apiLimitResponses: Response[] = [];
    for (let batch = 0; batch < 6; batch++) {
      apiLimitResponses.push(...await Promise.all(Array.from({ length: 50 }, () => fetch(`${base}/not-a-route`))));
    }
    assert(apiLimitResponses.some(result => result.status === 429));
    assert.equal((await fetch(`${base}/health`)).status, 200, 'the host health check is never throttled');
  } finally {
    (prisma.user as any).findUnique = originalFindUnique;
    (prisma.user as any).update = originalUpdate;
    (prisma.auditLog as any).create = originalAuditCreate;
    (prisma as any).$queryRaw = originalQueryRaw;
    restoreGroups();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await prisma.$disconnect();
  }
});
