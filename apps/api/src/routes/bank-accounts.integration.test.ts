import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Locks the RM Conexão Bancária contract: account CRUD with
// audit, real per-account balances (opening balance + PAID movements), the movement filter by account, tenant
// isolation and the finance-only gate. Fictitious data only; no real money moves anywhere.
const enabled = process.env.RUN_DB_TESTS === '1';

test('bank accounts: CRUD with audit, real balances per account, movement filter, isolation and permissions', { skip: !enabled, timeout: 180_000 }, async t => {
  process.env.JWT_SECRET = 'f'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any, text };
  };
  const suffix = randomBytes(4).toString('hex');
  const makeTenant = async (label: string) => {
    const tenant = await prisma.tenant.create({ data: { name: `${label} ${suffix}`, slug: `${label}-${suffix}`, status: 'ACTIVE' } });
    const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'ADMIN', email: `${label}-${suffix}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
    const cashier = await prisma.user.create({ data: { tenantId: tenant.id, name: 'CAIXA', email: `${label}-c-${suffix}@test.local`, passwordHash: 'x', role: UserRole.CASHIER } });
    return { tenant, adminToken: signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN }), cashierToken: signAccessToken({ userId: cashier.id, tenantId: tenant.id, unitId: null, role: UserRole.CASHIER }) };
  };
  const A = await makeTenant('bka');
  const B = await makeTenant('bkb');
  t.after(async () => {
    await prisma.financialEntry.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.bankAccount.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.user.deleteMany({ where: { tenantId: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [A.tenant.id, B.tenant.id] } } });
    // The server this file opened must be closed (force-closing kept-alive fetch connections first), otherwise the
    // listening socket keeps the event loop alive and the runner never exits.
    server.closeAllConnections?.();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.$disconnect();
  });

  await t.test('a finance user creates an account and the balance starts at the opening balance', async () => {
    const created = await call('POST', '/financial/bank-accounts', A.adminToken, { name: `Conta Itaú ${suffix}`, bank: 'Itaú', agency: '1234', accountNumber: '56789-0', initialBalance: 1000 });
    assert.equal(created.status, 201, created.text);
    const balances = (await call('GET', '/financial/bank-accounts/balances', A.adminToken)).body.items as any[];
    const mine = balances.find(account => account.id === created.body.id);
    assert.ok(mine, 'the new account is listed with its balance');
    assert.equal(Number(mine.balance), 1000);
    assert.equal((await call('GET', '/financial/bank-accounts', A.adminToken)).body.items.length, 1);
    const duplicated = await call('POST', '/financial/bank-accounts', A.adminToken, { name: `conta itaú ${suffix}`, bank: 'Itaú', initialBalance: 1 });
    assert.equal(duplicated.status, 409, 'the account name is unique inside the tenant');
  });

  await t.test('the balance moves exactly once with each PAID movement, and the filter returns only that account', async () => {
    const account = (await call('GET', '/financial/bank-accounts', A.adminToken)).body.items[0];
    await prisma.financialEntry.create({ data: { tenantId: A.tenant.id, type: 'INCOME', description: `Depósito ${suffix}`, amount: 500, status: 'PAID', paidAmount: 500, settledAt: new Date(), bankAccountId: account.id } });
    await prisma.financialEntry.create({ data: { tenantId: A.tenant.id, type: 'EXPENSE', description: `Fornecedor ${suffix}`, amount: 150.5, status: 'PAID', paidAmount: 150.5, settledAt: new Date(), bankAccountId: account.id } });
    const balances = (await call('GET', '/financial/bank-accounts/balances', A.adminToken)).body.items as any[];
    const mine = balances.find(row => row.id === account.id);
    assert.equal(Number(mine.balance), 1349.5);
    assert.equal(mine.income, 500); assert.equal(mine.expense, 150.5);
    const filtered = (await call('GET', `/financial/entries?bankAccountId=${account.id}&pageSize=100`, A.adminToken)).body.items as any[];
    assert.equal(filtered.length, 2);
    assert.ok(filtered.every(entry => entry.bankAccount?.id === account.id));
  });

  await t.test('tenant isolation and deletion rules', async () => {
    const accountA = (await call('GET', '/financial/bank-accounts', A.adminToken)).body.items[0];
    assert.equal((await call('GET', '/financial/bank-accounts', B.adminToken)).body.items.length, 0, 'B sees no account of A');
    assert.equal((await call('DELETE', `/financial/bank-accounts/${accountA.id}`, B.adminToken)).status, 404);
    assert.equal((await call('PATCH', `/financial/bank-accounts/${accountA.id}`, A.adminToken, { name: `Conta renovada ${suffix}` })).status, 200);
    assert.equal((await call('DELETE', `/financial/bank-accounts/${accountA.id}`, A.adminToken)).status, 409, 'accounts with entries are not deleted');
    const fresh = await call('POST', '/financial/bank-accounts', A.adminToken, { name: `Conta vazia ${suffix}`, bank: 'Nubank', initialBalance: 0 });
    assert.equal((await call('DELETE', `/financial/bank-accounts/${fresh.body.id}`, A.adminToken)).status, 200);
  });

  await t.test('only finance roles reach the endpoints', async () => {
    assert.equal((await call('GET', '/financial/bank-accounts/balances', A.cashierToken)).status, 403);
    assert.equal((await call('POST', '/financial/bank-accounts', A.cashierToken, { name: `Conta caixa ${suffix}`, bank: 'Sicredi', initialBalance: 0 })).status, 403);
  });

  await t.test('reconciliation history comes from the audit trail, tenant-scoped and finance-only', async () => {
    // The confirmations are seeded exactly the way POST /bank-reconciliation/confirm records them (AuditLog
    // BANK_RECONCILED with { count }) — the history endpoint reads the audit trail, it never reconstructs it.
    type ReconHistoryItem = { id: string; createdAt: string; actorName: string | null; count: number | null };
    type ReconHistoryPayload = { items: ReconHistoryItem[]; total: number; lastReconciledAt: string | null; unreconciled: number };
    const adminA = await prisma.user.findFirst({ where: { tenantId: A.tenant.id, role: UserRole.ADMIN }, select: { id: true } });
    const adminB = await prisma.user.findFirst({ where: { tenantId: B.tenant.id, role: UserRole.ADMIN }, select: { id: true } });
    assert.ok(adminA && adminB, 'both tenants have their admin user for the audit entries');
    await prisma.auditLog.create({ data: { tenantId: A.tenant.id, actorUserId: adminA.id, action: 'BANK_RECONCILED', entityType: 'FinancialEntry', metadata: { count: 3 }, createdAt: new Date(Date.now() - 60_000) } });
    await prisma.auditLog.create({ data: { tenantId: A.tenant.id, actorUserId: adminA.id, action: 'BANK_RECONCILED', entityType: 'FinancialEntry', metadata: { count: 1 }, createdAt: new Date() } });
    await prisma.auditLog.create({ data: { tenantId: B.tenant.id, actorUserId: adminB.id, action: 'BANK_RECONCILED', entityType: 'FinancialEntry', metadata: { count: 5 }, createdAt: new Date() } });
    const historyA = (await call('GET', '/financial/reconciliation/history', A.adminToken)).body as ReconHistoryPayload;
    assert.equal(historyA.total, 2, 'A sees exactly its two confirmations');
    assert.equal(historyA.items.length, 2);
    assert.deepEqual(historyA.items.map(item => item.count), [1, 3], 'newest first, with the recorded count of each confirmation');
    assert.ok(historyA.items.every(item => item.actorName === 'ADMIN'), 'the confirming operator is named');
    assert.equal(historyA.unreconciled, 2, 'the two PAID entries booked in this suite are the unreconciled ones');
    const historyB = (await call('GET', '/financial/reconciliation/history', B.adminToken)).body as ReconHistoryPayload;
    assert.equal(historyB.total, 1, 'B sees only its own confirmation');
    assert.deepEqual(historyB.items.map(item => item.count), [5]);
    assert.equal((await call('GET', '/financial/reconciliation/history', A.cashierToken)).status, 403, 'finance-only gate');
  });
});