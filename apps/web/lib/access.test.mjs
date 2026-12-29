import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canOpen, holds, holdsAny, permissionLabel, roams, screenPermission, screenPermissionOfHref, settingsPermission } from './access.ts';
import { menuGroups, topTabs } from './menu-catalog.ts';
import { isMasterOnlyPath, isPublicPath } from './session-guard.ts';
import generated from './access-screens.generated.json' with { type: 'json' };

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const units = { scope: 'ALL_UNITS', unitIds: [], crossUnitRead: false, consolidatedReports: false };
const grant = (...permissions) => ({ version: 1, fullAccess: false, permissions, group: null, units });
const ADMIN = { ...grant(), fullAccess: true };

test('a screen is found by its exact address first (path?name=value), then by the bare path; unknown screens are not classified', () => {
  assert.equal(screenPermission('/pdv'), 'pdv:view');
  assert.equal(screenPermission('/pdv/'), 'pdv:view', 'a trailing slash changes nothing');
  assert.equal(screenPermission('/financial', '?type=EXPENSE'), 'financial.payables:view');
  assert.equal(screenPermission('/financial', '?type=INCOME'), 'financial.receivables:view');
  assert.equal(screenPermission('/financial'), 'financial:view');
  assert.equal(screenPermission('/settings', '?tab=fiscal'), 'fiscal.settings:view');
  assert.equal(screenPermission('/settings', '?tab=unknown'), 'settings.company:view', 'an unknown tab falls back to the page');
  assert.equal(screenPermission('/reports', '?r=sales'), screenPermissionOfHref('/reports?r=sales'));
  assert.equal(screenPermission('/dashboard'), null, 'open to everyone');
  assert.equal(screenPermission('/settings', '?tab=appearance'), null);
  assert.equal(screenPermission('/not-a-screen'), undefined);
});

test('holding a permission: the full-access group has everything, a broader permission covers its filtered views, nothing is assumed while unknown', () => {
  assert.equal(holds(null, 'pdv:view'), false);
  assert.equal(holds(undefined, 'pdv:view'), false);
  assert.equal(holds(ADMIN, 'anything.new:configure'), true, 'including permissions created in the future');
  assert.equal(holds(grant('pdv:view'), 'pdv:view'), true);
  assert.equal(holds(grant('pdv:view'), 'cash:view'), false);
  assert.equal(holds(grant('financial:view'), 'financial.payables:view'), true, 'consolidated financial also opens the filtered view');
  assert.equal(holds(grant('financial.payables:view'), 'financial:view'), false, 'but not the other way round');
  assert.equal(holdsAny(grant('cash:view'), ['pdv:view', 'cash:view']), true);
  assert.equal(holdsAny(grant(), []), false);
});

test('opening a screen: universal ones always, catalogued ones by permission, uncatalogued ones only for the full-access group', () => {
  assert.equal(canOpen(null, '/dashboard'), true, 'the common screens never wait for permissions');
  assert.equal(canOpen(null, '/pdv'), false);
  assert.equal(canOpen(grant('pdv:view'), '/pdv'), true);
  assert.equal(canOpen(grant('pdv:view'), '/cash'), false);
  assert.equal(canOpen(grant('pdv:view'), '/not-a-screen'), false, 'deny by default');
  assert.equal(canOpen(ADMIN, '/not-a-screen'), true);
  assert.equal(canOpen(grant('access.groups:view'), '/users?tab=groups'), true);
  assert.equal(canOpen(grant('users:view'), '/users?tab=groups'), false, 'the tab decides, not just the page');
});

test('only users without a unit of their own, in a group that operates in selected units, choose a unit', () => {
  const selected = { ...grant(), units: { ...units, scope: 'SELECTED_UNITS', unitIds: ['a', 'b'] } };
  assert.equal(roams(selected, null), true);
  assert.equal(roams(selected, 'home'), false);
  assert.equal(roams(grant(), null), false);
  assert.equal(roams(null, null), false);
  assert.equal(roams({ ...selected, units: { ...selected.units, unitIds: [] } }, null), false);
});

test('every screen is classified: public, master-only, open to everyone or mapped to a permission (a new page cannot slip in unprotected)', () => {
  const masterOnly = new Set(menuGroups.flatMap(group => group.items).filter(item => item.masterOnly).map(item => item.href.split('?')[0]));
  const pages = readdirSync(join(web, 'app')).filter(name => statSync(join(web, 'app', name)).isDirectory() && existsSync(join(web, 'app', name, 'page.tsx')));
  assert.ok(pages.length > 50, 'the app directory was read');
  const unclassified = pages.map(name => `/${name}`).filter(path => !isPublicPath(path) && !isMasterOnlyPath(path) && !masterOnly.has(path) && screenPermission(path) === undefined && !Object.keys(generated.screens).some(key => key.startsWith(`${path}/`) || key.startsWith(`${path}?`)));
  assert.deepEqual(unclassified, [], 'declare the screen in apps/api/src/lib/access/catalog and run: node --import tsx scripts/generate-access-screens.mjs');
  for (const specialist of readdirSync(join(web, 'app', 'ai')).filter(name => name === '[domain]')) assert.ok(specialist);
  for (const domain of ['finance', 'stock', 'profit', 'sales', 'purchasing', 'customers', 'delivery', 'production', 'waste', 'management']) assert.ok(screenPermission(`/ai/${domain}`), `/ai/${domain}`);
});

test('master-only menu screens are blocked in the restaurant app, except support shared with tenants', () => {
  for (const item of menuGroups.flatMap(group => group.items).filter(entry => entry.masterOnly)) {
    const path = item.href.split('?')[0];
    if (path === '/support') continue;
    assert.equal(isMasterOnlyPath(path), true, `${path} must be master-only`);
  }
});

test('every entry of the menu, the shortcuts and the settings tabs resolves to a permission', () => {
  for (const item of [...menuGroups.flatMap(group => group.items).filter(entry => !entry.masterOnly), ...topTabs]) assert.notEqual(screenPermissionOfHref(item.href), undefined, `${item.label} (${item.href}) has no permission`);
  const tabs = ['company', 'appearance', 'menuLayout', 'hours', 'fulfillment', 'store', 'products', 'orders', 'pdv', 'scale', 'printing', 'ticket', 'orderStatuses', 'financial', 'fiscal'];
  for (const tab of tabs) assert.notEqual(screenPermission('/settings', `?tab=${tab}`), undefined, `settings tab ${tab}`);
  for (const [section, permission] of Object.entries(generated.settingsSections)) assert.ok(permission && permission.endsWith(':configure'), `PUT /settings/${section} is not classified (only the full-access group could save it)`);
  assert.equal(settingsPermission('pdv'), 'settings.pdv:configure');
  assert.equal(settingsPermission('nope'), null);
});

test('permission keys written in the screens exist in the catalog (a typo would silently lock a button)', () => {
  const walk = directory => readdirSync(directory).flatMap(name => {
    const path = join(directory, name);
    if (name === 'node_modules' || name === '.next') return [];
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.generated.json') ? [path] : [];
  });
  const pattern = /['"`]([a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*:(?:view|query|create|register|edit|delete|print|export|approve|cancel|finalize|reopen|manage|configure))['"`]/g;
  const unknown = [];
  let found = 0;
  for (const file of [...walk(join(web, 'app')), ...walk(join(web, 'components')), ...walk(join(web, 'lib'))]) {
    for (const match of readFileSync(file, 'utf8').matchAll(pattern)) { found += 1; if (permissionLabel(match[1]) === match[1]) unknown.push(`${file.replace(`${web}/`, '')}: ${match[1]}`); }
  }
  assert.ok(found > 15, 'the screens use permissions');
  assert.deepEqual(unknown, []);
});

test('permission names are readable: "Recurso — Ação"', () => {
  assert.equal(permissionLabel('pdv.release:approve'), 'Liberações no PDV sem senha do administrador — Aprovar');
  assert.equal(permissionLabel('settings.company:configure').endsWith('— Configurar'), true);
  assert.equal(permissionLabel('not.a:permission'), 'not.a:permission');
});
