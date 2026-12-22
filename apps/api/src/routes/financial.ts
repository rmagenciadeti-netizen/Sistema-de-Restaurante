import { Router } from 'express';
import { FinancialEntryStatus, FinancialEntryType, Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { serializable } from '../lib/serializable';
import { requireAuth, requireTenant } from '../middleware/auth';
import { FINANCE_ROLES, requireRoles } from '../lib/permissions';
import { safeSection } from '../lib/command-center';

export const financialRoutes = Router();
financialRoutes.use(requireAuth, requireTenant, requireRoles(...FINANCE_ROLES));
financialRoutes.get('/summary', async (req, res, next) => {
  try { const tenantId = req.auth!.tenantId!; const unitId = req.auth!.unitId; const base = { tenantId, ...(unitId ? { unitId } : {}), status: FinancialEntryStatus.PAID }; const [income, expenses, receivableEntries, openPayables, payments] = await Promise.all([prisma.financialEntry.aggregate({ where: { ...base, type: FinancialEntryType.INCOME }, _sum: { amount: true } }), prisma.financialEntry.aggregate({ where: { ...base, type: FinancialEntryType.EXPENSE }, _sum: { amount: true } }), prisma.financialEntry.findMany({ where: { tenantId, ...(unitId ? { unitId } : {}), type: FinancialEntryType.INCOME, status: FinancialEntryStatus.OPEN }, select: { amount: true, paidAmount: true } }), prisma.financialEntry.aggregate({ where: { tenantId, ...(unitId ? { unitId } : {}), type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN }, _sum: { amount: true } }), prisma.payment.aggregate({ where: { tenantId, ...(unitId ? { unitId } : {}), status: 'CONFIRMED' }, _sum: { amount: true }, _count: true })]); const revenue = income._sum.amount ?? new Prisma.Decimal(0); const expense = expenses._sum.amount ?? new Prisma.Decimal(0); const openReceivables = receivableEntries.reduce((sum, entry) => sum.add(entry.amount.sub(entry.paidAmount)), new Prisma.Decimal(0)); return res.json({ revenue, expenses: expense, net: revenue.sub(expense), openReceivables, openPayables: openPayables._sum.amount ?? 0, recordedPayments: payments._sum.amount ?? 0, paymentCount: payments._count }); }
  catch (error) { return next(error); }
});
// GET /financial/overview — the header + dashboard of the RM Conexão Bancária screen: consolidated balances, the period's
// real movements, open payables/receivables (with overdue and due-soon buckets), the DDA boleto indicators, the
// reconciliation counters, the per-day cash-flow series and the 30-day forecast of open entries. Every section
// degrades alone (safeSection) — a pending migration never takes the whole dashboard down.
financialRoutes.get('/overview', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const unitId = req.auth!.unitId;
    const days = Math.min(180, Math.max(1, Number(req.query.days) || 30));
    const from = new Date(Date.now() - days * 86_400_000);
    const now = new Date();
    const inSevenDays = new Date(now.getTime() + 7 * 86_400_000);
    const scope = { tenantId, ...(unitId ? { unitId } : {}) };
    const degraded: { section: string; message: string }[] = [];

    const [balances, periodIncome, periodExpense, periodCount, openPayables, openReceivables, overduePayables, dueSoonPayables, overdueReceivables, boletos, unreconciled, reconciled30, lastMovement, cashflow] = await Promise.all([

      safeSection('RM Bancário · saldos', () => prisma.bankAccount.findMany({ where: { tenantId }, orderBy: { name: 'asc' }, select: { id: true, name: true, bank: true, active: true, initialBalance: true } }).then(async accounts => {
        if (accounts.length === 0) return { accounts: [] as { id: string; name: string; bank: string | null; active: boolean; balance: number }[], consolidated: 0 };
        const movements = await prisma.financialEntry.groupBy({ by: ['bankAccountId', 'type'], where: { tenantId, status: FinancialEntryStatus.PAID, bankAccountId: { not: null } }, _sum: { paidAmount: true } });
        const totals = new Map<string, number>();
        for (const row of movements) totals.set(row.bankAccountId as string, (totals.get(row.bankAccountId as string) ?? 0) + (row.type === FinancialEntryType.INCOME ? Number(row._sum.paidAmount ?? 0) : -Number(row._sum.paidAmount ?? 0)));
        const items = accounts.map(account => ({ id: account.id, name: account.name, bank: account.bank, active: account.active, balance: Number(account.initialBalance) + (totals.get(account.id) ?? 0) }));
        return { accounts: items, consolidated: items.filter(account => account.active).reduce((sum, account) => sum + account.balance, 0) };
      }), { accounts: [] as { id: string; name: string; bank: string | null; active: boolean; balance: number }[], consolidated: 0 } as { accounts: { id: string; name: string; bank: string | null; active: boolean; balance: number }[]; consolidated: number }, degraded),
      safeSection('RM Bancário · entradas do período', () => prisma.financialEntry.aggregate({ where: { ...scope, type: FinancialEntryType.INCOME, status: FinancialEntryStatus.PAID, settledAt: { gte: from } }, _sum: { paidAmount: true } }), null, degraded),
      safeSection('RM Bancário · saídas do período', () => prisma.financialEntry.aggregate({ where: { ...scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.PAID, settledAt: { gte: from } }, _sum: { paidAmount: true } }), null, degraded),
      safeSection('RM Bancário · movimentações do período', () => prisma.financialEntry.count({ where: { ...scope, status: FinancialEntryStatus.PAID, settledAt: { gte: from } } }), null, degraded),
      safeSection('RM Bancário · contas a pagar', () => prisma.financialEntry.aggregate({ where: { ...scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN }, _sum: { amount: true }, _count: { _all: true } }), null, degraded),
      safeSection('RM Bancário · contas a receber', () => prisma.financialEntry.aggregate({ where: { ...scope, type: FinancialEntryType.INCOME, status: FinancialEntryStatus.OPEN }, _sum: { amount: true }, _count: { _all: true } }), null, degraded),
      safeSection('RM Bancário · a pagar vencidas', () => prisma.financialEntry.aggregate({ where: { ...scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN, dueAt: { lt: now } }, _sum: { amount: true }, _count: { _all: true } }), null, degraded),
      safeSection('RM Bancário · a pagar vencendo', () => prisma.financialEntry.aggregate({ where: { ...scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN, dueAt: { gte: now, lte: inSevenDays } }, _sum: { amount: true }, _count: { _all: true } }), null, degraded),
      safeSection('RM Bancário · a receber vencidas', () => prisma.financialEntry.aggregate({ where: { ...scope, type: FinancialEntryType.INCOME, status: FinancialEntryStatus.OPEN, dueAt: { lt: now } }, _sum: { amount: true }, _count: { _all: true } }), null, degraded),

      safeSection('RM Bancário · boletos DDA', async () => {
        const rows = await prisma.ddaBoleto.groupBy({ by: ['status'], where: { tenantId, status: { not: 'CANCELLED' } }, _count: { _all: true }, _sum: { currentAmount: true, originalAmount: true } });
        const pick = (list: string[]) => rows.filter(row => list.includes(row.status));
        const total = (list: typeof rows) => list.reduce((sum, row) => sum + Number(row._sum.currentAmount ?? row._sum.originalAmount ?? 0), 0);
        return { pending: pick(['PENDING', 'IDENTIFIED']).reduce((sum, row) => sum + row._count._all, 0), linked: pick(['LINKED']).reduce((sum, row) => sum + row._count._all, 0), overdue: pick(['OVERDUE']).reduce((sum, row) => sum + row._count._all, 0), paid: pick(['PAID']).reduce((sum, row) => sum + row._count._all, 0), pendingTotal: total(pick(['PENDING', 'IDENTIFIED'])), overdueTotal: total(pick(['OVERDUE'])) };
      }, null, degraded),
      safeSection('RM Bancário · conciliação pendente', () => prisma.financialEntry.count({ where: { tenantId, status: FinancialEntryStatus.PAID, reconciledAt: null, bankAccountId: { not: null } } }), null, degraded),
      safeSection('RM Bancário · correspondências 30 dias', () => prisma.financialEntry.count({ where: { tenantId, reconciledAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } } }), null, degraded),
      safeSection('RM Bancário · última atualização', () => prisma.financialEntry.findFirst({ where: { tenantId }, orderBy: { updatedAt: 'desc' }, select: { updatedAt: true } }), null, degraded),
      safeSection('RM Bancário · fluxo de caixa', () => prisma.$queryRaw<{ day: Date; type: string; total: Prisma.Decimal }[]>(Prisma.sql`
        SELECT date_trunc('day', "settledAt") AS day, "type", COALESCE(SUM("paidAmount"), 0) AS total
        FROM "FinancialEntry"
        WHERE "tenantId" = ${tenantId} AND "status" = 'PAID' AND "settledAt" >= ${from.toISOString()}::timestamp
        ${unitId ? Prisma.sql`AND "unitId" = ${unitId}` : Prisma.empty}
        GROUP BY 1, 2 ORDER BY 1`), [] as { day: Date; type: string; total: Prisma.Decimal }[], degraded),
    ]);

    // Open-entry forecast for the next 30 days (receivables + payables due) — only entries the company booked,
    // never a projection of unknown receipts.
    const forecast = await safeSection('RM Bancário · previsão 30 dias', async () => {
      const rows = await prisma.financialEntry.groupBy({ by: ['type'], where: { ...scope, status: FinancialEntryStatus.OPEN, dueAt: { gte: now, lte: new Date(now.getTime() + 30 * 86_400_000) } }, _sum: { amount: true } });
      const income = rows.find(row => row.type === FinancialEntryType.INCOME)?._sum.amount ?? new Prisma.Decimal(0);
      const expense = rows.find(row => row.type === FinancialEntryType.EXPENSE)?._sum.amount ?? new Prisma.Decimal(0);
      return { receivable: Number(income), payable: Number(expense), net: Number(income) - Number(expense) };
    }, null, degraded);

    const daily = new Map<string, { day: string; income: number; expense: number }>();
    for (const row of cashflow) {
      const key = (row.day instanceof Date ? row.day.toISOString() : String(row.day)).slice(0, 10);
      const bucket = daily.get(key) ?? { day: key, income: 0, expense: 0 };
      if (row.type === 'INCOME') bucket.income += Number(row.total); else bucket.expense += Number(row.total);
      daily.set(key, bucket);
    }
    const series = Array.from({ length: days }, (_, index) => {
      const key = new Date(from.getTime() + index * 86_400_000).toISOString().slice(0, 10);
      return daily.get(key) ?? { day: key, income: 0, expense: 0 };
    });

    return res.json({
      generatedAt: now.toISOString(),
      window: { days, from: from.toISOString() },
      banking: balances,
      period: { income: Number(periodIncome?._sum.paidAmount ?? 0), expense: Number(periodExpense?._sum.paidAmount ?? 0), net: Number(periodIncome?._sum.paidAmount ?? 0) - Number(periodExpense?._sum.paidAmount ?? 0), movements: periodCount },
      payables: { open: Number(openPayables?._sum.amount ?? 0), count: openPayables?._count._all ?? 0, overdue: Number(overduePayables?._sum.amount ?? 0), overdueCount: overduePayables?._count._all ?? 0, dueSoon: Number(dueSoonPayables?._sum.amount ?? 0), dueSoonCount: dueSoonPayables?._count._all ?? 0 },
      receivables: { open: Number(openReceivables?._sum.amount ?? 0), count: openReceivables?._count._all ?? 0, overdue: Number(overdueReceivables?._sum.amount ?? 0), overdueCount: overdueReceivables?._count._all ?? 0 },
      dda: boletos,
      reconciliation: { unreconciled, matches30d: reconciled30 },
      forecast,
      lastUpdatedAt: lastMovement?.updatedAt?.toISOString() ?? null,
      cashflow: series,
      degraded,
    });
  } catch (error) { return next(error); }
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
    if (await prisma.bankAccount.findFirst({ where: { tenantId, name: { equals: input.data.name, mode: 'insensitive' } }, select: { id: true } })) return res.status(409).json({ message: 'Já existe uma conta com este nome.' });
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
// GET /financial/reconciliation/history — the "Histórico de conciliações" of the RM Conexão Bancária screen: the
// audited BANK_RECONCILED confirmations (who confirmed, when, how many entries) plus the real counters. Nothing is
// inferred: the history is exactly what the audit trail recorded, tenant-scoped like every other query here.
financialRoutes.get('/reconciliation/history', async (req, res, next) => {
  try {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(50).default(8) }).safeParse(req.query);
    if (!query.success) return res.status(400).json({ message: 'Invalid pagination' });
    const tenantId = req.auth!.tenantId!;
    const [entries, total, lastReconciled, unreconciled] = await Promise.all([
      prisma.auditLog.findMany({
        where: { tenantId, action: 'BANK_RECONCILED' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.data.limit,
        select: { id: true, createdAt: true, metadata: true, actor: { select: { id: true, name: true } } },
      }),
      prisma.auditLog.count({ where: { tenantId, action: 'BANK_RECONCILED' } }),
      prisma.financialEntry.aggregate({ where: { tenantId, reconciledAt: { not: null } }, _max: { reconciledAt: true } }),
      prisma.financialEntry.count({ where: { tenantId, status: FinancialEntryStatus.PAID, reconciledAt: null, bankAccountId: { not: null } } }),
    ]);
    const items = entries.map(entry => {
      const count = (entry.metadata as { count?: unknown } | null)?.count;
      return { id: entry.id, createdAt: entry.createdAt, actorName: entry.actor?.name ?? null, count: typeof count === 'number' ? count : null };
    });
    return res.json({ items, total, lastReconciledAt: lastReconciled._max.reconciledAt, unreconciled });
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
    if (input.data.name && input.data.name.localeCompare(account.name, 'pt-BR', { sensitivity: 'accent' }) !== 0 && await prisma.bankAccount.findFirst({ where: { tenantId, name: { equals: input.data.name, mode: 'insensitive' }, id: { not: account.id } }, select: { id: true } })) return res.status(409).json({ message: 'Já existe uma conta com este nome.' });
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
