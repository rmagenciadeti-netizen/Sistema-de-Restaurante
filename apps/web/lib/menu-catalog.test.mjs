import assert from 'node:assert/strict';
import test from 'node:test';
import { aiDomainOfHref, hrefVisible, menuCatalog, menuGroups } from './menu-catalog.ts';
import { groupHasActiveRoute, isGroupExpanded, parseOpenGroups, sidebarGroupsKey, toggleOpenGroup } from './sidebar-groups.ts';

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
  // enabledModules: null mirrors a company without a licence row (unrestricted menus); the API still enforces each
  // module grant per request, and the boot provisioning seeds the command-center grant for active companies.
  const context = (access) => ({ enabledModules: null, access, aiDomains: specialists });
  const visible = access => menuGroups.flatMap(group => group.items).filter(item => !item.masterOnly && hrefVisible(item.href, context(access))).map(item => item.href);
  assert.deepEqual(visible(null), ['/dashboard', '/settings?tab=appearance', '/downloads'], 'before the permissions are known only the screens open to everyone show');
  assert.deepEqual(visible(grant('pdv:view')), ['/dashboard', '/pdv', '/settings?tab=appearance', '/downloads'], 'a cash-desk permission opens the PDV entry in Operação besides the common ones');
  assert.ok(visible(grant('products:view')).includes('/products'));
  assert.ok(!visible(grant('products:view')).includes('/categories'), 'only the screens the group holds');
  assert.ok(visible(grant('financial.payables:view')).includes('/financial?type=EXPENSE'), 'payables and receivables are separate screens');
  assert.ok(!visible(grant('financial.payables:view')).includes('/financial?type=INCOME'));
  assert.ok(visible(grant('financial:view')).includes('/financial?type=INCOME'), 'the consolidated financial permission also opens the filtered views');
  const everything = visible(ADMIN);
  assert.equal(everything.length, menuGroups.flatMap(group => group.items).filter(item => !item.masterOnly).length, 'the full-access group sees every restaurant entry');
});

test('the RM Central de Comando entry follows the module visibility of the menu', () => {
  // With a contracted company, the entry shows for the profile that holds the permission and hides without it.
  const context = (enabledModules, access) => ({ enabledModules, access, aiDomains: [] });
  assert.equal(hrefVisible('/command-center', context(['command-center'], ADMIN)), true, 'licensed + full access = visible');
  assert.equal(hrefVisible('/command-center', context(['command-center'], grant('command-center:view'))), true, 'licensed + view permission = visible');
  assert.equal(hrefVisible('/command-center', context(['command-center'], grant('pdv:view'))), false, 'licensed but the group cannot use it');
  assert.equal(hrefVisible('/command-center', context(['pos'], ADMIN)), false, 'another module contracted does not unlock it');
  assert.equal(hrefVisible('/command-center', context(undefined, ADMIN)), false, 'while the licence loads nothing flashes');
  // A company without a licence row (null) keeps the legacy unrestricted menu; the API still gates the grant.
  assert.equal(hrefVisible('/command-center', context(null, ADMIN)), true, 'legacy company: menu shows, the API enforces the provisioning');
});

test('sidebar areas group every module by business purpose without duplicates', () => {
  const groupOf = href => menuGroups.find(group => group.items.some(item => item.href === href))?.title;
  const hrefs = menuGroups.flatMap(group => group.items.map(item => item.href));
  assert.equal(new Set(hrefs).size, hrefs.length, 'no link appears in two groups');
  assert.equal(groupOf('/pdv'), 'Operação');
  assert.equal(groupOf('/command-center'), 'Central e Canais Digitais');
  assert.equal(groupOf('/store'), 'Central e Canais Digitais');
  assert.equal(groupOf('/delivery'), 'RM Delivery');
  assert.equal(groupOf('/couriers'), 'RM Delivery');
  assert.equal(groupOf('/carriers'), 'RM Delivery');
  assert.equal(groupOf('/reports?r=delivery-zones'), 'RM Delivery');
  assert.equal(groupOf('/settings?tab=fulfillment'), 'RM Delivery');
  assert.equal(groupOf('/financial?type=EXPENSE'), 'Gestão Financeira');
  assert.equal(groupOf('/reports?r=payables'), 'Gestão Financeira');
  assert.equal(groupOf('/reports?r=dre'), 'Gestão Financeira');
  assert.equal(groupOf('/customers'), 'Relacionamento e Clientes');
  assert.equal(groupOf('/reports?r=loyal-customers'), 'Relacionamento e Clientes');
  assert.equal(groupOf('/employees'), 'Gestão e Resultados');
  assert.equal(groupOf('/products'), 'Produtos e Suprimentos');
  const products = menuGroups.find(group => group.title === 'Produtos e Suprimentos').items.map(item => item.href);
  assert.ok(!products.includes('/store') && !products.includes('/carriers') && !products.includes('/settings?tab=fulfillment'), 'no storefront or delivery entries in Produtos e Suprimentos');
  const finance = menuGroups.find(group => group.title === 'Gestão Financeira').items.map(item => item.href);
  assert.ok(finance.every(href => !['/delivery', '/couriers', '/customers', '/employees', '/shifts', '/commissions'].includes(href)), 'Financeiro holds only financial screens');
});

test('sidebar groups collapse freely, including the group of the active page, and persist the manual choice', () => {
  const key = sidebarGroupsKey('user-1');
  assert.equal(key, 'rm_sidebar_open_groups:user-1');
  assert.deepEqual(parseOpenGroups(null), null, 'never chosen');
  assert.deepEqual(parseOpenGroups('[]'), [], 'all groups closed is a real choice');
  assert.deepEqual(parseOpenGroups('["RM Comunicação"]'), ['RM Comunicação']);
  assert.deepEqual(parseOpenGroups('not-json'), null);

  // Before any manual choice only the group of the active page starts open; the active group is never forced open.
  assert.equal(isGroupExpanded({ title: 'RM Comunicação', activeGroup: 'RM Comunicação', openGroups: null, searchActive: false }), true);
  assert.equal(isGroupExpanded({ title: 'Operação', activeGroup: 'RM Comunicação', openGroups: null, searchActive: false }), false);
  const closed = toggleOpenGroup(null, 'RM Comunicação', 'RM Comunicação');
  assert.deepEqual(closed, [], 'closing the active group keeps it closed');
  assert.equal(isGroupExpanded({ title: 'RM Comunicação', activeGroup: 'RM Comunicação', openGroups: closed, searchActive: false }), false);
  assert.equal(isGroupExpanded({ title: 'RM Comunicação', activeGroup: 'RM Comunicação', openGroups: closed, searchActive: true }), true, 'search still reveals matches');
  const reopened = toggleOpenGroup(closed, 'RM Comunicação', 'RM Comunicação');
  assert.deepEqual(reopened, ['RM Comunicação']);
  // Closing every group and opening another one keeps the previous group closed.
  const onlyOperation = toggleOpenGroup([], 'Operação', 'RM Comunicação');
  assert.deepEqual(onlyOperation, ['Operação']);
  assert.equal(isGroupExpanded({ title: 'RM Comunicação', activeGroup: 'RM Comunicação', openGroups: onlyOperation, searchActive: false }), false);

  const communication = menuGroups.find(group => group.title === 'RM Comunicação');
  const pathOf = href => href.split('?')[0];
  assert.equal(groupHasActiveRoute(communication.items, '/marketing', pathOf), true);
  assert.equal(groupHasActiveRoute(communication.items, '/pdv', pathOf), false);
});
