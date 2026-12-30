import { Router } from 'express';
import { CashSessionStatus, DeliveryStatus, OrderStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { certificateStatus, loadFiscalSettings } from '../lib/fiscal-config';

// RM Mobile Manager: one aggregated payload for the manager's phone — day KPIs, live operations, smart alerts and quick links to the existing screens.
export const mobileRoutes = Router();
mobileRoutes.use(requireAuth, requireTenant, requireRoles(...MANAGEMENT_ROLES));

const n = (value: unknown) => Number(value ?? 0);
const round2 = (value: number) => Math.round(value * 100) / 100;
const ACTIVE_STATUSES = [OrderStatus.OPEN, OrderStatus.PREPARING, OrderStatus.READY];
const IN_PROGRESS_DELIVERIES = [DeliveryStatus.PENDING, DeliveryStatus.ASSIGNED, DeliveryStatus.PICKED_UP];

mobileRoutes.get('/manager', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const unitId = req.auth!.unitId ?? null;
    const now = new Date();
    const today = new Date(now); today.setUTCHours(0, 0, 0, 0);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const lateBefore = new Date(now.getTime() - 30 * 60_000);
    const deliveryLateBefore = new Date(now.getTime() - 45 * 60_000);
    const cashLongBefore = new Date(now.getTime() - 12 * 60 * 60_000);
    const scope = { tenantId, ...(unitId ? { unitId } : {}) };
    const productScope = unitId ? { tenantId, OR: [{ unitId }, { unitId: null }] } : { tenantId };

    const [completedToday, cancelledToday, byStatus, lateOrders, monthRevenue, monthExpenses, itemsToday, topItems, openCash, deliveries, delayedDeliveries, notifications, lowStockProducts, lowStockIngredients, webhookFailures, teamRows, fiscal] = await Promise.all([
      prisma.order.aggregate({ where: { ...scope, status: OrderStatus.COMPLETED, createdAt: { gte: today, lte: now } }, _sum: { total: true }, _count: { _all: true } }),
      prisma.order.count({ where: { ...scope, status: OrderStatus.CANCELLED, createdAt: { gte: today, lte: now } } }),
      prisma.order.groupBy({ by: ['status'], where: { ...scope, status: { in: ACTIVE_STATUSES } }, _count: { _all: true } }),
      prisma.order.count({ where: { ...scope, status: { in: ACTIVE_STATUSES }, createdAt: { lt: lateBefore } } }),
      prisma.order.aggregate({ where: { ...scope, status: OrderStatus.COMPLETED, createdAt: { gte: monthStart, lte: now } }, _sum: { total: true } }),
      prisma.financialEntry.aggregate({ where: { tenantId, type: 'EXPENSE', status: 'PAID', settledAt: { gte: monthStart, lte: now } }, _sum: { amount: true } }),
      prisma.orderItem.findMany({ where: { order: { ...scope, status: OrderStatus.COMPLETED, createdAt: { gte: today, lte: now } } }, select: { total: true, unitCost: true, quantity: true } }),
      prisma.orderItem.groupBy({ by: ['productId'], where: { order: { ...scope, status: OrderStatus.COMPLETED, createdAt: { gte: today, lte: now } } }, _sum: { quantity: true, total: true }, orderBy: { _sum: { total: 'desc' } }, take: 5 }),
      prisma.cashSession.findMany({ where: { tenantId, status: CashSessionStatus.OPEN, ...(unitId ? { unitId } : {}) }, select: { id: true, unitId: true, openedAt: true, openingAmount: true, unit: { select: { name: true } } }, orderBy: { openedAt: 'asc' } }),
      prisma.deliveryJob.count({ where: { ...scope, status: { in: IN_PROGRESS_DELIVERIES } } }),
      prisma.deliveryJob.count({ where: { ...scope, status: { in: IN_PROGRESS_DELIVERIES }, createdAt: { lt: deliveryLateBefore } } }),
      prisma.notification.count({ where: { tenantId, readAt: null } }),
      prisma.product.findMany({ where: { ...productScope, stockMin: { not: null } }, select: { id: true, name: true, stockQuantity: true, stockMin: true } }),
      prisma.ingredient.findMany({ where: { tenantId, active: true, minimumStock: { not: null }, ...(unitId ? { unitId } : {}) }, select: { id: true, name: true, currentStock: true, minimumStock: true } }),
      prisma.webhookEndpoint.findMany({ where: { tenantId, active: true, failureCount: { gt: 0 } }, select: { id: true, url: true, failureCount: true } }),
      prisma.order.groupBy({ by: ['createdByUserId'], where: { ...scope, status: OrderStatus.COMPLETED, createdAt: { gte: today, lte: now }, createdByUserId: { not: null } }, _sum: { total: true }, _count: { _all: true }, orderBy: { _sum: { total: 'desc' } }, take: 5 }),
      loadFiscalSettings(prisma, tenantId),
    ]);

    const productIds = topItems.map(item => item.productId);
    const products = productIds.length > 0 ? await prisma.product.findMany({ where: { tenantId, id: { in: productIds } }, select: { id: true, name: true } }) : [];
    const userIds = teamRows.map(row => row.createdByUserId).filter((value): value is string => Boolean(value));
    const users = userIds.length > 0 ? await prisma.user.findMany({ where: { tenantId, id: { in: userIds } }, select: { id: true, name: true } }) : [];

    const revenueToday = round2(n(completedToday._sum.total));
    const ordersToday = completedToday._count._all;
    const estimatedProfit = round2(itemsToday.reduce((sum, item) => sum + n(item.total) - n(item.unitCost) * n(item.quantity), 0));
    const revenueMonth = round2(n(monthRevenue._sum.total));
    const expensesMonth = round2(n(monthExpenses._sum.amount));
    const statusCount = (status: OrderStatus) => byStatus.find(row => row.status === status)?._count._all ?? 0;
    const stockBelow = [
      ...lowStockProducts.filter(product => product.stockMin !== null && n(product.stockQuantity) <= n(product.stockMin)),
      ...lowStockIngredients.filter(ingredient => ingredient.minimumStock !== null && n(ingredient.currentStock) <= n(ingredient.minimumStock)),
    ];
    const cert = certificateStatus(fiscal, now);

    const alerts: { code: string; severity: 'danger' | 'warning' | 'info'; title: string; detail: string; href: string }[] = [];
    if (lateOrders > 0) alerts.push({ code: 'LATE_ORDERS', severity: 'danger', title: `${lateOrders} pedido(s) em atraso`, detail: 'Pedidos abertos há mais de 30 minutos.', href: '/monitor' });
    if (delayedDeliveries > 0) alerts.push({ code: 'DELIVERED_LATE', severity: 'warning', title: `${delayedDeliveries} entrega(s) atrasada(s)`, detail: 'Entregas em andamento há mais de 45 minutos.', href: '/delivery' });
    if (stockBelow.length > 0) alerts.push({ code: 'LOW_STOCK', severity: 'warning', title: `${stockBelow.length} item(ns) com estoque baixo`, detail: stockBelow.slice(0, 3).map(item => item.name).join(', '), href: '/inventory' });
    if (cert.state === 'EXPIRED' || cert.state === 'EXPIRING') alerts.push({ code: 'FISCAL_CERTIFICATE', severity: cert.state === 'EXPIRED' ? 'danger' : 'warning', title: cert.state === 'EXPIRED' ? 'Certificado digital fiscal vencido' : `Certificado digital fiscal vence em ${cert.daysLeft} dia(s)`, detail: 'Renove o certificado A1 em Fiscal.', href: '/fiscal' });
    if (webhookFailures.length > 0) alerts.push({ code: 'WEBHOOK_FAILURES', severity: 'warning', title: `${webhookFailures.length} webhook(s) com falhas`, detail: 'Endpoints de integração recusando entregas.', href: '/integrations' });
    const longCash = openCash.filter(session => session.openedAt < cashLongBefore);
    if (longCash.length > 0) alerts.push({ code: 'CASH_OPEN_LONG', severity: 'warning', title: `${longCash.length} caixa(s) aberto(s) há mais de 12h`, detail: longCash.map(session => session.unit?.name ?? 'Caixa').join(', '), href: '/cash' });

    return res.json({
      data: {
        generatedAt: now.toISOString(),
        unitId,
        kpis: {
          revenueToday, ordersToday, averageTicket: ordersToday > 0 ? round2(revenueToday / ordersToday) : null, estimatedProfit, cancelledToday,
          activeOrders: statusCount(OrderStatus.OPEN) + statusCount(OrderStatus.PREPARING) + statusCount(OrderStatus.READY), lateOrders,
          deliveriesInProgress: deliveries, delayedDeliveries, lowStockCount: stockBelow.length, unreadNotifications: notifications,
        },
        month: { revenue: revenueMonth, expenses: expensesMonth, result: round2(revenueMonth - expensesMonth) },
        operations: {
          byStatus: { OPEN: statusCount(OrderStatus.OPEN), PREPARING: statusCount(OrderStatus.PREPARING), READY: statusCount(OrderStatus.READY) },
          cashOpen: openCash.map(session => ({ id: session.id, unitName: session.unit?.name ?? null, openedAt: session.openedAt, openingAmount: round2(n(session.openingAmount)) })),
        },
        topProducts: topItems.map(item => ({ productId: item.productId, name: products.find(product => product.id === item.productId)?.name ?? 'Produto', quantity: n(item._sum.quantity), revenue: round2(n(item._sum.total)) })),
        team: teamRows.map(row => ({ userId: row.createdByUserId, name: users.find(user => user.id === row.createdByUserId)?.name ?? 'Equipe', orders: row._count._all, revenue: round2(n(row._sum.total)) })),
        alerts,
      },
    });
  } catch (error) { return next(error); }
});
