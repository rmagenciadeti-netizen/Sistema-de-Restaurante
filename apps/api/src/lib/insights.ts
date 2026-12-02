import { FinancialEntryStatus, FinancialEntryType, OrderStatus, type Prisma } from '@prisma/client';
import { prisma } from './prisma';
import type { TenantSettingsData } from './settings';
import type { tenantScope } from './report-helpers';
import { localParts } from './scheduling';
import { addDays, analyzeSales, brl, forecastRevenue, weeklyTrend, type Sale } from './intelligence';

// Real indicators of one restaurant, read once per request: RM Inteligência, the automations and the RM Assistente all build on this single loader,
// so every surface shows the same numbers. Nothing here is invented: empty history simply produces empty results.
export type InsightAlert = { key: string; severity: 'critical' | 'warning' | 'info'; title: string; detail: string; href: string };
export const n = (value: Prisma.Decimal.Value | null | undefined) => Number(value ?? 0);
export const round2 = (value: number) => Math.round(value * 100) / 100;

// UTC instant of local midnight of a calendar day in the tenant time zone.
export function localMidnight(day: string, timeZone: string): Date {
  const noon = new Date(`${day}T12:00:00Z`);
  const offsetMinutes = localParts(noon, timeZone).minutes - 720;
  return new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) - offsetMinutes * 60_000);
}

export async function loadInsights(scope: ReturnType<typeof tenantScope>, settings: TenantSettingsData, now = new Date()) {
  const tz = settings.hours.timezone;
  const config = settings.intelligence;
  const today = localParts(now, tz).day;
  const monthStart = localMidnight(`${today.slice(0, 7)}-01`, tz);
  const previousMonthStart = localMidnight(`${addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7)}-01`, tz);
  const since90 = localMidnight(addDays(today, -90), tz);
  const since30 = localMidnight(addDays(today, -30), tz);
  const completed = { ...scope, status: OrderStatus.COMPLETED };
  const delayedBefore = new Date(now.getTime() - config.delayedMinutes * 60_000);
  const payableLimit = new Date(now.getTime() + config.payableDays * 86_400_000);

  const [orders, soldMonth, sold30, products, expenseEntries, wasteMoves, ingredients, payables, receivables, delayed, cashSessions] = await Promise.all([
    prisma.order.findMany({ where: { ...completed, createdAt: { gte: since90 } }, select: { createdAt: true, total: true, channel: true, createdByUserId: true }, orderBy: { createdAt: 'desc' }, take: 50_000 }),
    prisma.orderItem.groupBy({ by: ['productId'], where: { order: { ...completed, createdAt: { gte: monthStart } } }, _sum: { quantity: true, total: true } }),
    prisma.orderItem.groupBy({ by: ['productId'], where: { order: { ...completed, createdAt: { gte: since30 } } }, _sum: { quantity: true, total: true } }),
    prisma.product.findMany({ where: { ...scope }, select: { id: true, name: true, price: true, cost: true, active: true, isCombo: true } }),
    prisma.financialEntry.findMany({ where: { ...scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.PAID, settledAt: { gte: previousMonthStart } }, select: { category: true, paidAmount: true, amount: true, settledAt: true } }),
    prisma.stockMovement.findMany({ where: { ...scope, type: 'WASTE', createdAt: { gte: since30 } }, select: { quantity: true, unitCost: true, ingredient: { select: { name: true, averageCost: true } } } }),
    prisma.ingredient.findMany({ where: { ...scope, active: true, minimumStock: { not: null } }, select: { id: true, name: true, unitOfMeasure: true, currentStock: true, minimumStock: true } }),
    prisma.financialEntry.findMany({ where: { ...scope, type: FinancialEntryType.EXPENSE, status: FinancialEntryStatus.OPEN, dueAt: { lte: payableLimit } }, select: { amount: true, paidAmount: true, dueAt: true } }),
    prisma.financialEntry.findMany({ where: { ...scope, type: FinancialEntryType.INCOME, status: FinancialEntryStatus.OPEN, dueAt: { lt: now } }, select: { amount: true, paidAmount: true } }),
    prisma.order.count({ where: { ...scope, status: { in: [OrderStatus.OPEN, OrderStatus.PREPARING] }, createdAt: { lt: delayedBefore, gte: since30 } } }),
    prisma.cashSession.findMany({ where: { ...scope, status: 'CLOSED', closedAt: { gte: since30 } }, select: { expectedAmount: true, closingAmount: true } }),
  ]);

  const sales: Sale[] = orders.map(order => ({ at: order.createdAt, total: n(order.total), channel: order.channel, userId: order.createdByUserId }));
  const analysis = analyzeSales(sales, now, tz);
  const productById = new Map(products.map(product => [product.id, product]));

  // Cost of goods only covers products with a registered cost; coverage tells how much of the revenue that represents.
  let revenueWithCost = 0; let cogs = 0; let itemRevenue = 0;
  for (const row of soldMonth) {
    const product = productById.get(row.productId);
    const revenue = n(row._sum.total);
    itemRevenue += revenue;
    if (product?.cost && !product.isCombo) { revenueWithCost += revenue; cogs += n(product.cost) * n(row._sum.quantity); }
  }
  const ranked = sold30.map(row => ({ productId: row.productId, name: productById.get(row.productId)?.name ?? 'Produto removido', quantity: n(row._sum.quantity), revenue: round2(n(row._sum.total)) })).sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue);
  const soldIds = new Set(sold30.map(row => row.productId));
  const lessSold = products.filter(product => product.active && !product.isCombo).map(product => ({ name: product.name, quantity: n(sold30.find(row => row.productId === product.id)?._sum.quantity) })).sort((a, b) => a.quantity - b.quantity).slice(0, 5);
  const margins = products.filter(product => product.active && !product.isCombo && product.cost && n(product.price) > 0).map(product => ({ name: product.name, price: n(product.price), cost: n(product.cost), marginPercent: round2(((n(product.price) - n(product.cost)) / n(product.price)) * 100), marginValue: round2(n(product.price) - n(product.cost)), sold: soldIds.has(product.id) }));

  const monthKey = today.slice(0, 7); const previousKey = addDays(`${monthKey}-01`, -1).slice(0, 7);
  const expenseByCategory = new Map<string, { current: number; previous: number }>();
  let expensesCurrent = 0; let expensesPrevious = 0;
  for (const entry of expenseEntries) {
    const value = n(entry.paidAmount) || n(entry.amount);
    const day = entry.settledAt ? localParts(entry.settledAt, tz).day : '';
    const bucket = day.startsWith(monthKey) ? 'current' : day.startsWith(previousKey) ? 'previous' : null;
    if (!bucket) continue;
    const category = entry.category ?? 'Sem categoria';
    const row = expenseByCategory.get(category) ?? { current: 0, previous: 0 };
    row[bucket] += value; expenseByCategory.set(category, row);
    if (bucket === 'current') expensesCurrent += value; else expensesPrevious += value;
  }
  const wasteCost = round2(wasteMoves.reduce((sum, move) => sum + Math.abs(n(move.quantity)) * (n(move.unitCost) || n(move.ingredient.averageCost)), 0));
  const lowStock = ingredients.filter(item => n(item.currentStock) <= n(item.minimumStock)).map(item => ({ name: item.name, unit: item.unitOfMeasure, current: n(item.currentStock), minimum: n(item.minimumStock) }));
  const openPayables = payables.map(entry => ({ value: n(entry.amount) - n(entry.paidAmount), overdue: Boolean(entry.dueAt && entry.dueAt < now) }));
  const divergences = cashSessions.filter(session => session.expectedAmount !== null && session.closingAmount !== null && Math.abs(n(session.expectedAmount) - n(session.closingAmount)) >= 0.01);
  const forecast = forecastRevenue(analysis, now, tz);
  const trend = weeklyTrend(analysis, now, tz);
  const bestUsers = analysis.byUser.slice(0, 3);
  const users = bestUsers.length ? await prisma.user.findMany({ where: { id: { in: bestUsers.map(user => user.userId) }, tenantId: scope.tenantId }, select: { id: true, name: true } }) : [];

  const monthReceipts = { revenue: analysis.monthToDate, revenueWithCost: round2(revenueWithCost), cogs: round2(cogs), grossProfit: round2(revenueWithCost - cogs), coverage: itemRevenue > 0 ? round2((revenueWithCost / itemRevenue) * 100) : 0, expensesPaid: round2(expensesCurrent), operatingResult: round2(analysis.monthToDate - expensesCurrent) };

  const alerts: InsightAlert[] = [];
  const on = config.alerts;
  if (on.salesDrop && trend && trend.changePercent <= -config.salesDropPercent) alerts.push({ key: 'sales-drop', severity: 'critical', title: 'Queda nas vendas', detail: `Os últimos 7 dias faturaram ${brl(trend.last7)}, ${Math.abs(trend.changePercent)}% a menos que os 7 dias anteriores (${brl(trend.previous7)}).`, href: '/reports?r=sales' });
  if (on.lowStock && lowStock.length > 0) alerts.push({ key: 'low-stock', severity: 'warning', title: `${lowStock.length} item(ns) com estoque crítico`, detail: lowStock.slice(0, 5).map(item => `${item.name} (${item.current} ${item.unit}, mínimo ${item.minimum})`).join('; '), href: '/inventory' });
  const overduePayables = openPayables.filter(item => item.overdue);
  if (on.payables && openPayables.length > 0) alerts.push({ key: 'payables', severity: overduePayables.length > 0 ? 'critical' : 'warning', title: overduePayables.length > 0 ? `${overduePayables.length} conta(s) a pagar vencida(s)` : `${openPayables.length} conta(s) a pagar vencem em até ${config.payableDays} dia(s)`, detail: `Total em aberto: ${brl(openPayables.reduce((sum, item) => sum + item.value, 0))}.`, href: '/financial?type=EXPENSE' });
  if (on.receivables && receivables.length > 0) alerts.push({ key: 'receivables', severity: 'warning', title: `${receivables.length} conta(s) a receber vencida(s)`, detail: `Total em atraso: ${brl(receivables.reduce((sum, item) => sum + n(item.amount) - n(item.paidAmount), 0))}.`, href: '/financial?type=INCOME' });
  const lowMargins = margins.filter(item => item.marginPercent < config.marginFloorPercent);
  if (on.lowMargin && config.marginFloorPercent > 0 && lowMargins.length > 0) alerts.push({ key: 'low-margin', severity: 'warning', title: `${lowMargins.length} produto(s) com margem abaixo de ${config.marginFloorPercent}%`, detail: lowMargins.slice(0, 5).map(item => `${item.name} (${item.marginPercent}%)`).join('; '), href: '/reports?r=profit-margin' });
  if (on.delayedOrders && delayed > 0) alerts.push({ key: 'delayed-orders', severity: 'critical', title: `${delayed} pedido(s) atrasado(s)`, detail: `Pedidos abertos há mais de ${config.delayedMinutes} minutos.`, href: '/monitor' });
  if (on.cashDivergence && divergences.length > 0) alerts.push({ key: 'cash-divergence', severity: 'warning', title: `${divergences.length} fechamento(s) de caixa com divergência`, detail: 'Nos últimos 30 dias o valor contado difere do esperado.', href: '/reports?r=cash-closings' });
  if (on.waste && wasteCost > 0) alerts.push({ key: 'waste', severity: 'info', title: 'Desperdício registrado', detail: `Perdas de ${brl(wasteCost)} em 30 dias, valorizadas pelo custo registrado.`, href: '/inventory' });

  const expiringLimit = new Date(now.getTime() + config.expiringDays * 86_400_000);
  const expiring = on.expiring ? await prisma.ingredient.findMany({ where: { ...scope, active: true, expiresAt: { lte: expiringLimit }, currentStock: { gt: 0 } }, select: { name: true, expiresAt: true }, orderBy: { expiresAt: 'asc' }, take: 50 }) : [];
  if (on.expiring && expiring.length > 0) {
    const expired = expiring.filter(item => item.expiresAt && item.expiresAt < now).length;
    alerts.push({ key: 'expiring', severity: expired > 0 ? 'critical' : 'warning', title: expired > 0 ? `${expired} insumo(s) vencido(s) em estoque` : `${expiring.length} insumo(s) vencem em até ${config.expiringDays} dia(s)`, detail: expiring.slice(0, 5).map(item => `${item.name} (${item.expiresAt ? localParts(item.expiresAt, tz).day : ''})`).join('; '), href: '/inventory' });
  }

  // Operational snapshots that do not depend on the alert switches: a direct question gets an answer even when the owner turned that alert off.
  const payablesSnapshot = { windowDays: config.payableDays, count: openPayables.length, total: round2(openPayables.reduce((sum, item) => sum + item.value, 0)), overdueCount: overduePayables.length, overdueTotal: round2(overduePayables.reduce((sum, item) => sum + item.value, 0)) };
  const receivablesSnapshot = { overdueCount: receivables.length, overdueTotal: round2(receivables.reduce((sum, item) => sum + n(item.amount) - n(item.paidAmount), 0)) };

  return {
    now, tz, config, analysis, forecast, trend, ranked, lessSold, margins, month: monthReceipts,
    expenses: { current: round2(expensesCurrent), previous: round2(expensesPrevious), byCategory: [...expenseByCategory.entries()].map(([category, value]) => ({ category, current: round2(value.current), previous: round2(value.previous) })) },
    wasteCost, lowStock, alerts, topEmployees: bestUsers.map(user => ({ ...user, name: users.find(item => item.id === user.userId)?.name ?? 'Usuário removido' })), truncated: orders.length >= 50_000,
    delayedOrders: delayed, payables: payablesSnapshot, receivables: receivablesSnapshot, monitoredIngredients: ingredients.length, cashDivergences: divergences.length, productsTotal: products.length, activeProducts: products.filter(product => product.active).length,
  };
}
export type Insights = Awaited<ReturnType<typeof loadInsights>>;

export type DiagnosisItem = { tone: 'good' | 'warning' | 'critical' | 'info'; title: string; detail: string; href?: string };
// Rule-based executive diagnosis of the month, from the same real indicators; shared by RM Inteligência (business tab) and the RM Assistente.
export function buildDiagnosis(insights: Insights): DiagnosisItem[] {
  const { analysis, month, trend, expenses, wasteCost, lowStock, margins } = insights;
  const diagnosis: DiagnosisItem[] = [];
  if (analysis.monthChangePercent !== null) diagnosis.push({ tone: analysis.monthChangePercent >= 0 ? 'good' : 'warning', title: `Faturamento ${analysis.monthChangePercent >= 0 ? 'acima' : 'abaixo'} do mês anterior`, detail: `${brl(analysis.monthToDate)} no mês até hoje contra ${brl(analysis.previousMonthSamePeriod)} no mesmo período do mês passado (${analysis.monthChangePercent}%).`, href: '/reports?r=sales' });
  if (trend) diagnosis.push({ tone: trend.changePercent <= -insights.config.salesDropPercent ? 'critical' : trend.changePercent < 0 ? 'warning' : 'good', title: 'Tendência dos últimos 7 dias', detail: `${brl(trend.last7)} contra ${brl(trend.previous7)} nos 7 dias anteriores (${trend.changePercent}%).` });
  if (month.revenue > 0 && month.coverage > 0) diagnosis.push({ tone: month.grossProfit / Math.max(1, month.revenueWithCost) < 0.3 ? 'warning' : 'good', title: 'Margem bruta do mês', detail: `Lucro bruto estimado de ${brl(month.grossProfit)} sobre ${month.coverage}% do faturamento com custo cadastrado.`, href: '/profit' });
  if (month.operatingResult < 0) diagnosis.push({ tone: 'critical', title: 'Resultado operacional negativo no mês', detail: `Despesas pagas (${brl(month.expensesPaid)}) superam o faturamento (${brl(month.revenue)}).`, href: '/financial?type=EXPENSE' });
  if (expenses.previous > 0 && expenses.current > expenses.previous * 1.1) diagnosis.push({ tone: 'warning', title: 'Despesas em alta', detail: `${brl(expenses.current)} neste mês contra ${brl(expenses.previous)} no anterior.`, href: '/financial?type=EXPENSE' });
  if (lowStock.length > 0) diagnosis.push({ tone: 'warning', title: `${lowStock.length} insumo(s) com estoque crítico`, detail: lowStock.slice(0, 5).map(item => item.name).join(', '), href: '/inventory' });
  if (wasteCost > 0) diagnosis.push({ tone: 'info', title: 'Desperdício registrado em 30 dias', detail: brl(wasteCost), href: '/inventory' });
  const lowMargin = margins.filter(item => item.marginPercent < insights.config.marginFloorPercent);
  if (insights.config.marginFloorPercent > 0 && lowMargin.length > 0) diagnosis.push({ tone: 'warning', title: `${lowMargin.length} produto(s) abaixo da margem mínima`, detail: lowMargin.slice(0, 5).map(item => `${item.name} (${item.marginPercent}%)`).join('; '), href: '/reports?r=profit-margin' });
  if (insights.alerts.some(alert => alert.key === 'delayed-orders')) diagnosis.push({ tone: 'critical', title: 'Pedidos atrasados na operação', detail: insights.alerts.find(alert => alert.key === 'delayed-orders')!.detail, href: '/kds' });
  if (diagnosis.length === 0) diagnosis.push({ tone: 'info', title: 'Dados insuficientes', detail: 'Ainda não há vendas, custos ou despesas suficientes para um diagnóstico. Continue operando e registrando.' });
  return diagnosis;
}
