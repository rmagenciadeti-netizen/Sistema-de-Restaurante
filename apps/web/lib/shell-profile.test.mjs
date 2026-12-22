import assert from 'node:assert/strict';
import test from 'node:test';

// The shell profile store: the menu is built from the last known data and refined silently; a transient failure never shrinks it.
const storage = new Map();
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) };
globalThis.window = globalThis;
let answers = {};
const calls = [];
globalThis.fetch = async url => {
  const path = String(url).split('/api-proxy')[1] ?? String(url);
  calls.push(path);
  const answer = answers[path];
  if (answer === 'network') throw new TypeError('network down');
  return { status: answer.status ?? 200, ok: (answer.status ?? 200) < 400, headers: { get: name => answer.headers?.[name] ?? null }, json: async () => answer.body ?? {} };
};

const { hydrateShellProfile, refreshShellProfile, getShellProfile, resetShellProfile } = await import('./shell-profile.ts');
const { api, userStorageKey, unitStorageKey, tokenStorageKey } = await import('./api.ts');
const access = (version = 1, extra = {}) => ({ version, fullAccess: false, permissions: ['pdv:view', 'orders:query'], group: { id: 'g1', name: 'Caixa', color: null, icon: null, systemKey: 'CASHIER' }, units: { scope: 'ALL_UNITS', unitIds: [], crossUnitRead: false, consolidatedReports: false }, ...extra });
const settings = { settings: { menuLayout: { hidden: ['/crm'] }, company: { sidebarLayout: 'COMPACT' }, hours: { mode: 'OPEN', weekly: [], timezone: 'America/Sao_Paulo' } } };
const full = () => ({
  '/auth/me': { body: { user: { tenant: { name: 'Casa Teste', license: null }, enabledModules: ['pos', 'financial'], access: access() } } },
  '/ai/domains': { body: { available: [{ key: 'sales' }, { key: 'stock' }] } },
  '/settings': { body: settings },
});

test('a cold start has no profile (placeholders), then the answers fill it once', async () => {
  storage.set(userStorageKey, JSON.stringify({ id: 'u1' })); resetShellProfile(); hydrateShellProfile();
  assert.equal(getShellProfile().ready, false); assert.equal(getShellProfile().enabledModules, undefined);
  answers = full(); await refreshShellProfile();
  const profile = getShellProfile();
  assert.deepEqual([profile.ready, profile.enabledModules, profile.aiDomains, profile.menuHidden, profile.sidebarLayout, profile.tenant?.name], [true, ['pos', 'financial'], ['sales', 'stock'], ['/crm'], 'COMPACT', 'Casa Teste']);
});

test('a reload starts from the last known profile (final menu on the first paint) and refreshes silently', async () => {
  storage.set(userStorageKey, JSON.stringify({ id: 'u1' })); resetShellProfile(); hydrateShellProfile(); answers = full(); await refreshShellProfile();
  // A page reload loses module state but keeps localStorage: a fresh instance of the store must already know the profile, without any request.
  // Memory is wiped but the cached entry is put back: that is exactly what a page reload leaves behind.
  const saved = [...storage.entries()].filter(([key]) => key.startsWith('rm_shell_profile:'));
  resetShellProfile(); for (const [key, value] of saved) storage.set(key, value);
  const requests = calls.length;
  hydrateShellProfile();
  const profile = getShellProfile();
  assert.deepEqual([profile.ready, profile.enabledModules, profile.aiDomains, profile.menuHidden], [true, ['pos', 'financial'], ['sales', 'stock'], ['/crm']]);
  assert.equal(calls.length, requests, 'hydration is local');
  const key = [...storage.keys()].find(item => item.startsWith('rm_shell_profile:'));
  assert.ok(key); assert.ok(!/token|password/i.test(storage.get(key)), 'only menu data is cached');
});

test('a transient failure keeps what was known; a definitive 403 on AI means none; another user never sees it', async () => {
  storage.set(userStorageKey, JSON.stringify({ id: 'u2' })); resetShellProfile(); hydrateShellProfile();
  answers = full(); await refreshShellProfile();
  const known = getShellProfile();
  answers = { '/auth/me': 'network', '/ai/domains': 'network', '/settings': { status: 500 } };
  const originalSetTimeout = globalThis.setTimeout; globalThis.setTimeout = fn => originalSetTimeout(fn, 0);
  try { await refreshShellProfile(); } finally { globalThis.setTimeout = originalSetTimeout; }
  const after = getShellProfile();
  assert.deepEqual([after.enabledModules, after.aiDomains, after.menuHidden], [known.enabledModules, known.aiDomains, known.menuHidden], 'nothing shrinks because the network blinked');
  answers = { ...full(), '/ai/domains': { status: 403, body: { message: 'forbidden' } } }; await refreshShellProfile();
  assert.deepEqual(getShellProfile().aiDomains, [], 'a real denial removes the specialists');
  storage.set(userStorageKey, JSON.stringify({ id: 'u3' })); hydrateShellProfile();
  assert.equal(getShellProfile().ready, false); assert.equal(getShellProfile().aiDomains, null, 'the profile of another user is not reused');
});

test('permissions are cached with the profile; a cache from before permissions existed is not trusted', async () => {
  storage.set(userStorageKey, JSON.stringify({ id: 'u4' })); resetShellProfile(); hydrateShellProfile(); answers = full(); await refreshShellProfile();
  assert.deepEqual(getShellProfile().access?.permissions, ['pdv:view', 'orders:query']);
  const key = [...storage.keys()].find(item => item.startsWith('rm_shell_profile:') && item.endsWith(':u4'));
  const cached = JSON.parse(storage.get(key));
  resetShellProfile(); storage.set(key, JSON.stringify(cached)); hydrateShellProfile();
  assert.deepEqual([getShellProfile().ready, getShellProfile().access?.group?.name], [true, 'Caixa'], 'a reload already knows the permissions');
  delete cached.access; resetShellProfile(); storage.set(key, JSON.stringify(cached)); hydrateShellProfile();
  assert.deepEqual([getShellProfile().ready, getShellProfile().access], [false, null], 'without permissions the shell waits for the fresh profile');
});

test('a newer permission version announced by any answer refreshes the profile once; the same version does not loop', async () => {
  storage.set(tokenStorageKey, 'tok'); storage.set(userStorageKey, JSON.stringify({ id: 'u5' })); resetShellProfile(); hydrateShellProfile(); answers = full(); await refreshShellProfile();
  assert.equal(getShellProfile().access?.version, 1);
  const before = calls.filter(path => path === '/auth/me').length;
  answers = { ...full(), '/auth/me': { body: { user: { enabledModules: null, access: access(2, { permissions: ['pdv:view'] }) } } }, '/units': { body: { items: [] }, headers: { 'x-access-version': '1' } } };
  await api('/units');
  assert.equal(calls.filter(path => path === '/auth/me').length, before, 'the same version changes nothing');
  answers['/units'] = { body: { items: [] }, headers: { 'x-access-version': '2' } };
  await api('/units');
  for (let turn = 0; turn < 50 && getShellProfile().access?.version !== 2; turn += 1) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(getShellProfile().access?.permissions, ['pdv:view'], 'the new permissions arrive without the user doing anything');
  assert.equal(getShellProfile().access?.version, 2);
  await api('/units'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.filter(path => path === '/auth/me').length, before + 1, 'once the version matches nothing else is requested');
  storage.delete(tokenStorageKey);
});

test('the unit a roaming user chose is kept only while the group still operates in it', async () => {
  storage.set(userStorageKey, JSON.stringify({ id: 'u6' })); resetShellProfile(); hydrateShellProfile();
  const roaming = access(1, { units: { scope: 'SELECTED_UNITS', unitIds: ['a', 'b'], crossUnitRead: false, consolidatedReports: false } });
  storage.set(unitStorageKey, 'b'); answers = { ...full(), '/auth/me': { body: { user: { unitId: null, access: roaming } } } }; await refreshShellProfile();
  assert.equal(storage.get(unitStorageKey), 'b');
  answers = { ...full(), '/auth/me': { body: { user: { unitId: null, access: access(2, { units: { ...roaming.units, unitIds: ['a'] } }) } } } }; await refreshShellProfile();
  assert.equal(storage.get(unitStorageKey), undefined, 'a unit the group no longer has is forgotten');
  storage.set(unitStorageKey, 'a'); answers = { ...full(), '/auth/me': { body: { user: { unitId: 'home', access: roaming } } } }; await refreshShellProfile();
  assert.equal(storage.get(unitStorageKey), undefined, 'a user with a unit of their own never roams');
});

test('nome fantasia do próprio estabelecimento vem do /settings e atualiza ao salvar a empresa', async () => {
  const { patchShellCompany } = await import('./shell-profile.ts');
  storage.set(userStorageKey, JSON.stringify({ id: 'u7' })); resetShellProfile(); hydrateShellProfile();
  const withCompany = { settings: { menuLayout: { hidden: [] }, company: { sidebarLayout: 'CLASSIC', tradeName: 'Nosso Sabor Pastelaria', legalName: 'LUCAS FELIPE LTDA', document: '68.299.140/0001-00' }, hours: { mode: 'OPEN', weekly: [], timezone: 'America/Sao_Paulo' } } };
  answers = { ...full(), '/settings': { body: withCompany } }; await refreshShellProfile();
  const profile = getShellProfile();
  assert.deepEqual([profile.tradeName, profile.legalName, profile.document], ['Nosso Sabor Pastelaria', 'LUCAS FELIPE LTDA', '68.299.140/0001-00']);
  patchShellCompany({ tradeName: 'Hamburgueria' });
  assert.equal(getShellProfile().tradeName, 'Hamburgueria');
  patchShellCompany({ tradeName: '   ', legalName: '' });
  assert.deepEqual([getShellProfile().tradeName, getShellProfile().legalName], [null, null]);
});
