import { Router } from 'express';
import { FinancialEntryStatus, FinancialEntryType, OrderStatus, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { can } from '../lib/access/can';
import { readWorkerHealth } from '../lib/worker-health';
import { DOMAINS, domainPermission } from '../lib/ai/domains';
import { buildAlerts, certificateAlerts, classifyFiscalFailures, completeTrend, fiscalConfigAlerts, numberingAlerts, pendingGroups, percentChange, sortAlerts, safeSection, type DegradedSection, type CCAlert } from '../lib/command-center';
import { RM_CONNECT_PARTNERS } from '../lib/marketplace-provider-config';
import { describeDeliveryError } from '../lib/delivery-errors';

// RM Central de Comando — the consolidation endpoints of the mega dashboard. Every number comes from the module
// that owns the data (orders, financial, banking, inventory, fiscal, integrations, worker) — this router only
// aggregates, never duplicates. Sections respect the module permissions: a user without financial:query never
// receives financial numbers, exactly like inside the modules themselves.
export const commandCenterRoutes = Router();
commandCenterRoutes.use(requireAuth, requireTenant);

type Ctx = { tenantId: string; unitId: string | null; scope: { tenantId: string; unitId?: string } };

const ctxOf = (req: Parameters<typeof can>[0] & { auth?: { tenantId?: string | null; unitId?: string | null } }): Ctx => {
  const tenantId = req.auth!.tenantId!;
  const unitId = req.auth!.unitId ?? null;
  return { tenantId, unitId, scope: { tenantId, ...(unitId ? { unitId } : {}) } };
};

// Gathers every alert source of the tenant, honoring the module permissions: a source the user cannot see is
// reported as blocked (the panel shows a locked card) instead of silently hiding real problems.
export async function collectAlerts(req: { auth?: { tenantId?: string | null; unitId?: string | null; access?: { has: (key: string) => boolean } } }): Promise<{ alerts: CCAlert[]; blocked: string[]; degraded: DegradedSection[] }> {
  const ctx = ctxOf(req as never);
  const now = new Date();
  const weekAhead = new Date(now.getTime() + 7 * 86_400_000);
  const monthAgo = new Date(now.getTime() - 30 * 86_400_000);
  const twoHoursAgo = new Date(now.getTime() - 2 * 3_600_000);

  const mayFinance = can(req as never, 'financial:query');
  const mayBanking = can(req as never, 'banking.connections:query');
  const mayStock = can(req as never, 'inventory:query');
  const mayFiscal = can(req as never, 'fiscal.documents:query');
  const mayIntegrations = can(req as never, 'integrations.api:query');
  const blocked = [!mayFinance && 'FINANCE', !mayBanking && 'BANKING', !mayStock && 'STOCK', !mayFiscal && 'FISCAL', !mayIntegrations && 'INTEGRATIONS'].filter(Boolean) as string[];

  const degraded: DegradedSection[] = [];
  const [overdue, overdueNearest, dueSoon, worker, ifoodRun, bankAccounts, unreconciled, products, rejected, fiscalByStatus, contingency, stalledCount, stalledOldest, ddaGroups, partnerState, fiscalSettingsRow, fiscalUnitRows, fiscalFailureEvents, fiscalAlertDocs] = await Promise.all([
    mayFinance ? safeSection('Financeiro · contas vencidas', () => prisma.financialEntry.aggregate({ where: { ...ctx.scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN, dueAt: { lt: now } }, _sum: { amount: true }, _count: { _all: true } }), null, degraded) : null,
    mayFinance ? safeSection('Financeiro · vencimento mais próximo', () => prisma.financialEntry.findFirst({ where: { ...ctx.scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN, dueAt: { lt: now } }, orderBy: { dueAt: 'asc' }, select: { dueAt: true } }), null, degraded) : null,
    mayFinance ? safeSection('Financeiro · contas a vencer', () => prisma.financialEntry.aggregate({ where: { ...ctx.scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN, dueAt: { gte: now, lte: weekAhead } }, _sum: { amount: true }, _count: { _all: true } }), null, degraded) : null,
    readWorkerHealth(prisma).catch(() => null),
    mayIntegrations ? safeSection('Integrações · iFood', () => prisma.ifoodSyncRun.findFirst({ where: { tenantId: ctx.tenantId }, orderBy: { updatedAt: 'desc' } }), null, degraded) : null,
    mayBanking ? safeSection('RM Conexão Bancária · contas', () => prisma.bankAccount.count({ where: { tenantId: ctx.tenantId } }), 0, degraded) : 0,
    mayBanking ? safeSection('RM Conexão Bancária · conciliação', () => prisma.financialEntry.count({ where: { tenantId: ctx.tenantId, status: FinancialEntryStatus.PAID, reconciledAt: null, bankAccountId: { not: null } } }), 0, degraded) : 0,
    mayStock ? safeSection('Estoque · produtos controlados', () => prisma.product.findMany({ where: { ...ctx.scope, active: true, stockControlled: true }, select: { name: true, stockQuantity: true, stockMin: true }, take: 5000 }), [] as Array<{ name: string; stockQuantity: Prisma.Decimal; stockMin: Prisma.Decimal | null }>, degraded) : [],
    mayFiscal ? safeSection('Fiscal · rejeitados', () => prisma.fiscalDocument.findMany({ where: { tenantId: ctx.tenantId, status: 'REJECTED', createdAt: { gte: monthAgo } }, select: { number: true, kind: true, error: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 5 }), [], degraded) : [],
    mayFiscal ? safeSection('Fiscal · situação', () => prisma.fiscalDocument.groupBy({ by: ['status'], where: { tenantId: ctx.tenantId, createdAt: { gte: monthAgo } }, _count: { _all: true } }), [], degraded) : [],
    mayFiscal ? safeSection('Fiscal · contingência', () => prisma.fiscalDocument.count({ where: { tenantId: ctx.tenantId, status: 'CONTINGENCY', createdAt: { gte: monthAgo } } }), 0, degraded) : 0,
    safeSection('Operação · pedidos parados', () => prisma.order.count({ where: { ...ctx.scope, status: { in: [OrderStatus.OPEN, OrderStatus.PREPARING, OrderStatus.READY] }, createdAt: { lt: twoHoursAgo } } }), 0, degraded),
    safeSection('Operação · pedido mais antigo', () => prisma.order.findFirst({ where: { ...ctx.scope, status: { in: [OrderStatus.OPEN, OrderStatus.PREPARING, OrderStatus.READY] } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }), null, degraded),
    mayBanking ? safeSection('DDA · boletos', () => prisma.ddaBoleto.groupBy({ by: ['status'], where: { tenantId: ctx.tenantId, status: { in: ['OVERDUE', 'PENDING'] } }, _count: { _all: true }, _sum: { originalAmount: true } }), [], degraded) : [],
    mayIntegrations ? safeSection('RM Connect · parceiros', async () => ({
      configs: await prisma.marketplaceProviderConfig.findMany({ where: { tenantId: ctx.tenantId }, select: { provider: true, credentialsUpdatedAt: true, lastTestOk: true } }),
      setups: await prisma.partnerSetup.findMany({ where: { tenantId: ctx.tenantId }, select: { provider: true, protocol: true, externalStatus: true } }),
    }), null, degraded) : null,
    mayFiscal ? safeSection('Fiscal · configurações', () => prisma.fiscalSettings.findUnique({ where: { tenantId: ctx.tenantId } }), null, degraded) : null,
    mayFiscal ? safeSection('Fiscal · estabelecimentos', () => prisma.fiscalUnitConfig.findMany({ where: { tenantId: ctx.tenantId }, select: { issuer: true, certPfxEnc: true, certValidTo: true, unit: { select: { name: true } } } }), [] as Array<{ issuer: Prisma.JsonValue; certPfxEnc: string | null; certValidTo: Date | null; unit: { name: string } | null }>, degraded) : [],
    mayFiscal ? safeSection('Fiscal · eventos', () => prisma.fiscalEvent.findMany({ where: { tenantId: ctx.tenantId, createdAt: { gte: monthAgo }, status: { in: ['COMMUNICATION_FAILURE', 'REJECTED'] } }, select: { status: true, message: true }, orderBy: { createdAt: 'desc' }, take: 200 }), [], degraded) : [],
    mayFiscal ? safeSection('Fiscal · documentos', () => prisma.fiscalDocument.findMany({ where: { tenantId: ctx.tenantId, createdAt: { gte: monthAgo }, status: { in: ['AUTHORIZED', 'REJECTED'] } }, select: { kind: true, series: true, number: true, accessKey: true, status: true, error: true, qrVersion: true }, orderBy: { createdAt: 'desc' }, take: 2000 }), [] as Array<{ kind: string; series: string | null; number: string | null; accessKey: string | null; status: string; error: string | null; qrVersion: number | null }>, degraded) : [],
  ]);

  const stockLowItems = products
    .filter(product => product.stockMin !== null && Number(product.stockQuantity) <= Number(product.stockMin))
    .map(product => ({ name: product.name, stock: Number(product.stockQuantity), minimum: Number(product.stockMin ?? 0) }));
  const statusCount = (status: string) => fiscalByStatus.find(row => row.status === status)?._count._all ?? 0;
  const ddaCount = (status: string) => ddaGroups.find(row => row.status === status)?._count._all ?? 0;
  const ddaTotal = (status: string) => Number(ddaGroups.find(row => row.status === status)?._sum.originalAmount ?? 0);
  const whatsappLive = worker?.whatsappSessions?.sessions ? worker.whatsappSessions.sessions.live : null;

  // RM Connect partner alerts, derived only from rows the restaurant itself created (a flow never started stays
  // silent). Labels come from the catalog; the alert deep-links straight to the partner screen.
  const partnerLabel = (provider: string) => RM_CONNECT_PARTNERS[provider as keyof typeof RM_CONNECT_PARTNERS]?.label ?? provider;
  const partnersConfigured = new Set((partnerState?.configs ?? []).filter(config => config.credentialsUpdatedAt !== null).map(config => config.provider));
  const partnersTestFailed = (partnerState?.configs ?? []).filter(config => config.lastTestOk === false).map(config => ({ slug: config.provider, label: partnerLabel(config.provider) }));
  const partnersAwaitingCredentials = (partnerState?.setups ?? []).filter(setup => !partnersConfigured.has(setup.provider)).map(setup => ({ slug: setup.provider, label: partnerLabel(setup.provider) }));
  const partnersAwaitingHomologation = (partnerState?.setups ?? []).filter(setup => setup.protocol !== null && (setup.externalStatus === null || setup.externalStatus === 'AWAITING_PARTNER' || setup.externalStatus === 'IN_ANALYSIS')).map(setup => ({ slug: setup.provider, label: partnerLabel(setup.provider) }));

  const authorizedDocs = fiscalAlertDocs.filter(doc => doc.status === 'AUTHORIZED');
  const certificate = certificateAlerts([
    ...(fiscalSettingsRow ? [{ label: 'Conta', certPfxEnc: fiscalSettingsRow.certPfxEnc, certValidTo: fiscalSettingsRow.certValidTo }] : []),
    ...fiscalUnitRows.filter(row => row.certPfxEnc && row.certValidTo).map(row => ({ label: row.unit?.name ?? 'Estabelecimento', certPfxEnc: row.certPfxEnc, certValidTo: row.certValidTo })),
  ], now);
  const failures = classifyFiscalFailures(fiscalFailureEvents, fiscalAlertDocs);
  const configAlerts = fiscalConfigAlerts({
    provider: fiscalSettingsRow?.provider ?? null,
    settings: fiscalSettingsRow,
    units: fiscalUnitRows.map(row => ({ label: row.unit?.name ?? 'Estabelecimento', issuer: row.issuer })),
  });

  const source = {
    accountsOverdue: { count: overdue?._count._all ?? 0, total: Number(overdue?._sum.amount ?? 0), nearestDueAt: overdueNearest?.dueAt?.toISOString() ?? null },
    accountsDueSoon: { count: dueSoon?._count._all ?? 0, total: Number(dueSoon?._sum.amount ?? 0) },
    stockLow: { count: stockLowItems.length, items: stockLowItems.slice(0, 5) },
    stockOut: { count: products.filter(product => Number(product.stockQuantity) <= 0).length },
    fiscalRejected: { count: statusCount('REJECTED'), items: rejected.map(item => ({ number: item.number, kind: item.kind, error: item.error, createdAt: item.createdAt.toISOString() })) },
    fiscalPending: { count: statusCount('PENDING') + statusCount('PROCESSING') },
    fiscalContingency: { count: contingency },
    fiscalCertificate: certificate,
    fiscalCommunication: failures.communication,
    fiscalSignature: failures.signature,
    fiscalNumbering: numberingAlerts(authorizedDocs),
    fiscalConfig: { issues: configAlerts.issues },
    fiscalQr: { incompatible: [...configAlerts.qrIncompatible, ...authorizedDocs.filter(doc => doc.kind === 'NFCE' && doc.qrVersion === null && doc.number).slice(0, 5).map(doc => `NFC-e nº ${doc.number} sem versão de QR registrada`)] },
    worker: worker ? { status: worker.status, reason: worker.reason } : null,
    whatsappLive,
    ifoodFailing: ifoodRun && ifoodRun.consecutiveFailures > 0 ? { consecutiveFailures: ifoodRun.consecutiveFailures, lastError: null } : null,
    bankUnreconciled: { count: unreconciled },
    bankAccounts: { count: bankAccounts },
    ordersStalled: { count: stalledCount, oldestMinutes: stalledOldest ? Math.round((now.getTime() - stalledOldest.createdAt.getTime()) / 60_000) : null },
    ddaOverdue: { count: ddaCount('OVERDUE'), total: ddaTotal('OVERDUE') },
    ddaUnidentified: { count: ddaCount('PENDING') },
    partners: { awaitingCredentials: partnersAwaitingCredentials, testFailed: partnersTestFailed, awaitingHomologation: partnersAwaitingHomologation },
  };
  return { alerts: sortAlerts(buildAlerts(source)), blocked, degraded };
}

const clampDays = (raw: unknown) => { const value = Number(raw); return Number.isFinite(value) ? Math.min(90, Math.max(1, Math.round(value))) : 7; };

// GET /command-center/overview?days=7 — the top cards, the sales chart and every section of the Central.
// GET /command-center/comunicacao — every automatic message of the tenant, grouped by the module that produced it
// (prefix of the dedup key) and by real status; plus the last failures with their reason. Only aggregates the
// outbox, never duplicates it.
commandCenterRoutes.get('/comunicacao', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const days = clampDays(req.query.days);
    const now = new Date();
    const from = new Date(now.getTime() - days * 86_400_000);
    const scope = { tenantId, createdAt: { gte: from, lte: now } };
    const [byStatus, failures, failedByCode, unsentCampaigns, automationSchedules, session] = await Promise.all([
      prisma.whatsappMessage.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
      prisma.whatsappMessage.findMany({ where: { ...scope, status: 'FAILED' }, orderBy: { createdAt: 'desc' }, take: 15, select: { id: true, toPhone: true, template: true, error: true, errorCode: true, dedupKey: true, createdAt: true, sentAt: true, attempts: true, lastAttemptAt: true } }),
      prisma.whatsappMessage.groupBy({ by: ['errorCode', 'error'], where: { ...scope, status: 'FAILED' }, _count: { _all: true } }),
      prisma.whatsappMessage.findMany({ where: { tenantId, status: 'FAILED', dedupKey: { startsWith: 'campaign:' } }, select: { dedupKey: true }, take: 2000 }),
      prisma.reportSchedule.findMany({ where: { tenantId, active: true }, select: { id: true, kind: true, frequency: true, timeOfDay: true, weekdays: true, active: true, lastRunAt: true, lastResult: true, updatedAt: true } }),
      prisma.whatsappSession.findUnique({ where: { tenantId }, select: { status: true, desired: true, phone: true, lastError: true, heartbeatAt: true } }),
    ]);
    const counts = (status: string) => byStatus.find(row => row.status === status)?._count._all ?? 0;
    // The module that owns each message comes from the dedup key prefix (campaign:, birthday:, rsched:, courier:,
    // order notice templates) — the same keys the outbox deduplicates on.
    const moduleLabels: Record<string, string> = {
      campaign: 'RM Marketing Inteligente', birthday: 'RM Aniversariantes', rsched: 'Relatórios programados',
      courier: 'RM Delivery · entregador', promo: 'Promoções', account: 'Conta do estabelecimento',
    };
    const moduleOf = (template: string) => {
      if (template === 'free_text') return 'Relatórios programados';
      if (template.startsWith('order_')) return 'Notificações de pedidos';
      if (template.startsWith('order')) return 'Notificações de pedidos';
      return moduleLabels[Object.keys(moduleLabels).find(prefix => template.startsWith(prefix) || template.includes(prefix)) ?? ''] ?? 'Outros';
    };
    const statusRows = await prisma.whatsappMessage.findMany({ where: scope, select: { template: true, status: true }, take: 20000 });
    const moduleRows = new Map<string, { module: string; total: number; sent: number; failed: number; queued: number }>();
    for (const row of statusRows) {
      const key = moduleOf(row.template);
      const bucket = moduleRows.get(key) ?? { module: key, total: 0, sent: 0, failed: 0, queued: 0 };
      bucket.total += 1;
      if (row.status === 'SENT') bucket.sent += 1; else if (row.status === 'FAILED') bucket.failed += 1; else bucket.queued += 1;
      moduleRows.set(key, bucket);
    }
    let recoverable = 0; let permanent = 0; let expired = 0;
    for (const row of failedByCode) {
      const info = describeDeliveryError(row.errorCode ?? row.error);
      const count = row._count._all;
      if (info.code === 'EXPIRED') expired += count;
      if (info.recoverable) recoverable += count; else permanent += count;
    }
    const campaignIds = new Set<string>();
    for (const row of unsentCampaigns) { const match = row.dedupKey?.match(/^campaign:([^:]+):/); if (match) campaignIds.add(match[1]); }
    const disconnectedWarning = describeDeliveryError('DISCONNECTED').message;
    const sessionInfo = session
      ? { status: session.status, desired: session.desired, phone: session.phone, lastError: session.lastError, heartbeatAt: session.heartbeatAt?.toISOString() ?? null, disconnected: session.status !== 'CONNECTED', warning: session.status !== 'CONNECTED' ? disconnectedWarning : null }
      : { status: 'DISCONNECTED', disconnected: true, warning: disconnectedWarning };
    return res.json({
      generatedAt: now.toISOString(),
      window: { days, from: from.toISOString(), through: now.toISOString() },
      totals: { total: statusRows.length, queued: counts('QUEUED'), sent: counts('SENT'), failed: counts('FAILED'), unsent: recoverable, permanentFailed: permanent, expired, reports: statusRows.filter(row => moduleOf(row.template) === 'Relatórios programados').length, scheduled: automationSchedules.length },
      automations: automationSchedules.map(row => ({ id: row.id, kind: row.kind, frequency: row.frequency, timeOfDay: row.timeOfDay, weekdays: row.weekdays, active: row.active, lastRunAt: row.lastRunAt?.toISOString() ?? null, lastResult: row.lastResult, updatedAt: row.updatedAt.toISOString() })),
      byModule: [...moduleRows.values()].sort((a, b) => b.total - a.total),
      failures: failures.map(row => {
        const info = describeDeliveryError(row.errorCode ?? row.error);
        return { id: row.id, to: row.toPhone, template: row.template, error: row.error, errorCode: info.code, reason: info.message, guidance: info.guidance, recoverable: info.recoverable, attempts: row.attempts, at: (row.lastAttemptAt ?? row.createdAt).toISOString() };
      }),
      campaignsWithUnsent: campaignIds.size,
      session: sessionInfo,
    });
  } catch (error) { return next(error); }
});

commandCenterRoutes.get('/overview', async (req, res, next) => {
  try {
    const ctx = ctxOf(req);
    const days = clampDays(req.query.days);
    const now = new Date();
    const from = new Date(now.getTime() - days * 86_400_000);
    const prevFrom = new Date(from.getTime() - days * 86_400_000);
    const dayStart = new Date(now); dayStart.setUTCHours(0, 0, 0, 0);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const trendStart = new Date(now); trendStart.setUTCDate(trendStart.getUTCDate() - 6);

    const completed = { status: OrderStatus.COMPLETED };
    const notCancelled = { status: { not: OrderStatus.CANCELLED } };
    const open = { status: { in: [OrderStatus.OPEN, OrderStatus.PREPARING, OrderStatus.READY] } };
    const mayFinance = can(req, 'financial:query');
    const mayBanking = can(req, 'banking.connections:query');
    const mayStock = can(req, 'inventory:query');
    const mayFiscal = can(req, 'fiscal.documents:query');
    const degraded: DegradedSection[] = [];

    // Every card source degrades alone (safeSection): a transient failure or a missing structure reports the section
    // as DEGRADED instead of turning the whole overview into a 500. The fallbacks are null on purpose — the response
    // never invents a zero for a failed lookup (the front distinguishes real zero, absence and failure).
    const [todaySales, todayCount, monthSales, periodSales, prevSales, openOrders, channelRows, trendRows, customerTotal, customerNew, customerActiveRows, tablesActive, tablesOccupiedRows] = await Promise.all([
      safeSection('Indicadores · vendas de hoje', () => prisma.order.aggregate({ where: { ...ctx.scope, ...completed, createdAt: { gte: dayStart, lte: now } }, _sum: { total: true }, _count: true }), null, degraded),
      safeSection('Indicadores · pedidos de hoje', () => prisma.order.count({ where: { ...ctx.scope, ...notCancelled, createdAt: { gte: dayStart, lte: now } } }), null, degraded),
      safeSection('Indicadores · vendas do mês', () => prisma.order.aggregate({ where: { ...ctx.scope, ...completed, createdAt: { gte: monthStart, lte: now } }, _sum: { total: true }, _count: true }), null, degraded),
      safeSection('Indicadores · vendas do período', () => prisma.order.aggregate({ where: { ...ctx.scope, ...completed, createdAt: { gte: from, lte: now } }, _sum: { total: true }, _count: true }), null, degraded),
      safeSection('Indicadores · vendas do período anterior', () => prisma.order.aggregate({ where: { ...ctx.scope, ...completed, createdAt: { gte: prevFrom, lt: from } }, _sum: { total: true }, _count: true }), null, degraded),
      safeSection('Indicadores · pedidos em andamento', () => prisma.order.count({ where: { ...ctx.scope, ...open } }), null, degraded),
      safeSection('Indicadores · canais do período', () => prisma.order.groupBy({ by: ['channel'], where: { ...ctx.scope, ...completed, createdAt: { gte: from, lte: now } }, _sum: { total: true }, _count: true }), null, degraded),
      safeSection('Indicadores · tendência de vendas', () => prisma.$queryRaw<Array<{ day: Date; total: Prisma.Decimal }>>(Prisma.sql`
        SELECT date_trunc('day', "createdAt") AS day, COALESCE(SUM(total), 0)::numeric AS total
        FROM "Order"
        WHERE "tenantId" = ${ctx.tenantId}
          AND (${ctx.unitId}::text IS NULL OR "unitId" = ${ctx.unitId}::text)
          AND status = ${OrderStatus.COMPLETED}::"OrderStatus"
          AND "createdAt" >= ${trendStart.toISOString()}::timestamp AND "createdAt" <= ${now.toISOString()}::timestamp
        GROUP BY date_trunc('day', "createdAt")
        ORDER BY day
      `), null, degraded),
      // Customers are tenant-wide (the model has no unitId): spreading ctx.scope here would send unitId to a
      // column that does not exist and every unit-scoped profile would see the section as unavailable forever.
      safeSection('Indicadores · clientes cadastrados', () => prisma.customer.count({ where: { tenantId: ctx.tenantId } }), null, degraded),
      safeSection('Indicadores · clientes novos no período', () => prisma.customer.count({ where: { tenantId: ctx.tenantId, createdAt: { gte: from, lte: now } } }), null, degraded),
      safeSection('Indicadores · clientes ativos no período', () => prisma.order.findMany({ where: { ...ctx.scope, ...notCancelled, createdAt: { gte: from, lte: now }, customerId: { not: null } }, distinct: ['customerId'], select: { customerId: true } }), null, degraded),
      safeSection('Indicadores · mesas ativas', () => prisma.restaurantTable.count({ where: { tenantId: ctx.tenantId, active: true, ...(ctx.unitId ? { unitId: ctx.unitId } : {}) } }), null, degraded),
      safeSection('Indicadores · mesas ocupadas', () => prisma.order.findMany({ where: { ...ctx.scope, ...open, tableId: { not: null } }, distinct: ['tableId'], select: { tableId: true } }), null, degraded),
    ]);

    // Same rule for the optional sections: null fallback means "this source failed" (the section reports DEGRADED);
    // an empty array/zero means real absence. Nothing pretends to be zero when the lookup failed.
    const [incomePaid, expensePaid, openReceivables, openPayables, overdue, dueSoon, accounts, bankMovements, unreconciled, products, fiscalByStatus, fiscalSettings] = await Promise.all([
      mayFinance ? safeSection('Financeiro · recebido no período', () => prisma.financialEntry.aggregate({ where: { ...ctx.scope, type: FinancialEntryType.INCOME, status: FinancialEntryStatus.PAID, settledAt: { gte: from, lte: now } }, _sum: { paidAmount: true } }), null, degraded) : null,
      mayFinance ? safeSection('Financeiro · pago no período', () => prisma.financialEntry.aggregate({ where: { ...ctx.scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.PAID, settledAt: { gte: from, lte: now } }, _sum: { paidAmount: true } }), null, degraded) : null,
      mayFinance ? safeSection('Financeiro · a receber', () => prisma.financialEntry.aggregate({ where: { ...ctx.scope, type: FinancialEntryType.INCOME, status: FinancialEntryStatus.OPEN }, _sum: { amount: true } }), null, degraded) : null,
      mayFinance ? safeSection('Financeiro · a pagar', () => prisma.financialEntry.aggregate({ where: { ...ctx.scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN }, _sum: { amount: true } }), null, degraded) : null,
      mayFinance ? safeSection('Financeiro · vencidas', () => prisma.financialEntry.aggregate({ where: { ...ctx.scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN, dueAt: { lt: now } }, _sum: { amount: true }, _count: { _all: true } }), null, degraded) : null,
      mayFinance ? safeSection('Financeiro · vencem em 7 dias', () => prisma.financialEntry.aggregate({ where: { ...ctx.scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN, dueAt: { gte: now, lte: new Date(now.getTime() + 7 * 86_400_000) } }, _sum: { amount: true }, _count: { _all: true } }), null, degraded) : null,
      mayBanking ? safeSection('RM Conexão Bancária · contas', () => prisma.bankAccount.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { name: 'asc' } }), null, degraded) : null,
      mayBanking ? safeSection('RM Conexão Bancária · movimentos', () => prisma.financialEntry.groupBy({ by: ['bankAccountId', 'type'], where: { tenantId: ctx.tenantId, status: FinancialEntryStatus.PAID, bankAccountId: { not: null } }, _sum: { paidAmount: true }, _count: { _all: true } }), null, degraded) : null,
      mayBanking ? safeSection('RM Conexão Bancária · conciliação', () => prisma.financialEntry.count({ where: { tenantId: ctx.tenantId, status: FinancialEntryStatus.PAID, reconciledAt: null, bankAccountId: { not: null } } }), null, degraded) : null,
      mayStock ? safeSection('Estoque · produtos controlados', () => prisma.product.findMany({ where: { ...ctx.scope, active: true, stockControlled: true }, select: { name: true, stockQuantity: true, stockMin: true }, take: 5000 }), null, degraded) : null,
      mayFiscal ? safeSection('Fiscal · situação', () => prisma.fiscalDocument.groupBy({ by: ['status'], where: { tenantId: ctx.tenantId, createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } }, _count: { _all: true } }), null, degraded) : null,
      mayFiscal ? safeSection('Fiscal · emitente', () => prisma.fiscalSettings.findUnique({ where: { tenantId: ctx.tenantId }, select: { environment: true, provider: true } }), null, degraded) : null,
    ]);

    // Bank balances with the exact same formula as RM Conexão Bancária (opening balance + PAID movements).
    const bankTotals = new Map<string, { income: number; expense: number }>();
    for (const row of bankMovements ?? []) {
      const bucket = bankTotals.get(row.bankAccountId as string) ?? { income: 0, expense: 0 };
      if (row.type === FinancialEntryType.INCOME) bucket.income += Number(row._sum.paidAmount ?? 0); else bucket.expense += Number(row._sum.paidAmount ?? 0);
      bankTotals.set(row.bankAccountId as string, bucket);
    }
    const bankItems = (accounts ?? []).map(account => {
      const totals = bankTotals.get(account.id) ?? { income: 0, expense: 0 };
      return { id: account.id, name: account.name, bank: account.bank, active: account.active, balance: Number(account.initialBalance) + totals.income - totals.expense };
    });
    const bankConsolidated = bankItems.filter(item => item.active).reduce((sum, item) => sum + item.balance, 0);

    const stockLowItems = (products ?? []).filter(product => product.stockMin !== null && Number(product.stockQuantity) <= Number(product.stockMin));
    const stockOutItems = (products ?? []).filter(product => Number(product.stockQuantity) <= 0);
    const fiscalCount = (status: string) => (fiscalByStatus ?? []).find(row => row.status === status)?._count._all ?? 0;

    // Section health, honest per source: OK (real data), PERMISSION (the profile cannot see it), DEGRADED (the
    // lookup failed — the value is never faked, the front shows "indisponível" for that section only).
    const sectionStatus: Record<string, 'OK' | 'PERMISSION' | 'DEGRADED'> = {
      sales: todaySales && todayCount !== null && monthSales && periodSales && prevSales && channelRows !== null && trendRows !== null ? 'OK' : 'DEGRADED',
      orders: periodSales && openOrders !== null ? 'OK' : 'DEGRADED',
      customers: customerTotal !== null && customerNew !== null && customerActiveRows !== null ? 'OK' : 'DEGRADED',
      tables: tablesActive !== null && tablesOccupiedRows !== null ? 'OK' : 'DEGRADED',
      finance: !mayFinance ? 'PERMISSION' : incomePaid && expensePaid && openReceivables && openPayables && overdue && dueSoon ? 'OK' : 'DEGRADED',
      banking: !mayBanking ? 'PERMISSION' : accounts !== null && bankMovements !== null && unreconciled !== null ? 'OK' : 'DEGRADED',
      stock: !mayStock ? 'PERMISSION' : products !== null ? 'OK' : 'DEGRADED',
      fiscal: !mayFiscal ? 'PERMISSION' : fiscalByStatus !== null && fiscalSettings !== null ? 'OK' : 'DEGRADED',
    };

    const periodTotal = Number(periodSales?._sum.total ?? 0);
    const prevTotal = Number(prevSales?._sum.total ?? 0);
    const salesChange = percentChange(periodTotal, prevTotal);
    const periodOrders = periodSales?._count ?? 0;
    const ordersChange = percentChange(periodOrders, prevSales?._count ?? 0);
    const trend = trendRows ? completeTrend(trendRows.map(row => ({ day: row.day.toISOString().slice(0, 10), total: Number(row.total) })), 7, now.toISOString()) : null;

    const channelLabels: Record<string, string> = { POS: 'Balcão/PDV', DELIVERY: 'Entrega', TAKEAWAY: 'Retirada', WHATSAPP: 'WhatsApp', TABLE: 'Mesa' };
    const channels = channelRows ? channelRows.map(row => ({ channel: row.channel, label: channelLabels[row.channel] ?? row.channel, orders: row._count, total: Number(row._sum.total ?? 0) })).sort((a, b) => b.total - a.total) : null;

    return res.json({
      generatedAt: now.toISOString(),
      window: { days, from: from.toISOString(), through: now.toISOString() },
      sectionStatus,
      cards: {
        salesToday: todaySales && todayCount !== null ? { value: Number(todaySales._sum.total ?? 0), orders: todayCount } : null,
        salesMonth: monthSales ? { value: Number(monthSales._sum.total ?? 0) } : null,
        salesPeriod: periodSales ? { value: periodTotal, change: salesChange } : null,
        ordersPeriod: periodSales ? { count: periodOrders, change: ordersChange } : null,
        openOrders,
        customers: customerTotal !== null && customerNew !== null && customerActiveRows !== null ? { total: customerTotal, new: customerNew, active: customerActiveRows.length } : null,
        averageTicket: periodSales ? { value: periodOrders ? periodTotal / periodOrders : 0 } : null,
        estimatedProfit: mayFinance && incomePaid && expensePaid ? { value: Number(incomePaid._sum.paidAmount ?? 0) - Number(expensePaid._sum.paidAmount ?? 0) } : null,
        receivables: mayFinance && openReceivables && overdue && dueSoon ? { open: Number(openReceivables._sum.amount ?? 0), overdue: { count: overdue._count._all ?? 0, value: Number(overdue._sum.amount ?? 0) }, dueSoon: { count: dueSoon._count._all ?? 0, value: Number(dueSoon._sum.amount ?? 0) } } : null,
        payables: mayFinance && openPayables ? { open: Number(openPayables._sum.amount ?? 0) } : null,
        banking: mayBanking && accounts !== null && bankMovements !== null && unreconciled !== null ? { accounts: bankItems, consolidated: bankConsolidated, unreconciled } : null,
        stock: mayStock && products !== null ? { controlled: products.length, low: { count: stockLowItems.length, items: stockLowItems.slice(0, 5).map(item => ({ name: item.name, stock: Number(item.stockQuantity), minimum: Number(item.stockMin ?? 0) })) }, out: { count: stockOutItems.length } } : null,
        tables: tablesActive !== null && tablesOccupiedRows !== null ? { active: tablesActive, occupied: tablesOccupiedRows.length, available: Math.max(0, tablesActive - tablesOccupiedRows.length) } : null,
      },
      salesTrend: trend,
      channels,
      fiscal: mayFiscal && fiscalByStatus !== null ? {
        authorized: fiscalCount('AUTHORIZED'), pending: fiscalCount('PENDING') + fiscalCount('PROCESSING'), rejected: fiscalCount('REJECTED'), contingency: fiscalCount('CONTINGENCY'),
        environment: fiscalSettings?.environment ?? 'HOMOLOGATION', provider: fiscalSettings?.provider ?? null,
      } : null,
      ai: DOMAINS.map(domain => ({ key: domain.key, name: domain.name, icon: domain.icon, description: domain.description, href: `/ai?domain=${domain.key}`, mayOpen: can(req, domainPermission(domain.key)) })),
      degraded,
    });
  } catch (error) { return next(error); }
});

// GET /command-center/alerts — every alert derived from real sources, plus the pending-work groups.
commandCenterRoutes.get('/alerts', async (req, res, next) => {
  try {
    const { alerts, blocked, degraded } = await collectAlerts(req);
    return res.json({ alerts, blocked, pending: pendingGroups(alerts), degraded, generatedAt: new Date().toISOString() });
  } catch (error) { return next(error); }
});

type ServiceStatus = 'ONLINE' | 'DEGRADED' | 'OFFLINE' | 'AWAITING_SETUP';
type Service = { key: string; name: string; status: ServiceStatus; detail: string; href: string };

// GET /command-center/services — monitoring of the infrastructure the Central depends on (database, pending
// migrations, worker, WhatsApp, fiscal provider, marketplaces). Each status is proved, never assumed; every
// lookup is independent, so one broken service degrades itself instead of breaking the panel.
commandCenterRoutes.get('/services', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const degraded: DegradedSection[] = [];
    const services: Service[] = [{ key: 'api', name: 'API RM Restaurant', status: 'ONLINE', detail: 'Esta instância respondeu a esta consulta.', href: '/integrations' }];
    const started = Date.now();
    try { await prisma.$queryRaw`SELECT 1`; services.push({ key: 'database', name: 'Banco de dados', status: 'ONLINE', detail: `Resposta em ${Date.now() - started} ms`, href: '/integrations' }); }
    catch { services.push({ key: 'database', name: 'Banco de dados', status: 'OFFLINE', detail: 'Sem resposta à consulta de verificação.', href: '/integrations' }); }

    // Pending-migration diagnosis: this lookup never throws (to_regclass returns null for a missing table), so the
    // panel can tell the exact action instead of a blind 500. The checklist covers every structure the current
    // features read (recent modules and the columns the Central itself queries) — a deployment whose database fell
    // behind shows the exact pending items here.
    try {
      const structures = await prisma.$queryRaw<Array<Record<string, boolean>>>`
        SELECT
          to_regclass('public."Order"') IS NOT NULL AS "order",
          EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'Order' AND column_name = 'channel') AS "orderChannel",
          to_regclass('public."RestaurantTable"') IS NOT NULL AS "table",
          to_regclass('public."FiscalDocument"') IS NOT NULL AS "fiscal",
          to_regclass('public."PosDevice"') IS NOT NULL AS "pos",
          to_regclass('public."StoreImage"') IS NOT NULL AS "storeImage",
          to_regclass('public."WhatsappSession"') IS NOT NULL AS "whatsapp",
          to_regclass('public."TefTransaction"') IS NOT NULL AS "tef",
          EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'Product' AND column_name = 'stockControlled') AS "stockControlled",
          to_regclass('public."BankAccount"') IS NOT NULL AS "bankAccount",
          EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'FinancialEntry' AND column_name = 'bankAccountId') AS "financialBank",
          to_regclass('public."IfoodSyncRun"') IS NOT NULL AS "ifoodRun",
          to_regclass('public."ModuleHomologation"') IS NOT NULL AS "homologation",
          to_regclass('public."DdaBoleto"') IS NOT NULL AS "dda",
          to_regclass('public."PartnerSetup"') IS NOT NULL AS "partner",
          to_regclass('public."BankConnection"') IS NOT NULL AS "connection",
          EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'MarketplaceProviderConfig' AND column_name = 'lastTestAt') AS "lastTest"`;
      const state = structures[0];
      const labels: Record<string, string> = {
        order: 'Order (pedidos)', orderChannel: 'Order.channel (canais)', table: 'RestaurantTable (mesas)', fiscal: 'FiscalDocument (fiscal)',
        pos: 'PosDevice (maquininhas)', storeImage: 'StoreImage (banners da loja)', whatsapp: 'WhatsappSession (WhatsApp)', tef: 'TefTransaction (TEF)',
        stockControlled: 'Product.stockControlled (estoque)', bankAccount: 'FinancialBankAccount (contas bancárias)', financialBank: 'FinancialEntry.bankAccountId (conciliação)',
        ifoodRun: 'IfoodSyncRun (polling iFood)', homologation: 'ModuleHomologation (homologação de módulos)', dda: 'DdaBoleto (DDA)',
        partner: 'PartnerSetup (homologação de parceiros)', connection: 'BankConnection (Open Finance)', lastTest: 'MarketplaceProviderConfig.lastTestAt (teste de conexão)',
      };
      const missing = Object.entries(state).filter(([, present]) => !present).map(([key]) => labels[key] ?? key);
      services.push(missing.length === 0
        ? { key: 'migrations', name: 'Estrutura do banco (migrations)', status: 'ONLINE', detail: 'Todas as estruturas dos módulos recentes estão aplicadas.', href: '/integrations' }
        : { key: 'migrations', name: 'Estrutura do banco (migrations)', status: 'AWAITING_SETUP', detail: `Estruturas pendentes no banco de produção: ${missing.join(', ')}. Ação: rode \`npm run db:deploy\` no Shell do serviço da API (Render) com a DATABASE_DIRECT_URL, ou aplique pelo pipeline. Os blocos dependentes ficam degradados até lá.`, href: '/integrations' });
    } catch (error) {
      services.push({ key: 'migrations', name: 'Estrutura do banco (migrations)', status: 'DEGRADED', detail: 'Não foi possível verificar as estruturas do banco.', href: '/integrations' });
      console.error('[command-center] migration diagnosis failed:', error instanceof Error ? error.stack : error);
    }

    const worker = await readWorkerHealth(prisma).catch(() => null);
    if (worker) services.push({ key: 'worker', name: worker.mode === 'embedded' ? 'Worker (embutido na API)' : 'Worker dedicado', status: worker.status === 'up' ? 'ONLINE' : worker.status === 'degraded' ? 'DEGRADED' : worker.status === 'absent' ? 'AWAITING_SETUP' : 'OFFLINE', detail: worker.reason ?? `Tarefas ativas, último batimento ${worker.heartbeatAgeSeconds ?? '?'} s atrás`, href: '/settings' });
    else services.push({ key: 'worker', name: 'Worker', status: 'OFFLINE', detail: 'Não foi possível ler o estado do worker.', href: '/settings' });

    const whatsapp = await safeSection('WhatsApp · sessão', () => prisma.whatsappSession.findUnique({ where: { tenantId }, select: { status: true, desired: true, phone: true, lastError: true } }), null, degraded);
    const fiscalSettings = await safeSection('Fiscal · emitente', () => prisma.fiscalSettings.findUnique({ where: { tenantId }, select: { environment: true, provider: true } }), null, degraded);
    const ifoodRun = await safeSection('Integrações · iFood', () => prisma.ifoodSyncRun.findFirst({ where: { tenantId }, orderBy: { updatedAt: 'desc' } }), null, degraded);
    const marketplaces = can(req, 'integrations.api:query') ? await safeSection('Integrações · marketplaces', () => prisma.marketplaceProviderConfig.findMany({ where: { tenantId }, select: { provider: true, active: true } }), null, degraded) : null;
    services.push(whatsapp?.status === 'CONNECTED'
      ? { key: 'whatsapp', name: 'WhatsApp', status: 'ONLINE', detail: `Sessão conectada (${whatsapp.phone ?? 'sem número exibido'}).`, href: '/whatsapp' }
      : whatsapp?.status === 'CONNECTING' ? { key: 'whatsapp', name: 'WhatsApp', status: 'DEGRADED', detail: `Conectando (desejado: ${whatsapp.desired}).`, href: '/whatsapp' }
      : whatsapp ? { key: 'whatsapp', name: 'WhatsApp', status: 'OFFLINE', detail: whatsapp.lastError ?? `Sessão ${whatsapp.status.toLowerCase()}.`, href: '/whatsapp' }
      : { key: 'whatsapp', name: 'WhatsApp', status: 'AWAITING_SETUP', detail: 'Nenhuma sessão criada — conecte um número.', href: '/whatsapp' });

    services.push(fiscalSettings?.provider
      ? { key: 'fiscal', name: 'Provedor fiscal', status: 'ONLINE', detail: `${fiscalSettings.provider} · ambiente ${fiscalSettings.environment.toLowerCase()}.`, href: '/settings?tab=fiscal' }
      : { key: 'fiscal', name: 'Provedor fiscal', status: 'AWAITING_SETUP', detail: 'Nenhum provedor fiscal configurado — a emissão depende do cadastro do emitente.', href: '/settings?tab=fiscal' });

    const marketplaceConfigs = marketplaces ?? [];
    const activeMarkets = marketplaceConfigs.filter(item => item.active);
    const ifoodConfigured = marketplaceConfigs.some(item => item.provider === 'ifood');
    services.push(!ifoodConfigured
      ? { key: 'ifood', name: 'iFood', status: 'AWAITING_SETUP', detail: 'Credenciais do Portal do Parceiro não configuradas.', href: '/integrations' }
      : ifoodRun && ifoodRun.lastStatus === 'SUCCESS' || (ifoodRun && ifoodRun.consecutiveFailures === 0 && ifoodRun.lastStatus)
        ? { key: 'ifood', name: 'iFood', status: 'ONLINE', detail: `Último ciclo ok (${(ifoodRun.lastStatus ?? 'ok').toLowerCase()}).`, href: '/integrations' }
        : { key: 'ifood', name: 'iFood', status: 'DEGRADED', detail: `Último ciclo ${ifoodRun?.lastStatus?.toLowerCase() ?? 'sem execução'}${ifoodRun?.consecutiveFailures ? ` com ${ifoodRun.consecutiveFailures} falha(s) seguida(s)` : ''}.`, href: '/integrations' });
    services.push({ key: 'marketplaces', name: 'Marketplaces e PIX', status: activeMarkets.length > 0 ? 'ONLINE' : 'AWAITING_SETUP', detail: activeMarkets.length > 0 ? `${activeMarkets.length} integração(ões) ativa(s): ${activeMarkets.map(item => item.provider).join(', ')}.` : 'Nenhum marketplace ativo — cadastre as credenciais.', href: '/integrations' });

    return res.json({ services, degraded, generatedAt: new Date().toISOString() });
  } catch (error) { return next(error); }
});
