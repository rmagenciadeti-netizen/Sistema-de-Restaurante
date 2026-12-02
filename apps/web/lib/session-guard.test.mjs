import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { guardSession, isMasterOnlyPath, isPublicPath, tokenExpired } from './session-guard.ts';

const jwt = (exp) => `h.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.s`;
const now = 1_800_000_000_000;
const valid = jwt(now / 1000 + 3600);
const request = (path, token) => new NextRequest(`http://localhost:3000${path}`, token ? { headers: { cookie: `rm_restaurant_token=${token}` } } : {});
const opts = (fetchImpl) => ({ cookieName: 'rm_restaurant_token', apiUrl: 'http://api/api/v1', fetchImpl, now });

test('public paths pass; protected pages without a session get a 307 to /login and the cookie is cleared', async () => {
  for (const path of ['/login', '/forgot-password', '/reset-password/abc', '/loja/meu-restaurante', '/m/token', '/assinar/aB3_-token']) assert.equal(await guardSession(request(path), opts(async () => { throw new Error('no call'); })), null);
  assert.ok(!isPublicPath('/downloads') && !isPublicPath('/login-evil') && !isPublicPath('/assinar-evil') && !isPublicPath('/contracts') && !isPublicPath('/signatures'));
  const response = await guardSession(request('/downloads'), opts(async () => { throw new Error('no call'); }));
  assert.equal(response.status, 307);
  assert.equal(response.headers.get('location'), 'http://localhost:3000/login');
  const forwarded = await guardSession(new NextRequest('http://localhost:3000/downloads', { headers: { host: 'localhost:3000', 'x-forwarded-host': 'app-3000.app.github.dev', 'x-forwarded-proto': 'https' } }), opts(async () => { throw new Error('no call'); }));
  assert.equal(forwarded.headers.get('location'), 'https://app-3000.app.github.dev/login');
  assert.match(response.headers.get('set-cookie'), /rm_restaurant_token=;.*Max-Age=0/i);
});

test('expired or malformed tokens are redirected without calling the API', async () => {
  assert.ok(tokenExpired(jwt(now / 1000 - 1), now) && tokenExpired('garbage', now) && !tokenExpired(valid, now));
  for (const token of [jwt(now / 1000 - 10), 'garbage']) {
    const response = await guardSession(request('/downloads', token), opts(async () => { throw new Error('no call'); }));
    assert.equal(response.status, 307);
  }
});

test('the API decides revoked sessions (401 -> redirect), valid ones continue and are cached, outages fail open', async () => {
  const token = jwt(now / 1000 + 7200);
  assert.equal((await guardSession(request('/dashboard', token), opts(async () => new Response('{}', { status: 401 })))).status, 307);
  let calls = 0;
  const ok = async (url, init) => { calls += 1; assert.equal(url, 'http://api/api/v1/auth/me'); assert.equal(init.headers.authorization, `Bearer ${valid}`); return new Response('{}', { status: 200 }); };
  assert.equal(await guardSession(request('/dashboard', valid), opts(ok)), null);
  assert.equal(await guardSession(request('/orders', valid), opts(ok)), null);
  assert.equal(calls, 1);
  assert.equal(await guardSession(request('/dashboard', jwt(now / 1000 + 9000)), opts(async () => { throw new Error('down'); })), null);
});

test('master-only screens are recognised so the restaurant app can answer 404', () => {
  assert.equal(isMasterOnlyPath('/migrations'), true);
  assert.equal(isMasterOnlyPath('/migrations/anything'), true);
  assert.equal(isMasterOnlyPath('/migrations-other'), false);
  assert.equal(isMasterOnlyPath('/financial'), false);
  for (const path of ['/contracts', '/contracts/6f1c', '/signatures']) assert.equal(isMasterOnlyPath(path), true, path);
  for (const path of ['/contracts-other', '/signatures-old', '/assinar/token']) assert.equal(isMasterOnlyPath(path), false, path);
});

const grant = (...permissions) => ({ version: 1, fullAccess: false, permissions, group: null, units: { scope: 'ALL_UNITS', unitIds: [], crossUnitRead: false, consolidatedReports: false } });
const me = (access, status = 200) => async () => new Response(JSON.stringify({ user: { role: 'CASHIER', access } }), { status });
const screens = (fetchImpl, at = now) => ({ ...opts(fetchImpl), now: at, screens: true });

test('with screens on, the address of a screen the group does not allow is sent to /acesso-negado; allowed and universal ones pass', async () => {
  const token = jwt(now / 1000 + 11_000);
  const cashier = me(grant('pdv:view', 'cash:view'));
  assert.equal(await guardSession(request('/pdv', token), screens(cashier)), null);
  assert.equal(await guardSession(request('/dashboard', token), screens(cashier)), null, 'open to everyone');
  assert.equal(await guardSession(request('/acesso-negado?from=%2Fusers', token), screens(cashier)), null, 'the denial page itself is never denied');
  const denied = await guardSession(request('/users?tab=history', token), screens(cashier));
  assert.equal(denied.status, 307);
  assert.equal(denied.headers.get('location'), 'http://localhost:3000/acesso-negado?from=%2Fusers%3Ftab%3Dhistory');
  assert.equal(denied.headers.get('cache-control'), 'no-store');
  assert.equal((await guardSession(request('/not-in-the-catalog', token), screens(cashier))).status, 307, 'a screen nobody classified is not opened');
  assert.equal((await guardSession(request('/settings?tab=fiscal', token), screens(cashier))).status, 307, 'the tab decides, not just the page');
});

test('the full-access group, the Master user and the admin app are not judged by screen; prefetching is never redirected', async () => {
  const token = jwt(now / 1000 + 12_000);
  const admin = me({ ...grant(), fullAccess: true });
  assert.equal(await guardSession(request('/not-in-the-catalog', token), screens(admin)), null);
  const master = jwt(now / 1000 + 13_000);
  assert.equal(await guardSession(request('/users', master), screens(me(null))), null, 'no permissions in the answer: the page and the API decide');
  const plain = jwt(now / 1000 + 14_000);
  assert.equal(await guardSession(request('/users', plain), opts(me(grant()))), null, 'screens off (admin panel): same as before');
  const cashier = jwt(now / 1000 + 15_000);
  const prefetch = new NextRequest('http://localhost:3000/users', { headers: { cookie: `rm_restaurant_token=${cashier}`, 'next-router-prefetch': '1' } });
  assert.equal(await guardSession(prefetch, screens(me(grant('pdv:view')))), null);
});

test('a denial is double-checked against fresh permissions, so a just-granted access opens without waiting', async () => {
  const token = jwt(now / 1000 + 16_000);
  let access = grant('pdv:view'); let calls = 0;
  const fetchImpl = async () => { calls += 1; return new Response(JSON.stringify({ user: { access } })); };
  assert.equal((await guardSession(request('/users', token), screens(fetchImpl, now))).status, 307, 'fresh answer, denied right away');
  assert.equal(calls, 1);
  access = grant('pdv:view', 'users:view');
  assert.equal(await guardSession(request('/users', token), screens(fetchImpl, now + 5_000)), null, 'cached copy said no, the fresh one says yes');
  assert.equal(calls, 2);
  access = grant('pdv:view');
  assert.equal(await guardSession(request('/users', token), screens(fetchImpl, now + 6_000)), null, 'an allowance already on record holds until the cached answer expires (the API enforces every request regardless)');
  assert.equal((await guardSession(request('/users', token), screens(fetchImpl, now + 21_000))).status, 307, 'once it expires the removal is seen');
});
