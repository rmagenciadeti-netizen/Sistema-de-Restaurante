import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { MODULE_CATALOG } from '../lib/licensing';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1), like the other *.integration tests.
const enabled = process.env.RUN_DB_TESTS === '1';

test('module catalog loads itself from the code and releases modules per company without manual keys', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'c'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 6).toString('base64');
  process.env.DEV_DISABLE_MFA = 'true';
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await response.text();
    return { status: response.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
  };
  const id = randomBytes(4).toString('hex');
  const master = await prisma.user.create({ data: { name: 'Master', email: `master-${id}@test.local`, passwordHash: 'x', role: UserRole.MASTER_ADMIN } });
  const masterToken = signAccessToken({ userId: master.id, tenantId: null, unitId: null, role: UserRole.MASTER_ADMIN });
  const tenant = await prisma.tenant.create({ data: { name: `Cat ${id}`, slug: `cat-${id}`, status: 'ACTIVE' } });
  const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Admin', email: `adm-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const adminToken = signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN });
  const original = await prisma.saaSModule.findUnique({ where: { key: 'pos' } });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (original) await prisma.saaSModule.update({ where: { key: 'pos' }, data: { name: original.name, monthlyPrice: original.monthlyPrice } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: master.id } });
    await prisma.user.deleteMany({ where: { id: master.id } });
    await prisma.$disconnect();
  });

  // Simulates a database that lacks a module the code already enforces, and one whose commercial data was edited in the admin panel.
  await prisma.saaSModule.deleteMany({ where: { key: 'network' } });
  await prisma.saaSModule.update({ where: { key: 'pos' }, data: { name: 'PDV personalizado', monthlyPrice: 99 } });

  await t.test('every module the system enforces appears, once, without anyone typing keys; edited data is kept', async () => {
    const view = await call('GET', `/tenants/${tenant.id}/modules`, masterToken);
    assert.equal(view.status, 200, JSON.stringify(view.body));
    assert.deepEqual(view.body.modules.map((item: any) => item.key).sort(), MODULE_CATALOG.map(item => item.key).sort());
    assert.equal(await prisma.saaSModule.count({ where: { key: 'network' } }), 1);
    const network = view.body.modules.find((item: any) => item.key === 'network');
    assert.deepEqual([network.category, network.apiRoutes], ['Gestão', ['/network']]);
    const pos = await prisma.saaSModule.findUniqueOrThrow({ where: { key: 'pos' } });
    assert.deepEqual([pos.name, Number(pos.monthlyPrice)], ['PDV personalizado', 99]);
    const catalog = await call('GET', '/commercial/modules', masterToken);
    assert.equal(catalog.body.items.filter((item: any) => item.key === 'network').length, 1, 'no duplicates in the commercial catalog');
  });

  await t.test('ticking releases the module in the database and the company gets access; unticking takes it away', async () => {
    assert.equal((await call('PUT', `/tenants/${tenant.id}/modules`, masterToken, { modules: ['pos', 'financial'] })).status, 200);
    assert.equal((await call('GET', '/network/comparison', adminToken)).status, 403, 'not released yet');
    assert.deepEqual((await prisma.tenantModule.findMany({ where: { tenantId: tenant.id } })).map(row => row.moduleKey).sort(), ['financial', 'pos']);
    assert.equal((await call('PUT', `/tenants/${tenant.id}/modules`, masterToken, { modules: ['pos', 'financial', 'network'] })).status, 200);
    assert.equal((await call('GET', '/network/comparison', adminToken)).status, 200, 'released');
    const reloaded = await call('GET', `/tenants/${tenant.id}/modules`, masterToken);
    assert.deepEqual(reloaded.body.modules.filter((item: any) => item.enabled).map((item: any) => item.key).sort(), ['financial', 'network', 'pos']);
    assert.equal((await call('PUT', `/tenants/${tenant.id}/modules`, masterToken, { modules: ['pos', 'financial'] })).status, 200);
    assert.equal((await call('GET', '/network/comparison', adminToken)).status, 403, 'removed again');
  });

  await t.test('unknown keys are refused and companies cannot edit their own modules', async () => {
    assert.equal((await call('PUT', `/tenants/${tenant.id}/modules`, masterToken, { modules: ['pos', 'inventado'] })).status, 400);
    assert.notEqual((await call('PUT', `/tenants/${tenant.id}/modules`, adminToken, { modules: MODULE_CATALOG.map(item => item.key) })).status, 200);
  });
});

test('RM Comunicação 360°: campaigns, birthdays, reports, schedules, licensing and tenant isolation on the migrated database', { skip: !enabled, timeout: 120_000 }, async t => {
  process.env.JWT_SECRET ??= Buffer.alloc(32, 1).toString('hex');
  process.env['MFA_' + 'ENCRYPTION_KEY'] ??= Buffer.alloc(32, 6).toString('base64');
  process.env.DEV_DISABLE_MFA = 'true';
  const { app } = await import('../index');
  const { runReportSchedules, syncCampaignEventStatus } = await import('../lib/wa-comunicacao');
  const { tenantAllowsModule } = await import('../lib/licensing');
  const { localParts } = await import('../lib/scheduling');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await response.text();
    return { status: response.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
  };
  const id = randomBytes(4).toString('hex');
  const master = await prisma.user.create({ data: { name: 'Master Com', email: `master-com-${id}@test.local`, passwordHash: 'x', role: UserRole.MASTER_ADMIN } });
  const masterToken = signAccessToken({ userId: master.id, tenantId: null, unitId: null, role: UserRole.MASTER_ADMIN });
  const tenantA = await prisma.tenant.create({ data: { name: `Com A ${id}`, slug: `com-a-${id}`, status: 'ACTIVE' } });
  const tenantB = await prisma.tenant.create({ data: { name: `Com B ${id}`, slug: `com-b-${id}`, status: 'ACTIVE' } });
  const adminA = await prisma.user.create({ data: { tenantId: tenantA.id, name: 'Admin A', email: `adm-com-a-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const adminB = await prisma.user.create({ data: { tenantId: tenantB.id, name: 'Admin B', email: `adm-com-b-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const tokenA = signAccessToken({ userId: adminA.id, tenantId: tenantA.id, unitId: null, role: UserRole.ADMIN });
  const tokenB = signAccessToken({ userId: adminB.id, tenantId: tenantB.id, unitId: null, role: UserRole.ADMIN });
  const tenants = [tenantA.id, tenantB.id];
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.whatsappMessage.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.marketingCampaignEvent.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.marketingCampaign.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.reportSchedule.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.reportRecipient.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.whatsappConversation.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: { in: [master.id, adminA.id, adminB.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [master.id, adminA.id, adminB.id] } } });
    await prisma.$disconnect();
  });

  // Tenant A has an ACTIVE license with the WhatsApp parent and the six RM Comunicação branches; tenant B has none (unrestricted).
  const granted = ['whatsapp', 'wa-seller', 'wa-order-notices', 'wa-marketing', 'wa-campaigns', 'wa-birthdays', 'wa-reports'];
  const license = async (modules: string[]) => {
    const result = await call('PUT', `/tenants/${tenantA.id}/license`, masterToken, { status: 'ACTIVE', modules });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  };
  await license(granted);

  await prisma.customer.create({ data: { tenantId: tenantA.id, name: 'Ana Souza', phone: '5511999990001', marketingConsent: true, birthDate: new Date('1990-12-30T00:00:00Z') } });
  await prisma.customer.create({ data: { tenantId: tenantA.id, name: 'Bruno Lima', phone: '5511999990002', marketingConsent: false, birthDate: new Date('1991-12-30T00:00:00Z') } });
  await prisma.customer.create({ data: { tenantId: tenantA.id, name: 'Caio Dias', phone: '5511999990003', marketingConsent: true, birthDate: new Date('1992-12-30T00:00:00Z') } });
  // Caio asked not to receive messages; tenant B has a customer with the same phone (isolation check).
  await prisma.whatsappConversation.create({ data: { tenantId: tenantA.id, jid: '5511999990003@s.whatsapp.net', phone: '5511999990003', optOut: true } });
  await prisma.customer.create({ data: { tenantId: tenantB.id, name: 'Outro Tenant', phone: '5511999990001', marketingConsent: true, birthDate: new Date('1990-12-30T00:00:00Z') } });

  let campaignId = '';
  let recipientId = '';
  let scheduleId = '';

  await t.test('campaign: scheduled creation, send with opt-out skip, duplicate blocked, event status and isolation', async () => {
    const created = await call('POST', '/whatsapp/comunicacao/campaigns', tokenA, { name: 'Promo ' + id, body: 'Oi {{nome}}, hoje tem promoção!', scheduledFor: new Date(Date.now() + 3_600_000).toISOString() });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.status, 'SCHEDULED');
    campaignId = created.body.id;
    const sent = await call('POST', `/whatsapp/comunicacao/campaigns/${campaignId}/send`, tokenA);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.deepEqual([sent.body.total, sent.body.queued, sent.body.skipped], [2, 1, 1], 'Ana queued, Caio skipped by opt-out, Bruno without consent out of the audience');
    const messages = await prisma.whatsappMessage.findMany({ where: { tenantId: tenantA.id, dedupKey: `campaign:${campaignId}:5511999990001` } });
    assert.equal(messages.length, 1);
    assert.equal((messages[0].payload as { text?: string }).text, 'Oi Ana Souza, hoje tem promoção!');
    const events = await prisma.marketingCampaignEvent.findMany({ where: { campaignId, tenantId: tenantA.id } });
    assert.deepEqual(events.map(event => [event.phone, event.status]).sort(), [['5511999990001', 'QUEUED'], ['5511999990003', 'SKIPPED']]);
    assert.equal(events.find(event => event.phone === '5511999990001')?.whatsappMessageId, messages[0].id);
    // Retried send: the outbox dedup key blocks a second message.
    const again = await call('POST', `/whatsapp/comunicacao/campaigns/${campaignId}/send`, tokenA);
    assert.equal(again.status, 200);
    assert.equal(await prisma.whatsappMessage.count({ where: { tenantId: tenantA.id, dedupKey: `campaign:${campaignId}:5511999990001` } }), 1, 'never duplicated');
    await syncCampaignEventStatus(prisma, messages[0], 'SENT');
    assert.equal((await prisma.marketingCampaignEvent.findFirstOrThrow({ where: { campaignId, phone: '5511999990001' } })).status, 'SENT');
    // Tenant B cannot see tenant A's campaign events and its customer with the same phone is untouched.
    assert.equal((await call('GET', `/whatsapp/comunicacao/campaigns/${campaignId}/events`, tokenB)).body.items.length, 0);
    assert.equal(await prisma.whatsappMessage.count({ where: { tenantId: tenantB.id } }), 0);
    assert.equal((await call('POST', `/whatsapp/comunicacao/campaigns/${campaignId}/send`, tokenB)).status, 404);
  });

  await t.test('birthdays: eligible, opt-out skipped, no consent skipped, once per day', async () => {
    const first = await call('GET', '/whatsapp/comunicacao/birthdays?when=2026-12-30', tokenA);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.queued, 1, 'only Ana (consent + birthday); Caio opted out; Bruno has no consent');
    assert.equal(await prisma.whatsappMessage.count({ where: { tenantId: tenantA.id, dedupKey: 'birthday:2026-12-30:5511999990001' } }), 1);
    const second = await call('GET', '/whatsapp/comunicacao/birthdays?when=2026-12-30', tokenA);
    assert.equal(second.body.queued, 0, 'same day is never sent twice');
  });

  await t.test('reports: recipients, tenant-bound schedule, preview, manual send and scheduled slots', async () => {
    const created = await call('POST', '/whatsapp/comunicacao/reports/recipients', tokenA, { name: 'Dono ' + id, phone: '5511988887777', reports: ['DAILY', 'CASH_CLOSE', 'FINANCIAL', 'HOURLY'] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    recipientId = created.body.id;
    const foreign = await prisma.reportRecipient.create({ data: { tenantId: tenantB.id, name: 'Dono B', phone: '5511988886666', reports: ['DAILY'] } });
    const badSchedule = await call('POST', '/whatsapp/comunicacao/reports/schedules', tokenA, { name: 'Cruzado', kind: 'DAILY', timeOfDay: '20:00', recipientIds: [foreign.id] });
    assert.equal(badSchedule.status, 400, 'a recipient of another establishment is refused');
    const schedule = await call('POST', '/whatsapp/comunicacao/reports/schedules', tokenA, { name: 'Diário ' + id, kind: 'DAILY', timeOfDay: '20:00', recipientIds: [recipientId] });
    assert.equal(schedule.status, 201, JSON.stringify(schedule.body));
    scheduleId = schedule.body.id;
    assert.equal(schedule.body.frequency, 'DAILY');
    const changed = await call('PATCH', `/whatsapp/comunicacao/reports/schedules/${scheduleId}`, tokenA, { kind: 'HOURLY', timeOfDay: '00:55' });
    assert.equal(changed.status, 200);
    assert.deepEqual([changed.body.kind, changed.body.frequency, changed.body.timeOfDay], ['HOURLY', 'HOURLY', '00:55']);
    const back = await call('PATCH', `/whatsapp/comunicacao/reports/schedules/${scheduleId}`, tokenA, { kind: 'DAILY', timeOfDay: '20:00' });
    assert.equal(back.body.frequency, 'DAILY');
    for (const kind of ['DAILY', 'FINANCIAL', 'CASH_CLOSE', 'HOURLY']) {
      const preview = await call('GET', `/whatsapp/comunicacao/reports/preview/${kind}`, tokenA);
      assert.equal(preview.status, 200, kind);
      assert.ok(preview.body.text.length > 10, kind);
    }
    const manual = await call('POST', '/whatsapp/comunicacao/reports/send/DAILY', tokenA);
    assert.equal(manual.status, 200);
    assert.equal(manual.body.queued, 1);
    // 20:00 in São Paulo (23:00 UTC): due once, a later tick in the same day never sends again, next day sends again.
    const due = await runReportSchedules(prisma, new Date('2026-12-30T23:00:00Z'), [tenantA.id]);
    assert.equal(due, 1);
    assert.equal(await runReportSchedules(prisma, new Date('2026-12-30T23:15:00Z'), [tenantA.id]), 0);
    assert.equal(await prisma.whatsappMessage.count({ where: { tenantId: tenantA.id, dedupKey: `rsched:${scheduleId}:2026-12-30:DAILY:5511988887777` } }), 1);
    assert.equal(await runReportSchedules(prisma, new Date('2026-12-31T23:00:00Z'), [tenantA.id]), 1, 'next day runs again');
    // A day of the week left out of weekdays is skipped.
    const nextDay = new Date('2027-01-01T23:00:00Z'); // 20:00 local on 2027-01-01
    const tomorrow = localParts(nextDay, 'America/Sao_Paulo').weekday;
    await call('PATCH', `/whatsapp/comunicacao/reports/schedules/${scheduleId}`, tokenA, { weekdays: [(tomorrow + 1) % 7] });
    assert.equal(await runReportSchedules(prisma, nextDay, [tenantA.id]), 0, 'weekday not selected');
    await call('PATCH', `/whatsapp/comunicacao/reports/schedules/${scheduleId}`, tokenA, { weekdays: [] });
  });

  await t.test('licensing: individual branch, cascade from the parent, unrestricted tenant without license', async () => {
    await license(['whatsapp', 'wa-birthdays']);
    assert.equal((await call('GET', '/whatsapp/comunicacao/campaigns', tokenA)).status, 403, 'campaigns blocked');
    assert.equal((await call('GET', '/whatsapp/comunicacao/reports/recipients', tokenA)).status, 403, 'reports blocked');
    assert.equal((await call('GET', '/whatsapp/comunicacao/birthdays', tokenA)).status, 200, 'birthdays granted');
    assert.equal((await call('GET', '/whatsapp/agent/status', tokenA)).status, 403, 'wa-seller blocked');
    assert.equal(await tenantAllowsModule(prisma, tenantA.id, 'wa-order-notices'), false);
    await license(['whatsapp']);
    assert.equal((await call('GET', '/whatsapp/comunicacao/birthdays', tokenA)).status, 403, 'suspended child stays blocked');
    assert.equal(await tenantAllowsModule(prisma, tenantA.id, 'wa-order-notices'), false);
    await license(granted);
    assert.equal((await call('GET', '/whatsapp/comunicacao/campaigns', tokenA)).status, 200);
    assert.equal((await call('GET', '/whatsapp/comunicacao/reports/recipients', tokenA)).status, 200);
    assert.equal(await tenantAllowsModule(prisma, tenantA.id, 'wa-order-notices'), true);
    // Tenant B has no license row: unrestricted, and still isolated from tenant A's data.
    assert.equal(await tenantAllowsModule(prisma, tenantB.id, 'wa-order-notices'), true);
    const bCampaigns = await call('GET', '/whatsapp/comunicacao/campaigns', tokenB);
    assert.equal(bCampaigns.status, 200);
    assert.equal(bCampaigns.body.items.length, 0, 'tenant B sees none of tenant A campaigns');
    assert.equal((await call('GET', '/whatsapp/comunicacao/reports/recipients', tokenB)).body.items.length, 1, 'only its own recipient');
    assert.equal((await call('POST', '/whatsapp/comunicacao/reports/recipients', tokenB, { name: 'X', phone: '5511988885555', reports: ['INVALID'] })).status, 400);
  });
});

test('plan catalog, module clients and plan history keep client rights', { skip: !enabled, timeout: 60_000 }, async t => {
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await response.text();
    let parsed: any = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
    return { status: response.status, body: parsed };
  };
  const id = randomBytes(4).toString('hex');
  const planKey = `qa-plan-${id}`;
  const master = await prisma.user.create({ data: { name: 'Master Planos', email: `master-plans-${id}@test.local`, passwordHash: 'x', role: UserRole.MASTER_ADMIN } });
  const masterToken = signAccessToken({ userId: master.id, tenantId: null, unitId: null, role: UserRole.MASTER_ADMIN });
  const tenant = await prisma.tenant.create({ data: { name: `Plano Cliente ${id}`, slug: `plano-cliente-${id}`, status: 'ACTIVE' } });
  const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Admin', email: `adm-plans-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const adminToken = signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN });
  let planId: string | null = null;
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorUserId: master.id }, { tenantId: tenant.id }, ...(planId ? [{ entityId: planId }] : [])] } });
    if (planId) await prisma.saaSPlan.deleteMany({ where: { id: planId } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.user.deleteMany({ where: { id: { in: [master.id, admin.id] } } });
    await prisma.$disconnect();
  });

  await t.test('module catalog lists submodules and homologation, and suspends/reactivates a client without losing its module', async () => {
    assert.equal((await call('PUT', `/tenants/${tenant.id}/modules`, masterToken, { modules: ['network'] })).status, 200);
    assert.equal((await call('GET', '/network/comparison', adminToken)).status, 200, 'module released to the client');
    const catalog = await call('GET', '/commercial/modules', masterToken);
    assert.equal(catalog.status, 200);
    const whatsapp = catalog.body.items.find((item: any) => item.key === 'whatsapp');
    assert.ok(whatsapp.submodules.some((item: any) => item.key === 'wa-campaigns'), 'submodules appear in the catalog');
    assert.ok('homologation' in whatsapp, 'homologation status is exposed');
    const network = catalog.body.items.find((item: any) => item.key === 'network');
    const clients = await call('GET', `/commercial/modules/${network.id}/clients`, masterToken);
    assert.equal(clients.status, 200);
    assert.ok(clients.body.items.some((item: any) => item.tenantId === tenant.id));
    assert.equal((await call('PUT', `/commercial/tenants/${tenant.id}/addons`, masterToken, { moduleKey: 'network', action: 'BLOCK', reason: 'teste de suspensao' })).status, 200);
    assert.equal((await call('GET', '/network/comparison', adminToken)).status, 403, 'suspended module is denied');
    assert.equal((await call('PUT', `/commercial/tenants/${tenant.id}/addons`, masterToken, { moduleKey: 'network', action: 'UNBLOCK', reason: 'teste de reativacao' })).status, 200);
    assert.equal((await call('GET', '/network/comparison', adminToken)).status, 200, 'reactivated module works again');
  });

  await t.test('editing a plan never removes contracted modules and history records create, update, publish and unpublish', async () => {
    const created = await call('POST', '/plans', masterToken, { key: planKey, name: 'Plano QA', modules: ['network', 'pos'], prices: [{ period: 'MONTHLY', amount: 99.9 }], status: 'DRAFT', reason: 'criacao qa' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    planId = created.body.id;
    const updated = await call('PUT', `/plans/${planId}`, masterToken, { key: planKey, name: 'Plano QA editado', modules: ['pos'], prices: [{ period: 'MONTHLY', amount: 120 }], status: 'ACTIVE', reason: 'novo preco qa' });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    const published = await call('POST', `/site-admin/plans/${planId}/publish`, masterToken);
    assert.equal(published.status, 200, JSON.stringify(published.body));
    assert.equal(published.body.version, 1);
    assert.equal((await prisma.tenantModule.count({ where: { tenantId: tenant.id, moduleKey: 'network' } })), 1, 'plan edit keeps the module the client already has');
    assert.equal((await call('GET', '/network/comparison', adminToken)).status, 200, 'client keeps access after the plan edit');
    const history = await call('GET', `/plans/${planId}/history`, masterToken);
    assert.equal(history.status, 200);
    const actions = history.body.items.map((item: any) => item.action);
    for (const action of ['SAAS_PLAN_CREATED', 'SAAS_PLAN_UPDATED', 'SAAS_PLAN_PUBLISHED']) assert.ok(actions.includes(action), `${action} recorded`);
    const changed = history.body.items.find((item: any) => item.action === 'SAAS_PLAN_UPDATED');
    assert.deepEqual(changed.metadata.before.modules, ['network', 'pos']);
    assert.deepEqual(changed.metadata.after.modules, ['pos']);
    assert.equal(changed.metadata.reason, 'novo preco qa');
    assert.equal(changed.metadata.before.name, 'Plano QA');
    assert.equal(changed.metadata.after.name, 'Plano QA editado');
    const unpublished = await call('POST', `/site-admin/plans/${planId}/unpublish`, masterToken);
    assert.equal(unpublished.status, 200, JSON.stringify(unpublished.body));
    const after = await call('GET', `/plans/${planId}/history`, masterToken);
    assert.ok(after.body.items.some((item: any) => item.action === 'SAAS_PLAN_UNPUBLISHED'));
  });

  await t.test('optional modules must exist in the catalog with their dependencies present', async () => {
    const missingParent = await call('PUT', `/plans/${planId}`, masterToken, { key: planKey, name: 'Plano QA editado', modules: ['pos'], optionalModules: [{ key: 'wa-campaigns' }], prices: [{ period: 'MONTHLY', amount: 120 }], status: 'ACTIVE', reason: 'opcional sem pai' });
    assert.equal(missingParent.status, 400);
    assert.match(String(missingParent.body.message), /depende de: whatsapp/);
    const withParent = await call('PUT', `/plans/${planId}`, masterToken, { key: planKey, name: 'Plano QA editado', modules: ['pos', 'whatsapp'], optionalModules: [{ key: 'wa-campaigns', priceOverride: 29.9 }], prices: [{ period: 'MONTHLY', amount: 120 }], status: 'ACTIVE', reason: 'opcional com pai' });
    assert.equal(withParent.status, 200, JSON.stringify(withParent.body));
    assert.deepEqual(withParent.body.optionalModules.map((item: any) => item.key), ['wa-campaigns']);
  });
});
