import assert from 'node:assert/strict';
import test from 'node:test';
import { aiDomainOfHref, hrefVisible, menuCatalog, menuGroups } from './menu-catalog.ts';

const units = { scope: 'ALL_UNITS', unitIds: [], crossUnitRead: false, consolidatedReports: false };
const grant = (...permissions) => ({ version: 1, fullAccess: false, permissions, group: null, units });
const ADMIN = { version: 1, fullAccess: true, permissions: [], group: null, units };

test('"Integração e Migração" is a master-only group that points at the migration screen', () => {
  const group = menuGroups.find(item => item.title === 'Integração e Migração');
  assert.ok(group, 'group exists');
  assert.deepEqual(group.items.map(item => item.href), ['/migrations', '/platform-services']);
  assert.ok(group.items.every(item => item.masterOnly), 'every item is restricted to the Painel Admin');
  assert.equal(menuGroups.filter(item => item.items.some(entry => entry.href === '/migrations')).length, 1, 'listed exactly once');
});

test('"Gestão de contratos" is master-only and lists every contract area plus the signatures panel', () => {
  const group = menuGroups.find(item => item.title === 'Gestão de contratos');
  assert.ok(group, 'group exists');
  assert.deepEqual(group.items.map(item => item.href), ['/contracts', ...['DRAFT', 'AWAITING_SIGNATURE', 'SIGNED', 'REFUSED', 'EXPIRED', 'CANCELLED', 'ADDENDA', 'history', 'template'].map(tab => `/contracts?tab=${tab}`), '/signatures']);
  assert.ok(group.items.every(item => item.masterOnly), 'never offered to restaurant users');
  assert.equal(menuCatalog.some(item => item.href.startsWith('/contracts') || item.href.startsWith('/signatures')), false);
});

test('restaurant menus never offer the migration screen', () => {
  assert.equal(menuCatalog.some(item => item.href.startsWith('/migrations') || item.href.startsWith('/platform-services')), false);
  const restaurantVisible = menuGroups.flatMap(group => group.items.filter(item => !item.masterOnly));
  assert.equal(restaurantVisible.some(item => item.href.startsWith('/migrations')), false);
});

test('RM Intelligence entries: one central + ten specialists, shown only for what the server lists for the profile', () => {
  const group = menuGroups.find(item => item.title === 'RM INTELLIGENCE');
  assert.deepEqual(group.items.map(item => item.href).filter(href => href.startsWith('/ai')), ['/ai', '/ai/finance', '/ai/stock', '/ai/profit', '/ai/sales', '/ai/purchasing', '/ai/customers', '/ai/delivery', '/ai/production', '/ai/waste', '/ai/management']);
  assert.equal(menuGroups.filter(item => /intell?ig/i.test(item.title)).length, 1, 'a single RM Intelligence module, no duplicated group');
  assert.equal(new Set(group.items.map(entry => entry.href)).size, group.items.length, 'no entry is listed twice inside RM Intelligence');
  const elsewhere = menuGroups.filter(item => item !== group).flatMap(item => item.items.map(entry => entry.href));
  assert.equal(group.items.filter(entry => elsewhere.includes(entry.href)).length, 0, 'RM Intelligence entries are not repeated in other groups');
  assert.equal(aiDomainOfHref('/ai'), 'central'); assert.equal(aiDomainOfHref('/ai/stock'), 'stock'); assert.equal(aiDomainOfHref('/airline'), null);
  const base = { enabledModules: null, access: grant('intelligence.stock:view', 'intelligence.production:view', 'intelligence.central:view') };
  assert.equal(hrefVisible('/ai/stock', { ...base, aiDomains: ['stock', 'production'] }), true);
  assert.equal(hrefVisible('/ai/finance', { ...base, aiDomains: ['stock', 'production'] }), false, 'no link that ends in a predictable 403');
  assert.equal(hrefVisible('/ai', { ...base, aiDomains: [] }), false);
  assert.equal(hrefVisible('/ai/stock', { ...base, aiDomains: null }), false, 'hidden while loading');
});

test('licence and permission are separate checks and nothing flashes while they load', () => {
  const loading = { enabledModules: undefined, access: grant('profit:view'), aiDomains: null };
  assert.equal(hrefVisible('/profit', loading), false, 'a licensed-module screen is not offered before the licence is known');
  assert.equal(hrefVisible('/dashboard', loading), true, 'core screens stay');
  assert.equal(hrefVisible('/profit', { enabledModules: ['profit'], access: grant('profit:view'), aiDomains: [] }), true);
  assert.equal(hrefVisible('/profit', { enabledModules: ['pos'], access: grant('profit:view'), aiDomains: [] }), false, 'not contracted');
  assert.equal(hrefVisible('/profit', { enabledModules: ['profit'], access: grant('pdv:view'), aiDomains: [] }), false, 'contracted but the group cannot use it');
  assert.equal(hrefVisible('/profit', { enabledModules: ['profit'], access: ADMIN, aiDomains: [] }), true, 'the full-access group opens everything that is licensed');
  assert.equal(hrefVisible('/intelligence?tab=stock', { enabledModules: null, access: grant('pdv:view'), aiDomains: [] }), false);
  assert.equal(hrefVisible('/intelligence?tab=stock', { enabledModules: null, access: grant('intelligence.classic:view'), aiDomains: [] }), true, 'no licence row = unrestricted');
});

test('menus follow the permissions of the group, screen by screen, and wait for them', () => {
  const specialists = ['finance', 'stock', 'profit', 'sales', 'purchasing', 'customers', 'delivery', 'production', 'waste', 'management'];
  // enabledModules: the RM Central de Comando now requires an explicit module grant even without a licence row (§ legacy rule).
  // The context carries a fully contracted company (every module + the Central), exactly what the app sees for that tenant.
  const context = (access) => ({ enabledModules: ['pos', 'tables', 'delivery', 'inventory', 'financial', 'employees', 'kds', 'printing', 'whatsapp', 'marketing', 'fiscal', 'reports', 'integrations', 'intelligence', 'profit', 'network', 'command-center'], access, aiDomains: specialists });
  const visible = access => menuGroups.flatMap(group => group.items).filter(item => !item.masterOnly && hrefVisible(item.href, context(access))).map(item => item.href);
  assert.deepEqual(visible(null), ['/dashboard', '/settings?tab=appearance', '/downloads'], 'before the permissions are known only the screens open to everyone show');
  assert.deepEqual(visible(grant('pdv:view')), ['/dashboard', '/settings?tab=appearance', '/downloads'], 'a cash-desk permission opens no menu entry besides the common ones');
  assert.ok(visible(grant('products:view')).includes('/products'));
  assert.ok(!visible(grant('products:view')).includes('/categories'), 'only the screens the group holds');
  assert.ok(visible(grant('financial.payables:view')).includes('/financial?type=EXPENSE'), 'payables and receivables are separate screens');
  assert.ok(!visible(grant('financial.payables:view')).includes('/financial?type=INCOME'));
  assert.ok(visible(grant('financial:view')).includes('/financial?type=INCOME'), 'the consolidated financial permission also opens the filtered views');
  const everything = visible(ADMIN);
  assert.equal(everything.length, menuGroups.flatMap(group => group.items).filter(item => !item.masterOnly).length, 'the full-access group sees every restaurant entry');
});

test('the RM Central de Comando entry hides without an explicit module grant, even with the licence unknown', () => {
  const context = (enabledModules) => ({ enabledModules, access: grant('command-center:view'), aiDomains: [] });
  assert.equal(hrefVisible('/command-center', context(['command-center'])), true, 'granted + permission = visible');
  assert.equal(hrefVisible('/command-center', context(null)), false, 'legacy companies (no licence row) still need the explicit grant');
  assert.equal(hrefVisible('/command-center', context(undefined)), false, 'while the licence loads nothing flashes');
  assert.equal(hrefVisible('/command-center', context(['pos'])), false, 'another module contracted does not unlock it');
});
