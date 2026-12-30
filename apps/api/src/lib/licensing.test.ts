import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveModules, licenseDenial, moduleDenied, moduleDeniedAny, moduleForPath, SUBMODULE_PARENTS } from './licensing';

const active = { status: 'ACTIVE' as const, validUntil: null };

test('tenants without a license keep unrestricted access', () => {
  assert.equal(licenseDenial(null, [], '/api/v1/financial/entries'), null);
});

test('inactive or expired licenses deny access while core routes need only an active license', () => {
  assert.match(licenseDenial({ status: 'SUSPENDED', validUntil: null }, ['financial'], '/api/v1/units') ?? '', /not active/);
  assert.match(licenseDenial({ status: 'ACTIVE', validUntil: new Date('2020-01-01') }, [], '/api/v1/units') ?? '', /expired/);
  assert.equal(licenseDenial(active, [], '/api/v1/units'), null);
});

test('modules are enforced from the request path', () => {
  assert.equal(moduleForPath('/api/v1/cash/sessions?x=1'), 'financial');
  assert.equal(moduleForPath('/api/v1/dashboard/restaurant'), null);
  assert.match(licenseDenial(active, ['pos'], '/api/v1/financial/entries') ?? '', /financial/);
  assert.equal(licenseDenial(active, ['pos'], '/api/v1/orders'), null);
});

test('RM Comunicação submodules inherit from the WhatsApp parent and can be suspended alone', () => {
  const grant = (moduleKey: string, extra: Record<string, unknown> = {}) => ({ moduleKey, blocked: false, startsAt: null, endsAt: null, ...extra });
  const inherited = effectiveModules([grant('whatsapp')]);
  for (const child of Object.keys(SUBMODULE_PARENTS)) assert.ok(inherited.includes(child), `missing inherited ${child}`);
  const suspended = effectiveModules([grant('whatsapp'), grant('wa-campaigns', { blocked: true })]);
  assert.ok(suspended.includes('whatsapp') && suspended.includes('wa-reports'));
  assert.ok(!suspended.includes('wa-campaigns'));
  assert.ok(!effectiveModules([grant('wa-campaigns')]).includes('wa-campaigns'), 'submodule without parent is worthless');
  assert.ok(!effectiveModules([grant('whatsapp')], ['wa-birthdays']).includes('wa-birthdays'), 'global block suspends the branch');
});

test('moduleDenied guards branches by effective modules and lets master through', () => {
  assert.match(moduleDenied('wa-reports', { modules: ['whatsapp'], role: 'OWNER' }) ?? '', /RM Relatórios/);
  assert.equal(moduleDenied('wa-reports', { modules: ['whatsapp', 'wa-reports'], role: 'OWNER' }), null);
  assert.equal(moduleDenied('wa-reports', { modules: [], role: 'MASTER_ADMIN' }), null);
  assert.equal(moduleDeniedAny(['wa-marketing', 'wa-campaigns'], { modules: ['wa-marketing'], role: 'OWNER' }), null);
  assert.match(moduleDeniedAny(['wa-marketing', 'wa-campaigns'], { modules: ['whatsapp'], role: 'OWNER' }) ?? '', /RM Marketing/);
  assert.equal(moduleDenied('wa-reports', { modules: undefined, role: 'OWNER' }), null, 'tenant without a license row stays unrestricted');
  assert.equal(moduleDeniedAny(['wa-marketing', 'wa-campaigns'], { modules: undefined, role: 'OWNER' }), null);
});
