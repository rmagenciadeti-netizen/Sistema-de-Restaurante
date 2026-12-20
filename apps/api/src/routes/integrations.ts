import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { OrderChannel, Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { serializable } from '../lib/serializable';
import { requireAuth, requireTenant } from '../middleware/auth';
import { MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { createOrder, OrderEngineError } from '../lib/order-engine';
import { applyStatusSideEffects } from '../lib/order-effects';

import { moneySchema, positiveQuantitySchema } from '../lib/money';
import { emailProviders, fiscalProviders, paymentProviders } from '../lib/providers';

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

// ---- Management of integration keys (marketplaces such as iFood, Rappi, own site) ----
export const integrationRoutes = Router();
integrationRoutes.use(requireAuth, requireTenant, requireRoles(...MANAGEMENT_ROLES));
// Which concrete adapters this deployment registered (see providers.config.ts). Credentials never leave the server.
integrationRoutes.get('/providers', (_req, res) => res.json({ payment: paymentProviders.names(), fiscal: fiscalProviders.names(), email: emailProviders.names() }));
// ---- Card terminals (maquininhas): registry per unit. Taking payments through them still requires the provider's adapter. ----
export const POS_PROVIDERS = ['Stone', 'Vero', 'GetNet', 'Cielo', 'PagSeguro', 'Rede', 'Stone App', 'Inter', 'Sicredi', 'Caixa', 'Clover', 'Mercado Pago'] as const;
const posSchema = z.object({ provider: z.enum(POS_PROVIDERS), name: z.string().trim().min(2).max(100), serial: z.string().trim().min(3).max(60), unitId: z.string().uuid().nullish(), active: z.boolean().default(true) });
const posSelect = { id: true, provider: true, name: true, serial: true, unitId: true, active: true, createdAt: true, unit: { select: { name: true } } } satisfies Prisma.PosDeviceSelect;
const unitAllowed = async (req: import('express').Request, unitId: string | null | undefined) => {
  if (!unitId) return !req.auth!.unitId;
  if (req.auth!.unitId && unitId !== req.auth!.unitId) return false;
  return Boolean(await prisma.unit.findFirst({ where: { id: unitId, tenantId: req.auth!.tenantId! }, select: { id: true } }));
};
integrationRoutes.get('/pos/providers', (_req, res) => res.json({ items: POS_PROVIDERS, adapters: paymentProviders.names() }));
integrationRoutes.get('/pos', async (req, res, next) => {
  try { const items = await prisma.posDevice.findMany({ where: { tenantId: req.auth!.tenantId!, ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}) }, select: posSelect, orderBy: [{ provider: 'asc' }, { name: 'asc' }], take: 200 }); return res.json({ items, total: items.length }); }
  catch (error) { return next(error); }
});
integrationRoutes.post('/pos', async (req, res, next) => {
  try {
    const parsed = posSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const unitId = parsed.data.unitId ?? req.auth!.unitId ?? null;
    if (!await unitAllowed(req, unitId)) return res.status(400).json({ message: 'Unit does not belong to this tenant' });
    const tenantId = req.auth!.tenantId!;
    if (await prisma.posDevice.findFirst({ where: { tenantId, provider: parsed.data.provider, serial: { equals: parsed.data.serial, mode: 'insensitive' } }, select: { id: true } })) return res.status(409).json({ message: 'Já existe uma maquininha desse provedor com esse número de série.' });
    const created = await prisma.posDevice.create({ data: { ...parsed.data, unitId, tenantId }, select: posSelect });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'POS_DEVICE_CREATED', entityType: 'PosDevice', entityId: created.id } });
    return res.status(201).json(created);
  } catch (error) { return next(error); }
});
integrationRoutes.patch('/pos/:id', async (req, res, next) => {
  try {
    const parsed = posSchema.partial().safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const current = await prisma.posDevice.findFirst({ where: { id: req.params.id, tenantId, ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}) } }); if (!current) return res.status(404).json({ message: 'Maquininha não encontrada.' });
    if (parsed.data.unitId !== undefined && !await unitAllowed(req, parsed.data.unitId)) return res.status(400).json({ message: 'Unit does not belong to this tenant' });
    const provider = parsed.data.provider ?? current.provider; const serial = parsed.data.serial ?? current.serial;
    if (await prisma.posDevice.findFirst({ where: { tenantId, id: { not: current.id }, provider, serial: { equals: serial, mode: 'insensitive' } }, select: { id: true } })) return res.status(409).json({ message: 'Já existe uma maquininha desse provedor com esse número de série.' });
    const updated = await prisma.posDevice.update({ where: { id: current.id }, data: parsed.data, select: posSelect });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'POS_DEVICE_UPDATED', entityType: 'PosDevice', entityId: current.id } });
    return res.json(updated);
  } catch (error) { return next(error); }
});
integrationRoutes.delete('/pos/:id', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const current = await prisma.posDevice.findFirst({ where: { id: req.params.id, tenantId, ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}) }, select: { id: true } }); if (!current) return res.status(404).json({ message: 'Maquininha não encontrada.' });
    await prisma.posDevice.delete({ where: { id: current.id } });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'POS_DEVICE_DELETED', entityType: 'PosDevice', entityId: current.id } });
    return res.json({ deleted: true });
  } catch (error) { return next(error); }
});
integrationRoutes.get('/', async (req, res, next) => {
  try { const items = await prisma.integration.findMany({ where: { tenantId: req.auth!.tenantId! }, select: { id: true, provider: true, name: true, unitId: true, active: true, lastUsedAt: true, createdAt: true }, orderBy: { createdAt: 'desc' } }); return res.json({ items, total: items.length }); }
  catch (error) { return next(error); }
});
integrationRoutes.post('/', async (req, res, next) => {
  try {
    const parsed = z.object({ provider: z.string().regex(/^[a-z0-9-]{2,30}$/), name: z.string().min(2).max(100), unitId: z.string().uuid() }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    if (req.auth!.unitId && parsed.data.unitId !== req.auth!.unitId) return res.status(403).json({ message: 'Unit access denied' });
    if (!await prisma.unit.findFirst({ where: { id: parsed.data.unitId, tenantId } })) return res.status(400).json({ message: 'Unit does not belong to this tenant' });
    const key = `rmint_${randomBytes(32).toString('base64url')}`;
    const created = await prisma.integration.create({ data: { ...parsed.data, tenantId, keyHash: hashKey(key) }, select: { id: true, provider: true, name: true, unitId: true, active: true } });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'INTEGRATION_CREATED', entityType: 'Integration', entityId: created.id } });
    return res.status(201).json({ ...created, key, note: 'Guarde a chave agora; ela não será exibida novamente.' });
  } catch (error) { return next(error); }
});
integrationRoutes.patch('/:id', async (req, res, next) => {
  try {
    const parsed = z.object({ active: z.boolean() }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed' });
    const updated = await prisma.integration.updateMany({ where: { id: req.params.id, tenantId: req.auth!.tenantId!, ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}) }, data: { active: parsed.data.active } });
    return updated.count === 1 ? res.json({ id: req.params.id, active: parsed.data.active }) : res.status(404).json({ message: 'Integration not found' });
  } catch (error) { return next(error); }
});

// ---- Inbound orders from a marketplace, authenticated by integration key ----
export const inboundRoutes = Router();
const inboundSchema = z.object({
  externalId: z.string().min(1).max(100),
  customer: z.object({ name: z.string().min(1).max(160), phone: z.string().max(30).optional() }),
  address: z.string().max(500).optional(),
  deliveryFee: moneySchema.optional(),
  items: z.array(z.object({ code: z.string().min(1).max(50), quantity: positiveQuantitySchema(999), notes: z.string().max(500).optional() })).min(1).max(100),
});

inboundRoutes.post('/:source/orders', async (req, res, next) => {
  const startTime = Date.now();
  let integrationId: string | undefined;
  let logTenantId: string | undefined;

  try {
    const key = req.headers.authorization?.match(/^Bearer\s+(rmint_[\w-]+)$/)?.[1];
    if (!key) return res.status(401).json({ message: 'Integration key required' });
    const integration = await prisma.integration.findUnique({ where: { keyHash: hashKey(key) }, include: { tenant: { select: { id: true, status: true } } } });
    if (!integration || !integration.active || integration.provider !== req.params.source || !['ACTIVE', 'TRIAL'].includes(integration.tenant.status) || !integration.unitId) return res.status(401).json({ message: 'Invalid integration key' });
    
    integrationId = integration.id;
    const tenantId = integration.tenant.id;
    logTenantId = tenantId;
    const unitId = integration.unitId;

