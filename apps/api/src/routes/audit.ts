import { Router } from 'express';
import { z } from 'zod';
import { MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { detectFraudSignals, type FraudEvent } from '../lib/anti-fraud';

export const auditRoutes = Router();
auditRoutes.use(requireAuth, requireTenant, requireRoles(...MANAGEMENT_ROLES));

auditRoutes.get('/', async (req, res, next) => {
  try {
    if (req.auth!.unitId) return res.status(403).json({ message: 'Tenant-wide administrator access required' });
    const query = z.object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(50),
      action: z.string().trim().min(1).max(100).optional(),
      entityType: z.string().trim().min(1).max(100).optional(),
      actorUserId: z.string().uuid().optional(),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
    }).safeParse(req.query);
    if (!query.success) return res.status(400).json({ message: 'Invalid filters or pagination' });
    const { page, pageSize, action, entityType, actorUserId, from, to } = query.data;
    if (from && to && new Date(from) > new Date(to)) return res.status(400).json({ message: 'Invalid date range' });
    const where = {
      tenantId: req.auth!.tenantId!,
      ...(action ? { action } : {}),
      ...(entityType ? { entityType } : {}),
      ...(actorUserId ? { actorUserId } : {}),
      ...(from || to ? { createdAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        select: {
          id: true, actorUserId: true, action: true, entityType: true, entityId: true, metadata: true, createdAt: true,
          actor: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.auditLog.count({ where }),
    ]);
    return res.json({ items, total, page, pageSize });
  } catch (error) { return next(error); }
});

const numberFromMetadata = (metadata: unknown, key: string) => {
  const value = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>)[key] : undefined;
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
};
const textFromMetadata = (metadata: unknown, key: string) => {
  const value = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>)[key] : undefined;
  return typeof value === 'string' ? value : undefined;
};

// Risk signals computed from real operational records (releases, cash closures, TEF reversals, reprints, stock losses).
auditRoutes.get('/fraud-signals', async (req, res, next) => {
  try {
    if (req.auth!.unitId) return res.status(403).json({ message: 'Tenant-wide administrator access required' });
    const query = z.object({ days: z.coerce.number().int().min(1).max(30).default(7) }).safeParse(req.query);
    if (!query.success) return res.status(400).json({ message: 'Invalid period' });
    const tenantId = req.auth!.tenantId!;
    const since = new Date(Date.now() - query.data.days * 24 * 60 * 60 * 1000);
    const [releases, logs, cashSessions, movements] = await Promise.all([
      prisma.passwordRelease.findMany({ where: { tenantId, createdAt: { gte: since } }, select: { id: true, action: true, requestedByUserId: true, orderId: true, reason: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
      prisma.auditLog.findMany({ where: { tenantId, createdAt: { gte: since }, action: { in: ['TEF_TRANSACTION_UNDONE', 'TEF_PAYMENT_REVERSED', 'RECEIPT_REPRINTED'] } }, select: { id: true, action: true, actorUserId: true, metadata: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
      prisma.cashSession.findMany({ where: { tenantId, status: 'CLOSED', closedAt: { gte: since }, expectedAmount: { not: null }, closingAmount: { not: null } }, select: { id: true, closedByUserId: true, closingAmount: true, expectedAmount: true, closedAt: true } }),
      prisma.stockMovement.findMany({ where: { tenantId, type: { in: ['ADJUSTMENT', 'WASTE'] }, createdAt: { gte: since }, quantity: { lt: 0 } }, select: { id: true, actorUserId: true, quantity: true, unitCost: true, type: true, note: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
    ]);
    const actorIds = [...new Set([
      ...releases.map(item => item.requestedByUserId),
      ...logs.flatMap(item => (item.actorUserId ? [item.actorUserId] : [])),
      ...cashSessions.flatMap(item => (item.closedByUserId ? [item.closedByUserId] : [])),
      ...movements.flatMap(item => (item.actorUserId ? [item.actorUserId] : [])),
    ])];
    const users = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } }) : [];
    const names = new Map(users.map(user => [user.id, user.name]));
    const nameOf = (id: string | null) => (id ? names.get(id) ?? null : null);

    const report = detectFraudSignals({
      releases: releases.map(item => ({ id: item.id, action: item.action, actorUserId: item.requestedByUserId, actorName: nameOf(item.requestedByUserId), at: item.createdAt.toISOString(), detail: [item.orderId ? `pedido ${item.orderId}` : null, item.reason].filter(Boolean).join(' — ') || item.action })),
      cashClosures: cashSessions.map(item => ({
        id: item.id, actorUserId: item.closedByUserId, actorName: nameOf(item.closedByUserId), at: (item.closedAt ?? new Date()).toISOString(),
        amount: Math.round((Number(item.closingAmount) - Number(item.expectedAmount)) * 100) / 100,
        detail: `esperado ${Number(item.expectedAmount).toFixed(2)}, fechado ${Number(item.closingAmount).toFixed(2)}`,
      })),
      refundReversals: logs.filter(item => item.action.startsWith('TEF_')).map(item => ({ id: item.id, actorUserId: item.actorUserId, actorName: nameOf(item.actorUserId), at: item.createdAt.toISOString(), amount: numberFromMetadata(item.metadata, 'amount'), detail: [textFromMetadata(item.metadata, 'reason'), textFromMetadata(item.metadata, 'orderId') ? `pedido ${textFromMetadata(item.metadata, 'orderId')}` : null].filter(Boolean).join(' — ') || item.action })),
      reprints: logs.filter(item => item.action === 'RECEIPT_REPRINTED').map(item => ({ id: item.id, actorUserId: item.actorUserId, actorName: nameOf(item.actorUserId), at: item.createdAt.toISOString(), detail: [textFromMetadata(item.metadata, 'reason'), textFromMetadata(item.metadata, 'label')].filter(Boolean).join(' — ') || 'reimpressão' })),
      stockLosses: movements.map(item => ({ id: item.id, actorUserId: item.actorUserId, actorName: nameOf(item.actorUserId), at: item.createdAt.toISOString(), amount: Math.round(Math.abs(Number(item.quantity)) * Number(item.unitCost ?? 0) * 100) / 100, detail: [item.type === 'WASTE' ? 'perda' : 'ajuste', item.note].filter(Boolean).join(' — ') })),
    });
    return res.json({ days: query.data.days, since: since.toISOString(), ...report });
  } catch (error) { return next(error); }
});
