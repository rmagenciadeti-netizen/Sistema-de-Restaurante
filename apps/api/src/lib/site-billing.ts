import { BillingPeriod, LicenseStatus, type Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { addMonths, PERIOD_MONTHS } from './commercial';
import { getSiteSetting } from './site-public';

export class BillingError extends Error {
  constructor(message: string, readonly status = 400, readonly code = 'BILLING_ERROR') { super(message); }
}

type DunningConfig = { retryDays: number[]; graceDays: number; autoSuspend: boolean };
export async function dunningConfig(): Promise<DunningConfig> {
  const raw = await getSiteSetting('checkout');
  const retryDays = Array.isArray(raw.retryDays) ? raw.retryDays.map(Number).filter(value => Number.isFinite(value) && value >= 0).sort((a, b) => a - b) : [1, 3, 5];
  const graceDays = Number.isFinite(Number(raw.graceDays)) ? Math.max(0, Number(raw.graceDays)) : 5;
  return { retryDays: retryDays.length ? retryDays : [1, 3, 5], graceDays, autoSuspend: raw.autoSuspend !== false };
}
const referenceFor = (period: BillingPeriod, at: Date) => `RENOVACAO-${period}-${at.toISOString().slice(0, 7)}`;

async function extendLicense(tx: Prisma.TransactionClient, licenseId: string, months: number, from: Date) {
  const license = await tx.tenantLicense.findUnique({ where: { id: licenseId } });
  if (!license) return null;
  const base = license.validUntil && license.validUntil > from ? license.validUntil : from;
  const validUntil = addMonths(base, months);
  const updated = await tx.tenantLicense.update({ where: { id: licenseId }, data: { validUntil, status: LicenseStatus.ACTIVE } });
  if (license.status === LicenseStatus.SUSPENDED) await tx.tenant.update({ where: { id: license.tenantId }, data: { status: 'ACTIVE' } }).catch(() => undefined);
  return updated;
}

// Pays an invoice and extends the license period; suspended companies are reactivated immediately.
export async function applyInvoicePayment(invoiceId: string, input: { method?: string; reference?: string; paidAt?: Date; actorUserId?: string | null; extendLicense?: boolean; source?: string }) {
  const invoice = await prisma.saaSInvoice.findUnique({ where: { id: invoiceId }, include: { tenant: { include: { license: true } } } });
  if (!invoice) throw new BillingError('Fatura não encontrada.', 404, 'INVOICE_NOT_FOUND');
  if (invoice.status === 'PAID') throw new BillingError('Fatura já está paga.', 409, 'INVOICE_ALREADY_PAID');
  if (invoice.status === 'CANCELLED') throw new BillingError('Fatura cancelada não pode ser paga.', 409, 'INVOICE_CANCELLED');
  const paidAt = input.paidAt ?? new Date();
  const period = invoice.period ?? invoice.tenant.license?.billingPeriod ?? BillingPeriod.MONTHLY;
  const result = await prisma.$transaction(async tx => {
    const updated = await tx.saaSInvoice.update({ where: { id: invoice.id, status: 'OPEN' }, data: { status: 'PAID', paidAt, paymentMethod: input.method ?? 'MANUAL', paymentReference: input.reference ?? null, paidBy: input.actorUserId ?? null } });
    let license = null;
    if (input.extendLicense !== false && invoice.tenant.license) license = await extendLicense(tx, invoice.tenant.license.id, PERIOD_MONTHS[period], paidAt);
    await tx.auditLog.create({ data: { tenantId: invoice.tenantId, actorUserId: input.actorUserId ?? null, action: 'SAAS_INVOICE_PAID', entityType: 'SaaSInvoice', entityId: invoice.id, metadata: { total: invoice.total, method: input.method ?? 'MANUAL', source: input.source ?? 'BILLING_ENGINE' } } });
    return { invoice: updated, license };
  });
  return result;
}

// Runs renewals, dunning retries and delinquency suspension. Idempotent: safe to call repeatedly (worker/cron/admin).
export async function runBillingEngine(now = new Date()) {
  const config = await dunningConfig();
  const summary = { renewals: 0, overdueMarked: 0, retries: 0, suspended: 0, checkedAt: now };
  const licenses = await prisma.tenantLicense.findMany({ where: { status: { in: [LicenseStatus.ACTIVE, LicenseStatus.PENDING] }, validUntil: { lte: now }, billingPeriod: { not: null } }, include: { tenant: { select: { id: true, name: true } }, plan: true } });
  for (const license of licenses) {
    const period = license.billingPeriod ?? BillingPeriod.MONTHLY;
    const reference = referenceFor(period, license.validUntil ?? now);
    const existing = await prisma.saaSInvoice.findFirst({ where: { tenantId: license.tenantId, reference } });
    if (existing) continue;
    let amount = Number(license.contractedPrice ?? 0);
    if (!amount && license.plan) {
      const price = await prisma.planPrice.findFirst({ where: { planId: license.plan.id, period } });
      amount = Number(price?.amount ?? 0);
    }
    if (license.discountPercent && amount > 0) amount = Math.round(amount * (100 - Number(license.discountPercent)) * 100) / 100;
    if (amount <= 0) continue;
    await prisma.saaSInvoice.create({ data: {
      tenantId: license.tenantId, planId: license.planId, reference, status: 'OPEN', period, items: [{ label: `Renovação ${license.plan?.name ?? 'plano'} (${period.toLowerCase()})`, amount }] as Prisma.InputJsonValue,
      subtotal: amount, discount: 0, total: amount, dueDate: license.validUntil ?? now, notes: `Renovação automática do ciclo — ${license.tenant.name}`,
    } });
    summary.renewals += 1;
  }

  const overdue = await prisma.saaSInvoice.findMany({ where: { status: 'OPEN', dueDate: { lt: now } }, include: { tenant: { include: { license: true } } } });
  for (const invoice of overdue) {
    const daysLate = Math.max(0, Math.floor((now.getTime() - invoice.dueDate.getTime()) / 86_400_000));
    const dueRetries = config.retryDays.filter(day => daysLate >= day).length;
    const data: Prisma.SaaSInvoiceUpdateInput = {};
    if (!invoice.overdueAt) { data.overdueAt = now; summary.overdueMarked += 1; }
    if (dueRetries > invoice.attempts) { data.attempts = dueRetries; data.lastAttemptAt = now; summary.retries += dueRetries - invoice.attempts; }
    if (Object.keys(data).length) await prisma.saaSInvoice.update({ where: { id: invoice.id }, data });
    const license = invoice.tenant.license;
    if (config.autoSuspend && daysLate >= config.graceDays && license && license.status === LicenseStatus.ACTIVE) {
      const dueToEnd = !license.validUntil || license.validUntil <= now;
      if (dueToEnd) {
        await prisma.$transaction([
          prisma.tenantLicense.update({ where: { id: license.id }, data: { status: LicenseStatus.SUSPENDED } }),
          prisma.tenant.update({ where: { id: invoice.tenantId }, data: { status: 'SUSPENDED' } }),
          prisma.auditLog.create({ data: { tenantId: invoice.tenantId, action: 'TENANT_SUSPENDED_FOR_DELINQUENCY', entityType: 'SaaSInvoice', entityId: invoice.id, metadata: { daysLate, graceDays: config.graceDays } as Prisma.InputJsonValue } }),
        ]);
        summary.suspended += 1;
      }
    }
  }
  return summary;
}

export type PlanChangeInput = { planId: string; billingPeriod?: BillingPeriod; actorUserId?: string | null; notes?: string };

// Upgrade/downgrade with proportional adjustment over the remaining days of the current period.
export async function changeSubscriptionPlan(tenantId: string, input: PlanChangeInput, now = new Date()) {
  const license = await prisma.tenantLicense.findUnique({ where: { tenantId }, include: { tenant: true, plan: true } });
  if (!license) throw new BillingError('O cliente ainda não possui assinatura.', 404, 'LICENSE_NOT_FOUND');
  const target = await prisma.saaSPlan.findUnique({ where: { id: input.planId }, include: { prices: true, modules: true } });
  if (!target || !target.active || target.status !== 'ACTIVE' || !target.publishedAt) throw new BillingError('Plano de destino não está publicado e ativo.', 422, 'PLAN_UNAVAILABLE');
  const period = input.billingPeriod ?? license.billingPeriod ?? BillingPeriod.MONTHLY;
  const newPrice = target.prices.find(item => item.period === period)?.amount ?? target.prices[0]?.amount;
  if (!newPrice) throw new BillingError('Plano sem preço para o período escolhido.', 422, 'PLAN_NO_PRICE');
  const oldPeriod = license.billingPeriod ?? BillingPeriod.MONTHLY;
  const oldMonthly = Number(license.contractedPrice ?? 0) / PERIOD_MONTHS[oldPeriod];
  const newMonthly = Number(newPrice) / PERIOD_MONTHS[period];
  const periodEnd = license.validUntil ?? addMonths(now, 1);
  const remainingDays = Math.max(0, Math.min(366, Math.ceil((periodEnd.getTime() - now.getTime()) / 86_400_000)));
  const delta = Math.round((newMonthly - oldMonthly) * (remainingDays / 30) * 100) / 100;
  const direction = delta > 0 ? 'UPGRADE' : delta < 0 ? 'DOWNGRADE' : 'SAME';
  const newPlanModules = target.modules.filter(item => !item.optional).map(item => item.moduleKey);
  const oldPlanModules = (await prisma.saaSPlan.findUnique({ where: { id: license.planId ?? '' }, include: { modules: true } }))?.modules.map(item => item.moduleKey) ?? [];

  const outcome = await prisma.$transaction(async tx => {
    let adjustmentInvoiceId: string | null = null;
    if (delta > 0) {
      const invoice = await tx.saaSInvoice.create({ data: {
        tenantId, planId: target.id, reference: `AJUSTE-${direction}-${Date.now()}`, status: 'OPEN', period, items: [{ label: `Ajuste proporcional (${direction.toLowerCase()}) — ${target.name}`, amount: delta }] as Prisma.InputJsonValue,
        subtotal: delta, discount: 0, total: delta, dueDate: now, notes: `${remainingDays} dias restantes no ciclo; diferença mensal R$ ${(newMonthly - oldMonthly).toFixed(2)}.`,
      } });
      adjustmentInvoiceId = invoice.id;
    }
    const updatedLicense = await tx.tenantLicense.update({ where: { id: license.id }, data: { planId: target.id, billingPeriod: period, contractedPrice: newPrice, maxUnits: target.maxUnits, maxUsers: target.maxUsers } });
    for (const moduleKey of newPlanModules) await tx.tenantModule.upsert({ where: { tenantId_moduleKey: { tenantId, moduleKey } }, create: { tenantId, moduleKey, source: 'PLAN' }, update: {} });
    const removable = oldPlanModules.filter(key => !newPlanModules.includes(key));
    if (removable.length) await tx.tenantModule.deleteMany({ where: { tenantId, moduleKey: { in: removable }, source: 'PLAN' } });
    await tx.auditLog.create({ data: { tenantId, actorUserId: input.actorUserId ?? null, action: 'SUBSCRIPTION_PLAN_CHANGED', entityType: 'TenantLicense', entityId: license.id, metadata: { from: license.planId, to: target.id, direction, remainingDays, delta, adjustmentInvoiceId, notes: input.notes ?? null } as Prisma.InputJsonValue } });
    return { license: updatedLicense, adjustmentInvoiceId };
  });
  return { direction, delta, remainingDays, from: license.planId, to: target.id, monthlyFrom: oldMonthly, monthlyTo: newMonthly, ...outcome };
}

// Cancels a subscription at the end of the already paid period (keeps access until validUntil).
export async function cancelSubscription(tenantId: string, reason: string, actorUserId?: string | null) {
  const license = await prisma.tenantLicense.findUnique({ where: { tenantId } });
  if (!license) throw new BillingError('O cliente ainda não possui assinatura.', 404, 'LICENSE_NOT_FOUND');
  const updated = await prisma.$transaction(async tx => {
    const result = await tx.tenantLicense.update({ where: { id: license.id }, data: { status: LicenseStatus.CANCELLED, notes: reason.slice(0, 500) } });
    await tx.auditLog.create({ data: { tenantId, actorUserId: actorUserId ?? null, action: 'SUBSCRIPTION_CANCELLED', entityType: 'TenantLicense', entityId: license.id, metadata: { reason, validUntil: license.validUntil?.toISOString() ?? null } as Prisma.InputJsonValue } });
    return result;
  });
  return updated;
}

// Metrics for the commercial dashboard/reports.
export async function commercialMetrics() {
  const now = new Date();
  const [tenants, activeTenants, licenses, invoices, checkouts, leads, proposals] = await Promise.all([
    prisma.tenant.count(), prisma.tenant.count({ where: { status: 'ACTIVE' } }),
    prisma.tenantLicense.findMany({ where: { status: { in: ['ACTIVE', 'PENDING'] } }, include: { plan: { select: { id: true, name: true, key: true } } } }),
    prisma.saaSInvoice.findMany({ where: { status: { in: ['OPEN', 'PAID'] } }, select: { status: true, total: true, dueDate: true, paidAt: true, period: true, createdAt: true } }),
    prisma.commercialCheckout.findMany({ select: { status: true, createdAt: true, provisionedAt: true, planSnapshot: true } }),
    prisma.saaSLead.findMany({ select: { stage: true, createdAt: true, source: true, segment: true, campaign: true, convertedAt: true } }),
    prisma.commercialProposal.findMany({ select: { status: true, totalFirstPayment: true, createdAt: true, acceptedAt: true } }),
  ]);
  const mrr = licenses.reduce((sum, license) => { const period = license.billingPeriod ?? 'MONTHLY'; return sum + Number(license.contractedPrice ?? 0) / PERIOD_MONTHS[period as BillingPeriod]; }, 0);
  const paid = invoices.filter(item => item.status === 'PAID');
  const open = invoices.filter(item => item.status === 'OPEN');
  const byStatus = (list: { status: string }[]) => list.reduce<Record<string, number>>((acc, item) => { acc[item.status] = (acc[item.status] ?? 0) + 1; return acc; }, {});
  const provisioned = checkouts.filter(item => item.status === 'PROVISIONED').length;
  const conversion = checkouts.length ? Math.round((provisioned / checkouts.length) * 1000) / 10 : 0;
  const byPlan = new Map<string, { name: string; count: number; mrr: number }>();
  for (const license of licenses) {
    const key = license.planId ?? 'none'; const name = license.plan?.name ?? 'Sem plano';
    const entry = byPlan.get(key) ?? { name, count: 0, mrr: 0 }; entry.count += 1;
    entry.mrr += Number(license.contractedPrice ?? 0) / PERIOD_MONTHS[(license.billingPeriod ?? 'MONTHLY') as BillingPeriod];
    byPlan.set(key, entry);
  }
  const funnel = await commercialFunnel();
  return {
    generatedAt: now, tenants, activeTenants, mrr: Math.round(mrr * 100) / 100, arr: Math.round(mrr * 12 * 100) / 100,
    revenuePaid: paid.reduce((sum, item) => sum + Number(item.total), 0), openInvoices: open.length, overdueInvoices: open.filter(item => item.dueDate < now).length,
    openAmount: open.reduce((sum, item) => sum + Number(item.total), 0), invoicesByStatus: byStatus(invoices), checkouts: byStatus(checkouts), checkoutConversion: conversion,
    leads: { total: leads.length, byStage: byStatus(leads.map(item => ({ status: item.stage }))), bySource: leads.reduce<Record<string, number>>((acc, item) => { const key = item.source || 'desconhecida'; acc[key] = (acc[key] ?? 0) + 1; return acc; }, {}) },
    proposals: { ...byStatus(proposals), totalValue: proposals.reduce((sum, item) => sum + Number(item.totalFirstPayment), 0) },
    byPlan: [...byPlan.values()].sort((a, b) => b.mrr - a.mrr), funnel,
  };
}

export async function commercialFunnel() {
  const stages = ['NEW', 'CONTACTED', 'DEMO_REQUESTED', 'DEMO_DONE', 'PROPOSAL_SENT', 'NEGOTIATION', 'CONTRACT_SENT', 'AWAITING_PAYMENT', 'WON', 'LOST'];
  const counts = await prisma.saaSLead.groupBy({ by: ['stage'], _count: { _all: true } });
  const map = new Map(counts.map(item => [item.stage, item._count._all]));
  return stages.map(stage => ({ stage, count: map.get(stage) ?? 0 }));
}
