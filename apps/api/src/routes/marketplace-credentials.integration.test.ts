import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { openProviderCredentials } from '../lib/secret-box';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Own file/process: own API rate-limit budget.
const enabled = process.env.RUN_DB_TESTS === '1';

test('Marketplace provider credentials: listing, permissions, sealed storage, merge, tenant isolation and audit', { skip: !enabled, timeout: 180_000 }, async t => {
  process.env.JWT_SECRET = 'e'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 6).toString('base64');
  process.env.FISCAL_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString('base64');
  process.env.RM_RESTAURANT_URL = 'https://restaurant.example';
  process.env.RM_ADMIN_URL = 'https://admin.example';
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await response.text();
    const parsed = response.status === 204 || !text ? null : JSON.parse(text);
    return { status: response.status, body: parsed as any, text };
  };
  const suffix = randomBytes(4).toString('hex');
  const makeTenant = async (label: string) => {
    const tenant = await prisma.tenant.create({ data: { name: `${label} ${suffix}`, slug: `${label}-${suffix}`.toLowerCase(), status: 'ACTIVE' } });
    const tokens = {} as Record<'ADMIN' | 'CASHIER', string>;
    for (const role of [UserRole.ADMIN, UserRole.CASHIER] as const) {
      const user = await prisma.user.create({ data: { tenantId: tenant.id, name: role, email: `${role}-${label}-${suffix}@test.local`, passwordHash: 'x', role } });
      tokens[role] = signAccessToken({ userId: user.id, tenantId: tenant.id, unitId: null, role });
    }
    return { tenant, tokens };
  };
  const A = await makeTenant('mktp'); const B = await makeTenant('mktpx');
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    const ids = [A.tenant.id, B.tenant.id];
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  await t.test('listing shows the supported provider with its fields and never leaks stored values', async () => {
    const list = await call('GET', '/integrations/marketplace/providers', A.tokens.ADMIN);
    assert.equal(list.status, 200, list.text);
    const ifood = list.body.items.find((item: any) => item.provider === 'ifood');
    assert.ok(ifood, 'ifood is listed');
    assert.deepEqual(ifood.fields.map((field: any) => field.key).sort(), ['cancellationReason', 'clientId', 'clientSecret', 'merchantId']);
    assert.deepEqual(ifood.configuredKeys, []);
    assert.deepEqual(ifood.missingRequired, ['clientId', 'clientSecret']);
    assert.ok(!JSON.stringify(list.body).includes('SECRET'), 'no stored secret is ever returned');
  });

  await t.test('only management profiles manage credentials; unknown providers and unknown fields are refused', async () => {
    assert.equal((await call('GET', '/integrations/marketplace/providers', A.tokens.CASHIER)).status, 403, 'cashier cannot even list');
    // Rappi ganhou adaptador real (rodada 9) e hoje aceita credenciais próprias — a recusa de "provedor sem
    // adaptador" é provada com um slug FORA do catálogo suportado (a rota recusa com 400 e mensagem própria).
    assert.equal((await call('PUT', '/integrations/marketplace/parceiro-inexistente/credentials', A.tokens.ADMIN, { credentials: { clientId: 'x' } })).status, 400, 'provider without a real adapter refuses credentials');
    assert.equal((await call('PUT', '/integrations/marketplace/ifood/credentials', A.tokens.ADMIN, { credentials: { bogus: 'x' } })).status, 400, 'fields that do not apply are refused');
    assert.equal(await prisma.marketplaceProviderConfig.count({ where: { tenantId: A.tenant.id } }), 0, 'refused attempts stored nothing');
  });
  await t.test('credentials are sealed at rest, merged on re-save and audited without values', async () => {
    const saved = await call('PUT', '/integrations/marketplace/ifood/credentials', A.tokens.ADMIN, { credentials: { clientId: 'cid-123', clientSecret: 'sk_live_SECRETVAL' } });
    assert.equal(saved.status, 200, saved.text);
    assert.deepEqual([...saved.body.configuredKeys].sort(), ['clientId', 'clientSecret']);
    assert.ok(!saved.text.includes('SECRETVAL'), 'the response never contains the secret');
    const row = await prisma.marketplaceProviderConfig.findUniqueOrThrow({ where: { tenantId_provider: { tenantId: A.tenant.id, provider: 'ifood' } } });
    assert.ok(row.credentialsEnc && !row.credentialsEnc.includes('SECRETVAL'), 'sealed at rest');
    assert.deepEqual(openProviderCredentials('ifood', row.credentialsEnc!), { clientId: 'cid-123', clientSecret: 'sk_live_SECRETVAL' });
    // Re-save without repeating the secret: values are merged, never lost.
    const merged = await call('PUT', '/integrations/marketplace/ifood/credentials', A.tokens.ADMIN, { credentials: { clientId: 'cid-456' } });
    assert.equal(merged.status, 200);
    const row2 = await prisma.marketplaceProviderConfig.findUniqueOrThrow({ where: { tenantId_provider: { tenantId: A.tenant.id, provider: 'ifood' } } });
    assert.deepEqual(openProviderCredentials('ifood', row2.credentialsEnc!), { clientId: 'cid-456', clientSecret: 'sk_live_SECRETVAL' }, 'merge keeps the previous secret');
    // Audit: the action is recorded and neither payload nor metadata carries the secret.
    const audit = await prisma.auditLog.findMany({ where: { tenantId: A.tenant.id, action: 'MARKETPLACE_CREDENTIALS_UPDATED' }, orderBy: { createdAt: 'asc' } });
    assert.equal(audit.length, 2);
    assert.ok(!JSON.stringify(audit).includes('SECRETVAL'), 'audit never stores secret values');
    assert.deepEqual(audit[1].metadata as any, { provider: 'ifood', changed: ['clientId'], cleared: [] });
  });

  await t.test('credentials are strictly per company: another tenant sees nothing and cannot touch the other row', async () => {
    const seen = await call('GET', '/integrations/marketplace/providers', B.tokens.ADMIN);
    assert.deepEqual(seen.body.items.find((item: any) => item.provider === 'ifood').configuredKeys, [], 'tenant B sees none of tenant A credentials');
    const own = await call('PUT', '/integrations/marketplace/ifood/credentials', B.tokens.ADMIN, { credentials: { clientId: 'cid-B' } });
    assert.equal(own.status, 200);
    const aRow = await prisma.marketplaceProviderConfig.findUniqueOrThrow({ where: { tenantId_provider: { tenantId: A.tenant.id, provider: 'ifood' } } });
    const bRow = await prisma.marketplaceProviderConfig.findUniqueOrThrow({ where: { tenantId_provider: { tenantId: B.tenant.id, provider: 'ifood' } } });
    assert.deepEqual(openProviderCredentials('ifood', aRow.credentialsEnc!), { clientId: 'cid-456', clientSecret: 'sk_live_SECRETVAL' }, 'tenant A row untouched by tenant B writes');
    assert.deepEqual(openProviderCredentials('ifood', bRow.credentialsEnc!), { clientId: 'cid-B' });
  });

  await t.test('clearing removes the sealed payload and is audited', async () => {
    const cleared = await call('DELETE', '/integrations/marketplace/ifood/credentials', B.tokens.ADMIN);
    assert.equal(cleared.status, 200, cleared.text);
    assert.deepEqual(cleared.body.configuredKeys, []);
    const bRow = await prisma.marketplaceProviderConfig.findUniqueOrThrow({ where: { tenantId_provider: { tenantId: B.tenant.id, provider: 'ifood' } } });
    assert.equal(bRow.credentialsEnc, null);
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: B.tenant.id, action: 'MARKETPLACE_CREDENTIALS_CLEARED' } });
    assert.ok(audit, 'clearing is audited');
    assert.ok(!JSON.stringify(audit).includes('cid-B'), 'audit carries no values');
  });
});