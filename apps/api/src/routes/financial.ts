import { Router } from 'express';
import { FinancialEntryStatus, FinancialEntryType, Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { serializable } from '../lib/serializable';
import { requireAuth, requireTenant } from '../middleware/auth';
import { FINANCE_ROLES, requireRoles } from '../lib/permissions';

export const financialRoutes = Router();
financialRoutes.use(requireAuth, requireTenant, requireRoles(...FINANCE_ROLES));
financialRoutes.get('/summary', async (req, res, next) => {
  try { const tenantId = req.auth!.tenantId!; const unitId = req.auth!.unitId; const base = { tenantId, ...(unitId ? { unitId } : {}), status: FinancialEntryStatus.PAID }; const [income, expenses, receivableEntries, openPayables, payments] = await Promise.all([prisma.financialEntry.aggregate({ where: { ...base, type: FinancialEntryType.INCOME }, _sum: { amount: true } }), prisma.financialEntry.aggregate({ where: { ...base, type: FinancialEntryType.EXPENSE }, _sum: { amount: true } }), prisma.financialEntry.findMany({ where: { tenantId, ...(unitId ? { unitId } : {}), type: FinancialEntryType.INCOME, status: FinancialEntryStatus.OPEN }, select: { amount: true, paidAmount: true } }), prisma.financialEntry.aggregate({ where: { tenantId, ...(unitId ? { unitId } : {}), type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN }, _sum: { amount: true } }), prisma.payment.aggregate({ where: { tenantId, ...(unitId ? { unitId } : {}), status: 'CONFIRMED' }, _sum: { amount: true }, _count: true })]); const revenue = income._sum.amount ?? new Prisma.Decimal(0); const expense = expenses._sum.amount ?? new Prisma.Decimal(0); const openReceivables = receivableEntries.reduce((sum, entry) => sum.add(entry.amount.sub(entry.paidAmount)), new Prisma.Decimal(0)); return res.json({ revenue, expenses: expense, net: revenue.sub(expense), openReceivables, openPayables: openPayables._sum.amount ?? 0, recordedPayments: payments._sum.amount ?? 0, paymentCount: payments._count }); }
  catch (error) { return next(error); }
});
financialRoutes.get('/entries', async (req, res, next) => {
  try {
    const query = z.object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(100),
      type: z.nativeEnum(FinancialEntryType).optional(),
      status: z.nativeEnum(FinancialEntryStatus).optional(),
      bankAccountId: z.string().uuid().optional(),
    }).safeParse(req.query);
    if (!query.success) return res.status(400).json({ message: 'Invalid filters or pagination' });
    const { page, pageSize, type, status, bankAccountId } = query.data;
    const where = { tenantId: req.auth!.tenantId!, ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}), ...(type ? { type } : {}), ...(status ? { status } : {}), ...(bankAccountId ? { bankAccountId } : {}) };
    const [items, total] = await Promise.all([
      // Entries created by the data migration carry the supplier/customer, cost centre and bank account they were linked to.
      prisma.financialEntry.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize, include: { supplier: { select: { id: true, name: true } }, customer: { select: { id: true, name: true } }, costCenter: { select: { id: true, name: true } }, bankAccount: { select: { id: true, name: true } } } }),
      prisma.financialEntry.count({ where }),
    ]);
    return res.json({ items, total, page, pageSize });
  }
  catch (error) { return next(error); }
});
financialRoutes.get('/cost-centers', async (req, res, next) => {
  try { const items = await prisma.costCenter.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: { name: 'asc' } }); return res.json({ items, total: items.length }); } catch (error) { return next(error); }
});
financialRoutes.get('/bank-accounts', async (req, res, next) => {
  try { const items = await prisma.bankAccount.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: { name: 'asc' } }); return res.json({ items, total: items.length }); } catch (error) { return next(error); }
});
// Account management (the RM Conexão Bancária screen): the account itself is bookkeeping — it never connects to a
// bank by itself, and nothing here talks to any financial institution.
financialRoutes.post('/bank-accounts', async (req, res, next) => {
  try {
    const input = z.object({
      name: z.string().trim().min(2).max(60), bank: z.string().trim().min(2).max(60), agency: z.string().trim().max(20).optional(),
      accountNumber: z.string().trim().max(30).optional(), initialBalance: z.number().min(-9999999999.99).max(9999999999.99).multipleOf(0.01).default(0),
      initialBalanceAt: z.string().datetime().optional(), active: z.boolean().default(true),
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    if (await prisma.bankAccount.findFirst({ where: { tenantId, name: input.data.name }, select: { id: true } })) return res.status(409).json({ message: 'Já existe uma conta com este nome.' });
    const account = await prisma.$transaction(async tx => {
      const created = await tx.bankAccount.create({ data: { ...input.data, tenantId, initialBalanceAt: input.data.initialBalanceAt ? new Date(input.data.initialBalanceAt) : undefined } });
      await tx.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'BANK_ACCOUNT_CREATED', entityType: 'BankAccount', entityId: created.id, metadata: { name: created.name, bank: created.bank } } });
      return created;
    });
    return res.status(201).json(account);
  } catch (error) { return next(error); }
});
// Real balance per account: the opening balance plus every PAID movement booked to it (income in, expense out),
// with the reconciliation counters. Averages and projections are never invented here.
financialRoutes.get('/bank-accounts/balances', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const [accounts, movements, pending] = await Promise.all([
      prisma.bankAccount.findMany({ where: { tenantId }, orderBy: { name: 'asc' } }),
      prisma.financialEntry.groupBy({ by: ['bankAccountId', 'type'], where: { tenantId, status: FinancialEntryStatus.PAID, bankAccountId: { not: null } }, _sum: { paidAmount: true }, _count: { _all: true } }),
      prisma.financialEntry.groupBy({ by: ['bankAccountId'], where: { tenantId, status: FinancialEntryStatus.PAID, reconciledAt: null, bankAccountId: { not: null } }, _count: { _all: true } }),
    ]);
    const totals = new Map<string, { income: number; expense: number; entries: number }>();
    for (const row of movements) {
      const key = row.bankAccountId as string;
      const bucket = totals.get(key) ?? { income: 0, expense: 0, entries: 0 };
      if (row.type === FinancialEntryType.INCOME) bucket.income += Number(row._sum.paidAmount ?? 0); else bucket.expense += Number(row._sum.paidAmount ?? 0);
      bucket.entries += row._count._all;
      totals.set(key, bucket);
    }
    const pendingByAccount = new Map(pending.map(row => [row.bankAccountId as string, row._count._all]));
    const items = accounts.map(account => {
      const sums = totals.get(account.id) ?? { income: 0, expense: 0, entries: 0 };
      return { ...account, income: sums.income, expense: sums.expense, balance: Number(account.initialBalance) + sums.income - sums.expense, entries: sums.entries, unreconciled: pendingByAccount.get(account.id) ?? 0 };
    });
    return res.json({ items, total: items.length });
  } catch (error) { return next(error); }
});
financialRoutes.patch('/bank-accounts/:id', async (req, res, next) => {
  try {
    const input = z.object({
      name: z.string().trim().min(2).max(60).optional(), bank: z.string().trim().min(2).max(60).optional(), agency: z.string().trim().max(20).nullish(),
      accountNumber: z.string().trim().max(30).nullish(), initialBalance: z.number().min(-9999999999.99).max(9999999999.99).multipleOf(0.01).optional(),
      initialBalanceAt: z.string().datetime().nullish(), active: z.boolean().optional(),
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const account = await prisma.bankAccount.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true, name: true } });
    if (!account) return res.status(404).json({ message: 'Bank account not found' });
    if (input.data.name && input.data.name !== account.name && await prisma.bankAccount.findFirst({ where: { tenantId, name: input.data.name, id: { not: account.id } }, select: { id: true } })) return res.status(409).json({ message: 'Já existe uma conta com este nome.' });
    const updated = await prisma.$transaction(async tx => {
      const saved = await tx.bankAccount.update({ where: { id: account.id }, data: { ...input.data, initialBalanceAt: input.data.initialBalanceAt === null ? null : input.data.initialBalanceAt ? new Date(input.data.initialBalanceAt) : undefined } });
      await tx.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'BANK_ACCOUNT_UPDATED', entityType: 'BankAccount', entityId: account.id } });
      return saved;
    });
    return res.json(updated);
  } catch (error) { return next(error); }
});
financialRoutes.delete('/bank-accounts/:id', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const account = await prisma.bankAccount.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true } });
    if (!account) return res.status(404).json({ message: 'Bank account not found' });
    if (await prisma.financialEntry.count({ where: { bankAccountId: account.id } }) > 0) return res.status(409).json({ message: 'A conta tem lançamentos vinculados; desative-a em vez de excluir.' });
    await prisma.$transaction(async tx => {
      await tx.bankAccount.delete({ where: { id: account.id } });
      await tx.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'BANK_ACCOUNT_DELETED', entityType: 'BankAccount', entityId: account.id } });
    });
    return res.json({ deleted: true });
  } catch (error) { return next(error); }
});
financialRoutes.post('/entries', async (req, res, next) => {
  try {
    const input = z.object({ description: z.string().trim().min(2).max(200), type: z.nativeEnum(FinancialEntryType), category: z.string().trim().max(100).optional(), amount: z.number().positive().max(9999999999.99).multipleOf(0.01), unitId: z.string().uuid().optional(), dueAt: z.string().datetime().optional(), status: z.nativeEnum(FinancialEntryStatus).default('OPEN') }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const { tenantId, userId } = req.auth!; const unitId = input.data.unitId ?? req.auth!.unitId;
    if (req.auth!.unitId && unitId !== req.auth!.unitId) return res.status(403).json({ message: 'Unit access denied' });
    if (unitId && !await prisma.unit.findFirst({ where: { id: unitId, tenantId: tenantId! } })) return res.status(400).json({ message: 'Unit does not belong to this tenant' });
    const category = input.data.category ? (await prisma.financialCategory.findFirst({ where: { tenantId: tenantId!, type: input.data.type, name: { equals: input.data.category, mode: 'insensitive' } }, select: { name: true } }))?.name ?? input.data.category : undefined;
    const item = await prisma.$transaction(async tx => {
      const created = await tx.financialEntry.create({ data: { ...input.data, category, tenantId: tenantId!, unitId, paidAmount: input.data.status === 'PAID' ? input.data.amount : 0, dueAt: input.data.dueAt ? new Date(input.data.dueAt) : undefined, settledAt: input.data.status === 'PAID' ? new Date() : undefined } });
      await tx.auditLog.create({ data: { tenantId: tenantId!, actorUserId: userId, action: 'FINANCIAL_ENTRY_CREATED', entityType: 'FinancialEntry', entityId: created.id, metadata: { status: created.status, type: created.type } } });
      return created;
    });
    return res.status(201).json(item);
  }
  catch (error) { return next(error); }
});

financialRoutes.post('/entries/:id/settle', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const scope = { id: req.params.id, tenantId, ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}) };
    const result = await serializable(prisma, async tx => {
      const entry = await tx.financialEntry.findFirst({ where: scope });
      if (!entry) return { status: 404, message: 'Financial entry not found' } as const;
      if (entry.status !== FinancialEntryStatus.OPEN) return { status: 409, message: 'Only open entries can be settled' } as const;
      if (entry.orderId) return { status: 409, message: 'Promissory entries must be received through the order payment flow.' } as const;
      const updated = await tx.financialEntry.update({ where: { id: entry.id }, data: { status: FinancialEntryStatus.PAID, paidAmount: entry.amount, settledAt: new Date() } });
      await tx.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'FINANCIAL_ENTRY_SETTLED', entityType: 'FinancialEntry', entityId: entry.id } });
      return { status: 200, entry: updated } as const;
    });
    if (result.status !== 200) return res.status(result.status).json({ message: result.message });
    return res.json(result.entry);
  } catch (error) { return next(error); }
});
