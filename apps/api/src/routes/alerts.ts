import { Router } from 'express';
import { OrderStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { can } from '../lib/access/can';
import { CONFIRMATION_HOLDS } from '../lib/order-engine';

// Central Global de Atendimento e Alertas — one optimized polling feed consumed by the global alert layer that is mounted on the main layout
// (components/alert-center.tsx), so the staff receives waiter calls, human-handoff requests, orders waiting for acceptance and printing events on ANY screen.
// Every section respects the permission of its own module: without it, the section simply comes back empty (the same rule as the RM Central de Comando).
export const alertRoutes = Router();
alertRoutes.use(requireAuth, requireTenant);

alertRoutes.get('/feed', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const unitScope = req.auth!.unitId ? { unitId: req.auth!.unitId } : {};
    const now = new Date();
    // `since` only narrows the "printed" stream (sound of a confirmed print) so a reconnect never replays the whole history; pending items are always returned in full.
    const since = req.query.since ? new Date(String(req.query.since)) : null;
    const validSince = since && !Number.isNaN(since.getTime()) && now.getTime() - since.getTime() < 86_400_000 ? since : null;
    // Alerts are never delayed by a slow section: each one is a cheap, indexed query and all run together.
    const [waiterCalls, pendingOrders, humanHandoffs, printFailures, printedSince, stockAlerts] = await Promise.all([
      can(req, 'tables:query')
        ? prisma.tableRequest.findMany({
            where: { tenantId, status: 'OPEN', ...unitScope },
            orderBy: { createdAt: 'asc' }, take: 50,
            include: { table: { select: { label: true } } },
          })
        : Promise.resolve([]),
      can(req, 'orders:query')
        ? prisma.order.findMany({
            where: { tenantId, ...unitScope, holdReason: { in: CONFIRMATION_HOLDS }, releasedAt: null, status: OrderStatus.OPEN },
            orderBy: { createdAt: 'asc' }, take: 50,
            select: { id: true, code: true, number: true, channel: true, holdReason: true, tableLabel: true, customerName: true, total: true, createdAt: true, deliveryJob: { select: { address: true } }, items: { where: { parentItemId: null }, select: { quantity: true, notes: true, product: { select: { name: true } } } } },
          })
        : Promise.resolve([]),
      can(req, 'whatsapp.conversations:query')
        ? prisma.whatsappConversation.findMany({
            where: { tenantId, handoff: true, OR: [{ handoffUntil: null }, { handoffUntil: { gt: now } }] },
            orderBy: { lastMessageAt: 'asc' }, take: 50,
            select: { id: true, name: true, phone: true, unread: true, handoffUntil: true, lastMessageAt: true, messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { body: true } } },
          })
        : Promise.resolve([]),
      can(req, 'printing.jobs:query')
        ? prisma.printJob.findMany({
            where: { tenantId, status: 'FAILED', ...(validSince ? { createdAt: { gt: validSince } } : {}), ...unitScope },
            orderBy: { createdAt: 'desc' }, take: 20,
            select: { id: true, orderId: true, error: true, attempts: true, createdAt: true, printer: { select: { name: true } }, sector: { select: { name: true } }, order: { select: { code: true, number: true } } },
          })
        : Promise.resolve([]),
      validSince && can(req, 'printing.jobs:query')
        ? prisma.printJob.findMany({
            where: { tenantId, status: 'PRINTED', printedAt: { gt: validSince }, ...unitScope },
            orderBy: { printedAt: 'asc' }, take: 20,
            select: { id: true, orderId: true, printedAt: true, printer: { select: { name: true } }, sector: { select: { name: true } }, order: { select: { code: true, number: true } } },
          })
        : Promise.resolve([]),
      can(req, 'products:query')
        ? prisma.product.findMany({
            where: { tenantId, active: true, stockControlled: true, ...(req.auth!.unitId ? { OR: [{ unitId: req.auth!.unitId }, { unitId: null }] } : {}) },
            select: { id: true, name: true, measureUnit: true, stockQuantity: true, stockMin: true },
            orderBy: { stockQuantity: 'asc' }, take: 200,
          })
        : Promise.resolve([]),
    ]);
    const minutes = (from: Date) => Math.max(0, Math.floor((now.getTime() - from.getTime()) / 60_000));
    const stockIssues = stockAlerts
      .filter(item => Number(item.stockQuantity) <= 0 || (item.stockMin !== null && Number(item.stockQuantity) <= Number(item.stockMin)))
      .slice(0, 30)
      .map(item => ({
        id: item.id, name: item.name, measureUnit: item.measureUnit,
        stockQuantity: Number(item.stockQuantity), stockMin: item.stockMin !== null ? Number(item.stockMin) : null,
        kind: Number(item.stockQuantity) <= 0 ? 'OUT_OF_STOCK' as const : 'LOW_STOCK' as const,
      }));
    return res.json({
      serverTime: now.toISOString(),
      waiterCalls: waiterCalls.map(row => ({ id: row.id, type: row.type, table: row.table.label, tableId: row.tableId, note: row.note, createdAt: row.createdAt.toISOString(), waitingMinutes: minutes(row.createdAt) })),
      pendingOrders: pendingOrders.map(({ deliveryJob, ...order }) => ({ ...order, total: Number(order.total), createdAt: order.createdAt.toISOString(), address: deliveryJob?.address ?? null, items: order.items.map(item => ({ name: item.product.name, quantity: Number(item.quantity), notes: item.notes })) })),
      humanHandoffs: humanHandoffs.map(row => ({ id: row.id, name: row.name, phone: row.phone, unread: row.unread, waitingMinutes: minutes(row.lastMessageAt), handoffUntil: row.handoffUntil?.toISOString() ?? null, lastMessageAt: row.lastMessageAt.toISOString(), lastMessage: row.messages[0]?.body?.slice(0, 160) ?? null })),
      printFailures: printFailures.map(row => ({ id: row.id, orderId: row.orderId, orderRef: row.order?.number ? `#${row.order.number}` : row.order?.code ?? null, error: row.error, attempts: row.attempts, printer: row.printer?.name ?? null, sector: row.sector?.name ?? null, createdAt: row.createdAt.toISOString() })),
      printedSince: (printedSince ?? []).map(row => ({ id: row.id, orderId: row.orderId, orderRef: row.order?.number ? `#${row.order.number}` : row.order?.code ?? null, printer: row.printer?.name ?? null, sector: row.sector?.name ?? null, printedAt: row.printedAt?.toISOString() ?? null })),
      stockAlerts: stockIssues,
    });
  } catch (error) { return next(error); }
});