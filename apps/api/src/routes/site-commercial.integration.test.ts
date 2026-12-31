import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { getTemplate } from '../lib/contracts/template';
import { INITIAL_PLANS } from '../lib/site-defaults';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1).
const enabled = process.env.RUN_DB_TESTS === '1';
const suffix = () => randomBytes(4).toString('hex');
const validCnpj = () => {
  const base = Array.from({ length: 8 }, () => Math.floor(Math.random() * 10));
  base.push(0, 0, 0, 1);
  const check = (digits: number[]) => {
    const weights = digits.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = digits.reduce((total, digit, index) => total + digit * weights[index], 0);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const first = check(base);
  const second = check([...base, first]);
  return [...base, first, second].join('');
};

test('commercial site: published plans, lead, idempotent checkout, webhook and provisioning', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'c'.repeat(32);
  process.env.DEV_DISABLE_MFA = 'true';
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(base + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
  };

  const id = suffix();
  const master = await prisma.user.create({ data: { name: 'Master Site', email: `master-site-${id}@test.local`, passwordHash: 'x', role: UserRole.MASTER_ADMIN } });
  const masterToken = signAccessToken({ userId: master.id, tenantId: null, unitId: null, role: UserRole.MASTER_ADMIN });
  const leadEmail = `lead-${id}@test.local`;
  const adminEmail = `admin-site-${id}@test.local`;
  const providerToken = `wh-${id}`;
  let tenantId: string | null = null;
  let checkoutProtocol = '';
  let checkoutId = '';
  let providerConfigId = '';
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (!process.env.KEEP_SITE_TEST) await prisma.gatewayWebhookEvent.deleteMany({ where: { provider: 'ASAAS', eventId: { startsWith: `evt-${id}` } } });
    await prisma.gatewayCharge.deleteMany({ where: { checkoutId: checkoutId || '__none__' } });
    if (checkoutId) await prisma.commercialCheckout.deleteMany({ where: { id: checkoutId } });
    if (tenantId) {
      await prisma.saaSInvoice.deleteMany({ where: { tenantId } });
      await prisma.tenantProvisioning.deleteMany({ where: { tenantId } });
      await prisma.tenantLicense.deleteMany({ where: { tenantId } });
      await prisma.tenantModule.deleteMany({ where: { tenantId } });
      await prisma.contract.deleteMany({ where: { tenantId } });
      await prisma.user.deleteMany({ where: { tenantId } });
      await prisma.unit.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    await prisma.saaSLeadInteraction.deleteMany({ where: { lead: { email: leadEmail } } });
    await prisma.saaSLead.deleteMany({ where: { email: leadEmail } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: master.id } });
    if (providerConfigId) await prisma.paymentProviderConfig.deleteMany({ where: { id: providerConfigId } });
    await prisma.user.deleteMany({ where: { id: master.id } });
    await prisma.$disconnect();
  });

  await t.test('bootstrap publishes the four editable initial plans and pages', async () => {
    const boot = await call('GET', '/site/bootstrap');
    assert.equal(boot.status, 200);
    assert.ok(boot.body.pages.length >= 10);
    assert.ok(boot.body.plans.length >= 4);
    const slugs = boot.body.plans.map((plan: { slug: string }) => plan.slug);
    for (const slug of ['rm-start', 'rm-professional', 'rm-evolution', 'rm-enterprise']) assert.ok(slugs.includes(slug), `missing published plan ${slug}`);
    const start = boot.body.plans.find((plan: { slug: string }) => plan.slug === 'rm-start');
    const startSeed = INITIAL_PLANS.find(plan => plan.key === 'rm-start')!;
    assert.equal(start.description, startSeed.description);
    assert.deepEqual(start.modules.map((mod: { key: string }) => mod.key).sort(), [...startSeed.modules].sort());
    assert.ok(start.modules.length > 0);
    assert.ok(Number(start.activationFee) >= 0);
    const one = await call('GET', '/site/plans/rm-start');
    assert.equal(one.status, 200);
    assert.equal(one.body.plan.slug, 'rm-start');
  });

  await t.test('lead capture stores the lead with attribution', async () => {
    const created = await call('POST', '/site/leads', { name: 'Maria Teste', company: 'Restaurante Teste', email: leadEmail, phone: '11999998888', city: 'São Paulo', kind: 'DEMO', source: 'site', landingPath: '/demonstracao' });
    assert.equal(created.status, 201);
    const row = await prisma.saaSLead.findFirst({ where: { email: leadEmail } });
    assert.ok(row);
    assert.equal(row.stage, 'NEW');
    assert.equal(row.source, 'site');
  });

  await t.test('checkout validates input and is idempotent by key + payload', async () => {
    const template = await getTemplate(prisma);
    if (template) {
      const settings = template.settings as Record<string, any>;
      await prisma.contractTemplate.update({ where: { id: template.id }, data: { settings: { ...settings, forumCity: 'São Paulo/SP', provider: { ...(settings.provider ?? {}), legalName: 'RM Agência de TI LTDA', cnpj: validCnpj(), address: 'Praça da Sé, 1 - São Paulo/SP', representativeName: 'Representante Teste', email: 'contratos@test.local' } } } });
    }
    const payload = {
      planSlug: 'rm-start', billingPeriod: 'MONTHLY',
      company: { legalName: 'Restaurante Teste LTDA', tradeName: 'Restaurante Teste', document: validCnpj(), email: `empresa-${id}@test.local`, phone: '11988887777', segment: 'restaurantes', responsibleName: 'Maria Teste', responsibleCpf: '52998224725', address: { zip: '01001000', street: 'Praça da Sé', number: '1', district: 'Sé', city: 'São Paulo', state: 'SP' } },
      adminName: 'Maria Teste', adminEmail, adminPassword: 'SenhaForte123!', paymentMethod: 'PIX', acceptedTerms: true, source: 'site',
    };
    const invalid = await call('POST', '/site/checkout', { ...payload, acceptedTerms: false });
    assert.equal(invalid.status, 400);
    const first = await call('POST', '/site/checkout', payload, { 'idempotency-key': `site-${id}` });
    assert.equal(first.status, 201);
    assert.match(first.body.protocol, /^RM-\d{8}-/);
    checkoutProtocol = first.body.protocol;
    checkoutId = first.body.checkout.id;
    const again = await call('POST', '/site/checkout', payload, { 'idempotency-key': `site-${id}` });
    assert.equal(again.status, 200);
    assert.equal(again.body.protocol, checkoutProtocol);
    const conflict = await call('POST', '/site/checkout', { ...payload, billingPeriod: 'ANNUAL' }, { 'idempotency-key': `site-${id}` });
    assert.equal(conflict.status, 409);
    const view = await call('GET', `/site/checkout/${checkoutProtocol}?token=${first.body.token}`);
    assert.equal(view.status, 200);
    assert.equal(view.body.checkout.status, 'PENDING_PAYMENT');
    const wrong = await call('GET', `/site/checkout/${checkoutProtocol}?token=wrong`);
    assert.equal(wrong.status, 404);
  });

  await t.test('payment configuration is sealed and only Asaas is implemented', async () => {
    const before = await call('GET', '/site/payment-options');
    assert.equal(before.status, 200);
    const saved = await call('PUT', '/site-admin/payment-providers/ASAAS/SANDBOX', { enabled: true, credentials: { apiKey: `key-${id}` }, webhookToken: providerToken }, { authorization: `Bearer ${masterToken}` });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.provider.status, 'CONFIGURED');
    assert.ok(!JSON.stringify(saved.body).includes(`key-${id}`), 'api key must never be returned');
    const row = await prisma.paymentProviderConfig.findUnique({ where: { provider_environment: { provider: 'ASAAS', environment: 'SANDBOX' } } });
    assert.ok(row);
    providerConfigId = row.id;
    assert.ok(!String(row.credentials).includes(`key-${id}`), 'credentials must be sealed at rest');
    const pending = await call('PUT', '/site-admin/payment-providers/CORA/PRODUCTION', { enabled: true, credentials: {} }, { authorization: `Bearer ${masterToken}` });
    assert.equal(pending.status, 422);
    const providers = await call('GET', '/site-admin/payment-providers', undefined, { authorization: `Bearer ${masterToken}` });
    assert.equal(providers.status, 200);
    const cora = providers.body.providers.find((item: { provider: string }) => item.provider === 'CORA');
    assert.equal(cora.status, 'PENDING_HOMOLOGATION');
  });

  await t.test('webhook rejects bad signature, provisions once and ignores duplicates', async () => {
    const checkout = await prisma.commercialCheckout.findUniqueOrThrow({ where: { id: checkoutId } });
    const externalId = `pay_${id}`;
    await prisma.gatewayCharge.create({ data: { checkoutId, provider: 'ASAAS', environment: 'SANDBOX', externalId, method: 'PIX', amount: checkout.totalDue, status: 'PENDING', dueDate: new Date(), rawResponse: {} } });
    const body = { id: `evt-${id}`, event: 'PAYMENT_RECEIVED', payment: { id: externalId, status: 'RECEIVED', paymentDate: new Date().toISOString().slice(0, 10) } };
    const bad = await call('POST', '/site/webhooks/ASAAS', body, { 'asaas-access-token': 'wrong' });
    assert.equal(bad.status, 401);
    const ok = await call('POST', '/site/webhooks/ASAAS', body, { 'asaas-access-token': providerToken });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.result, 'PROVISIONED');
    const after = await prisma.commercialCheckout.findUniqueOrThrow({ where: { id: checkoutId }, include: { charges: true } });
    assert.equal(after.status, 'PROVISIONED');
    assert.ok(after.tenantId && after.contractId, `tenant and contract must be created: ${after.lastError ?? ''}`);
    const provisionedTenantId = after.tenantId;
    tenantId = provisionedTenantId;
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: provisionedTenantId }, include: { users: true, license: true, modules: true } });
    assert.equal(tenant.users.length, 1);
    assert.equal(tenant.users[0].email, adminEmail);
    assert.equal(tenant.users[0].role, 'ADMIN');
    assert.ok(tenant.license, 'license must be created');
    assert.ok(tenant.modules.length >= 1);
    const invoice = await prisma.saaSInvoice.findFirst({ where: { tenantId, reference: `CHECKOUT-${checkoutProtocol}` } });
    assert.equal(invoice?.status, 'PAID');
    const duplicate = await call('POST', '/site/webhooks/ASAAS', body, { 'asaas-access-token': providerToken });
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.body.duplicate, true);
    assert.equal(await prisma.tenant.count({ where: { id: tenantId } }), 1, 'duplicate webhook must not provision twice');
  });
});


test('commercial admin console contracts: overview, reports, page CMS and proposals', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'c'.repeat(32);
  process.env.DEV_DISABLE_MFA = 'true';
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${masterToken}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
  };
  const id = suffix();
  const master = await prisma.user.create({ data: { name: 'Master Console', email: `master-console-${id}@test.local`, passwordHash: 'x', role: UserRole.MASTER_ADMIN } });
  const masterToken = signAccessToken({ userId: master.id, tenantId: null, unitId: null, role: UserRole.MASTER_ADMIN });
  const pageSlug = `pagina-teste-${id}`;
  const proposalEmail = `proposta-${id}@test.local`;
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.sitePage.deleteMany({ where: { slug: pageSlug } });
    await prisma.commercialProposal.deleteMany({ where: { email: proposalEmail } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: master.id } });
    await prisma.user.deleteMany({ where: { id: master.id } });
    await prisma.$disconnect();
  });

  await t.test('overview returns page counts object and providers array used by the console cards', async () => {
    const overview = await call('GET', '/site-admin/overview');
    assert.equal(overview.status, 200);
    assert.equal(typeof overview.body.pages, 'object');
    assert.ok(!Array.isArray(overview.body.pages));
    assert.equal(typeof (overview.body.pages.ACTIVE ?? 0), 'number');
    assert.ok(Array.isArray(overview.body.providers));
    for (const provider of overview.body.providers) assert.equal(typeof provider.provider, 'string');
  });

  await t.test('reports series uses month and paid keys rendered by the reports table', async () => {
    const reports = await call('GET', '/site-admin/reports');
    assert.equal(reports.status, 200);
    assert.ok(Array.isArray(reports.body.series));
    assert.ok(reports.body.series.length >= 1);
    const row = reports.body.series[reports.body.series.length - 1];
    assert.match(row.month, /^\d{4}-\d{2}$/);
    assert.equal(typeof row.paid, 'number');
    assert.equal(typeof row.checkouts, 'number');
  });

  await t.test('page CMS creates, edits, publishes to the public site and unpublishes', async () => {
    const created = await call('POST', '/site-admin/pages', { slug: pageSlug, kind: 'CUSTOM', title: 'Página de teste' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const updated = await call('PUT', `/site-admin/pages/${created.body.page.id}`, { title: 'Página de teste editada', headline: 'Título público', draftContent: { sections: [{ type: 'text', value: 'Conteúdo real' }] } });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.page.draftContent.sections[0].value, 'Conteúdo real');
    const hidden = await call('GET', `/site/pages?slug=${pageSlug}`);
    assert.equal(hidden.status, 404);
    const published = await call('POST', `/site-admin/pages/${created.body.page.id}/publish`);
    assert.equal(published.status, 200);
    assert.equal(published.body.page.status, 'ACTIVE');
    const visible = await call('GET', `/site/pages?slug=${pageSlug}`);
    assert.equal(visible.status, 200);
    assert.equal(visible.body.page.title, 'Página de teste editada');
    assert.equal(visible.body.page.content.sections[0].value, 'Conteúdo real');
    const unpublished = await call('POST', `/site-admin/pages/${created.body.page.id}/unpublish`);
    assert.equal(unpublished.status, 200);
    assert.equal((await call('GET', `/site/pages?slug=${pageSlug}`)).status, 404);
  });

  await t.test('proposal accepts the flat console payload, lists company as text and updates status', async () => {
    await call('GET', '/site/bootstrap');
    const plan = await prisma.saaSPlan.findFirstOrThrow({ where: { status: 'ACTIVE' }, orderBy: { displayOrder: 'asc' } });
    const created = await call('POST', '/site-admin/proposals', { planId: plan.id, billingPeriod: 'MONTHLY', company: 'Restaurante Console', contactName: 'João Teste', email: proposalEmail, phone: '11999990000', discount: 0 });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.match(created.body.proposal.link, /\/proposta\//);
    const list = await call('GET', '/site-admin/proposals');
    assert.equal(list.status, 200);
    const item = list.body.items.find((row: { id: string }) => row.id === created.body.proposal.id);
    assert.ok(item);
    assert.equal(item.company, 'Restaurante Console');
    assert.equal(typeof item.plan.name, 'string');
    const accepted = await call('PATCH', `/site-admin/proposals/${created.body.proposal.id}`, { status: 'ACCEPTED' });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.proposal.status, 'ACCEPTED');
  });
});
