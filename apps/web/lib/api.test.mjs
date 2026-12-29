import assert from 'node:assert/strict';
import test from 'node:test';

function setup(pathname, token = 'tok') {
  const store = new Map(token ? [['rm_restaurant_user', '{}']] : []);
  const replaced = [];
  const cookies = token ? [`rm_csrf=csrf-test-token`] : [];
  globalThis.window = { location: { pathname, replace: url => replaced.push(url) } };
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, removeItem: key => store.delete(key), setItem: (key, value) => store.set(key, value) };
  globalThis.document = { get cookie() { return cookies.join('; '); }, set cookie(value) { cookies.push(String(value)); } };
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Invalid or expired token' }), { status: 401 });
  return { store, replaced, document: globalThis.document, cookies };
}

test('401 on the login screen or on public calls never redirects', async () => {
  const { api, publicApi } = await import('./api.ts');
  const login = setup('/login');
  await assert.rejects(api('/auth/me'), { status: 401 });
  assert.deepEqual(login.replaced, []);
  const page = setup('/downloads');
  await assert.rejects(publicApi('/auth/login', { method: 'POST', body: '{}' }), { status: 401 });
  assert.deepEqual(page.replaced, []);
  assert.equal(page.store.has('rm_restaurant_token'), false, 'the session token is never kept in localStorage');
});

test('401 on an authenticated call clears the session and redirects to /login once', async () => {
  const { api } = await import('./api.ts');
  const { store, replaced, document } = setup('/downloads');
  await assert.rejects(api('/auth/me'), { status: 401 });
  await assert.rejects(api('/settings'), { status: 401 });
  assert.deepEqual(replaced, ['/login']);
  assert.equal(store.size, 0);
  assert.match(document.cookie, /Max-Age=0/);
  assert.equal(document.cookie.includes('rm_csrf=tok'), false, 'no token is ever written to a script-readable cookie');
});

function answerWith(status, body, headers = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), headers: init.headers ?? {} }); return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } }); };
  return calls;
}

test('refusals of the permission engine become a readable Portuguese message; other 403s keep their own text', async () => {
  const { api } = await import('./api.ts');
  setup('/pdv');
  answerWith(403, { message: 'Insufficient permissions', code: 'PERMISSION_DENIED', permission: 'pdv.release:approve' });
  await assert.rejects(api('/orders/1/status', { method: 'PATCH', body: '{}' }), error => error.status === 403 && error.message === 'Seu perfil não tem permissão para esta ação (Liberações no PDV sem senha do administrador — Aprovar).' && error.payload.code === 'PERMISSION_DENIED');
  answerWith(403, { message: 'Insufficient permissions', code: 'PERMISSION_DENIED', permission: 'not.a:permission' });
  await assert.rejects(api('/x'), { message: 'Seu perfil não tem permissão para esta ação.' });
  answerWith(403, { message: 'Insufficient permissions', code: 'ROUTE_NOT_AUTHORIZED' });
  await assert.rejects(api('/anything'), { message: 'Seu perfil não tem permissão para esta ação.' });
  answerWith(403, { message: 'Insufficient permissions' });
  await assert.rejects(api('/legacy'), { message: 'Seu perfil não tem permissão para esta ação.' });
  answerWith(403, { message: 'Você não pode conceder permissões que não possui.', code: 'ESCALATION' });
  await assert.rejects(api('/access/groups'), { message: 'Você não pode conceder permissões que não possui.' });
  answerWith(403, { message: 'Tenant is not active' });
  await assert.rejects(api('/orders'), { message: 'Tenant is not active' });
});

test('the unit chosen by a roaming user travels in every authenticated call, never in public ones, and is forgotten when the API refuses it', async () => {
  const { api, publicApi, selectUnit, selectedUnit, storedUser, endSession, unitStorageKey } = await import('./api.ts');
  const { store } = setup('/pdv');
  selectUnit('11111111-1111-4111-8111-111111111111');
  let calls = answerWith(200, { items: [] });
  await api('/orders'); await publicApi('/store/menu');
  assert.equal(calls[0].headers['X-Unit-Id'], '11111111-1111-4111-8111-111111111111');
  assert.equal(calls[0].headers.Authorization, undefined, 'the session travels only in the HttpOnly cookie');
  assert.equal(calls[1].headers['X-Unit-Id'], undefined, 'public calls never carry the unit or the token');
  store.set('rm_restaurant_user', JSON.stringify({ id: 'u1', unitId: null, role: 'MANAGER' }));
  assert.equal(storedUser().unitId, '11111111-1111-4111-8111-111111111111', 'screens work in the chosen unit');
  store.set('rm_restaurant_user', JSON.stringify({ id: 'u1', unitId: 'home', role: 'MANAGER' }));
  assert.equal(storedUser().unitId, 'home', 'a user with a unit of their own keeps it');
  answerWith(403, { message: 'Unidade não liberada para o grupo', code: 'UNIT_NOT_ALLOWED' });
  await assert.rejects(api('/orders'), { message: 'Unidade não liberada para o grupo' });
  assert.equal(selectedUnit(), null, 'a refused unit is dropped so the next calls use the default one');
  selectUnit('22222222-2222-4222-8222-222222222222'); assert.equal(store.get(unitStorageKey), '22222222-2222-4222-8222-222222222222');
  globalThis.fetch = async () => new Response('{}', { status: 401 });
  await assert.rejects(api('/orders'), { status: 401 });
  assert.equal(store.has(unitStorageKey), false, 'signing out forgets the unit'); void endSession;
});

test('API unreachable (network failure) gives a readable message, keeps the session and never redirects; a 503 without body says the service is unavailable', async () => {
  const { api, publicApi } = await import('./api.ts');
  const { store, replaced } = setup('/command-center');
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(api('/command-center/overview'), error => error.status === 0 && error.message === 'Não foi possível conectar ao servidor do RM. Verifique sua conexão e tente novamente.');
  assert.equal(store.has('rm_restaurant_user'), true, 'an unreachable API does not end the session');
  assert.deepEqual(replaced, [], 'no redirect on a network failure');
  await assert.rejects(publicApi('/auth/login', { method: 'POST', body: '{}' }), { status: 0, message: 'Não foi possível conectar ao servidor do RM. Verifique sua conexão e tente novamente.' });
  // 503 from the gateway/proxy with an empty (non-JSON) body: no session drop, message names the outage and the status.
  globalThis.fetch = async () => new Response('<html>Service Unavailable</html>', { status: 503, headers: { 'content-type': 'text/html' } });
  await assert.rejects(api('/command-center/overview'), error => error.status === 503 && error.message === 'O serviço está temporariamente indisponível (HTTP 503). Tente novamente em instantes.');
  assert.equal(store.has('rm_restaurant_user'), true, 'a 503 does not end the session');
  assert.deepEqual(replaced, []);
  // A 502 with no body behaves the same; a plain 500 without message keeps the generic text (never a false "unavailable").
  globalThis.fetch = async () => new Response('', { status: 502 });
  await assert.rejects(api('/x'), { status: 502, message: 'O serviço está temporariamente indisponível (HTTP 502). Tente novamente em instantes.' });
  globalThis.fetch = async () => new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } });
  await assert.rejects(api('/x'), { status: 500, message: 'Falha ao comunicar com a API' });
});

test('a token left in localStorage by an older build is exchanged for the cookie session and erased', async () => {
  const { migrateLegacySession } = await import('./api.ts');
  const { store } = setup('/login');
  store.set('rm_restaurant_token', 'legacy-token');
  const calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return new Response(null, { status: 204 }); };
  assert.equal(await migrateLegacySession(), true);
  assert.equal(calls[0].url, '/api-proxy/auth/refresh');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.credentials, 'same-origin');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer legacy-token');
  assert.equal(store.has('rm_restaurant_token'), false, 'the legacy token is erased after the exchange');
  store.set('rm_admin_token', 'expired');
  globalThis.fetch = async () => new Response('{}', { status: 401 });
  assert.equal(await migrateLegacySession(), false);
  assert.equal(store.has('rm_admin_token'), false, 'a rejected legacy token is erased too');
  const before = calls.length;
  assert.equal(await migrateLegacySession(), false);
  assert.equal(calls.length, before, 'without a legacy token there is no extra network call');
});

test('the permission version of every answer reaches the listener, even a refusal; answers without it are ignored', async () => {
  const { api, onAccessVersion } = await import('./api.ts');
  setup('/pdv');
  const seen = []; onAccessVersion(version => seen.push(version));
  answerWith(200, {}, { 'x-access-version': '7' }); await api('/orders');
  answerWith(403, { message: 'Insufficient permissions', code: 'PERMISSION_DENIED' }, { 'x-access-version': '8' }); await assert.rejects(api('/users'));
  answerWith(200, {}); await api('/orders');
  answerWith(200, {}, { 'x-access-version': 'abc' }); await api('/orders');
  onAccessVersion(null);
  assert.deepEqual(seen, [7, 8]);
});
