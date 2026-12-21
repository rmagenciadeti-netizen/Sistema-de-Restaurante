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
import { MARKETPLACE_PROVIDER_FIELDS, SUPPORTED_MARKETPLACE_PROVIDERS, listMarketplaceProviderConfigs, loadMarketplaceProviderCredentials, marketplaceFieldKeys, upsertMarketplaceProviderCredentials, type SupportedMarketplaceProvider } from '../lib/marketplace-provider-config';

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

export const integrationRoutes = Router();
integrationRoutes.use(requireAuth, requireTenant, requireRoles(...MANAGEMENT_ROLES));
integrationRoutes.get('/providers', (_req, res) => res.json({ payment: paymentProviders.names(), fiscal: fiscalProviders.names(), email: emailProviders.names() }));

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

// ---- Marketplace provider credentials (outbound integrations, e.g. iFood) ----
// Secrets are sealed with AES-256-GCM (lib/secret-box.ts) and never returned by the API: these endpoints only
// report which keys are configured. Only providers with a registered adapter are accepted.
const credentialSchema = z.object({ credentials: z.record(z.string(), z.string().max(500)).default({}), clearCredentials: z.array(z.string().max(100)).default([]) });
const isSupportedMarketplace = (provider: string): provider is SupportedMarketplaceProvider => (SUPPORTED_MARKETPLACE_PROVIDERS as readonly string[]).includes(provider);
const credentialKey = (provider: SupportedMarketplaceProvider, key: string) => MARKETPLACE_PROVIDER_FIELDS[provider].fields.some(field => field.key === key);

integrationRoutes.get('/marketplace/providers', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const rows = await listMarketplaceProviderConfigs(tenantId);
    const byProvider = new Map(rows.map(row => [row.provider, row]));
    const items = await Promise.all(SUPPORTED_MARKETPLACE_PROVIDERS.map(async provider => {
      const row = byProvider.get(provider);
      const credentials = await loadMarketplaceProviderCredentials(tenantId, provider);
      return {
        provider,
        label: MARKETPLACE_PROVIDER_FIELDS[provider].label,
        fields: MARKETPLACE_PROVIDER_FIELDS[provider].fields,
        active: row?.active ?? true,
        credentialsUpdatedAt: row?.credentialsUpdatedAt ?? null,
        configuredKeys: Object.keys(credentials ?? {}),
        missingRequired: MARKETPLACE_PROVIDER_FIELDS[provider].fields.filter(field => field.required && !credentials?.[field.key]).map(field => field.key),
      };
    }));
    return res.json({ items });
  } catch (error) { return next(error); }
});

integrationRoutes.put('/marketplace/:provider/credentials', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    if (!isSupportedMarketplace(provider)) return res.status(400).json({ message: 'Provedor sem adaptador implementado; apenas provedores com adaptador real aceitam credenciais.' });
    const parsed = credentialSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const unknown = [...Object.keys(parsed.data.credentials), ...parsed.data.clearCredentials].filter(key => !credentialKey(provider, key));
    if (unknown.length > 0) return res.status(400).json({ message: 'Campos que não se aplicam a este provedor foram recusados.', unknown });
    const tenantId = req.auth!.tenantId!;
    const stored = await upsertMarketplaceProviderCredentials(tenantId, provider, parsed.data.credentials, parsed.data.clearCredentials);
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'MARKETPLACE_CREDENTIALS_UPDATED', entityType: 'MarketplaceProviderConfig', entityId: provider, metadata: { provider, changed: Object.keys(parsed.data.credentials), cleared: parsed.data.clearCredentials } } });
    return res.json({ provider, configuredKeys: Object.keys(stored) });
  } catch (error) { return next(error); }
});

integrationRoutes.delete('/marketplace/:provider/credentials', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    if (!isSupportedMarketplace(provider)) return res.status(400).json({ message: 'Provedor sem adaptador implementado.' });
    const tenantId = req.auth!.tenantId!;
    const stored = await upsertMarketplaceProviderCredentials(tenantId, provider, {}, marketplaceFieldKeys(provider));
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'MARKETPLACE_CREDENTIALS_CLEARED', entityType: 'MarketplaceProviderConfig', entityId: provider, metadata: { provider } } });
    return res.json({ provider, configuredKeys: Object.keys(stored) });
  } catch (error) { return next(error); }
});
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

    let payload = req.body;
    if (integration.provider === 'ifood' && payload.displayId) {
      payload = {
        externalId: payload.id || payload.displayId,
        customer: { name: payload.customer?.name || 'Cliente iFood', phone: payload.customer?.phone?.number },
        address: payload.delivery?.deliveryAddress?.formattedAddress || 'Retirada no Balcão',
        deliveryFee: payload.total?.deliveryFee || 0,
        items: payload.items?.map((item: any) => ({ code: item.externalCode || item.name, quantity: item.quantity, notes: item.observations }))
      };
    }

    const parsed = inboundSchema.safeParse(payload);
    if (!parsed.success) {
      const errorRes = { message: 'Validation failed', errors: parsed.error.flatten() };
      await prisma.webhookLog.create({ data: { tenantId, integrationId, source: req.params.source, event: 'order.inbound.error', payload: req.body as Prisma.InputJsonObject, response: errorRes as any, status: 400, duration: Date.now() - startTime } });
      return res.status(400).json(errorRes);
    }
    await prisma.integration.update({ where: { id: integration.id }, data: { lastUsedAt: new Date() } });

    const duplicate = await prisma.externalOrder.findUnique({ where: { tenantId_source_externalId: { tenantId, source: integration.provider, externalId: parsed.data.externalId } } });
    if (duplicate) return res.status(200).json({ orderId: duplicate.orderId, duplicate: true });

    const codes = [...new Set(parsed.data.items.map(item => item.code))];
    const products = await prisma.product.findMany({ where: { tenantId, active: true, code: { in: codes }, OR: [{ unitId }, { unitId: null }] }, select: { id: true, code: true } });
    const byCode = new Map(products.map(product => [product.code, product.id]));
    const unknown = codes.filter(code => !byCode.has(code));
    if (unknown.length > 0) {
      const errorRes = { message: 'Unknown product codes', codes: unknown };
      await prisma.webhookLog.create({ data: { tenantId, integrationId, source: req.params.source, event: 'order.inbound.unknown_products', payload: req.body as Prisma.InputJsonObject, response: errorRes as any, status: 422, duration: Date.now() - startTime } });
      return res.status(422).json(errorRes);
    }

    try {
      const order = await serializable(prisma, async tx => {
        const created = await createOrder(tx, {
          tenantId, unitId, channel: OrderChannel.DELIVERY, notifyCustomer: false,
          customer: { name: parsed.data.customer.name, phone: parsed.data.customer.phone, untrusted: true },
          deliveryFeeOverride: new Prisma.Decimal(parsed.data.deliveryFee ?? 0),
          items: parsed.data.items.map(item => ({ productId: byCode.get(item.code)!, quantity: item.quantity, notes: item.notes })),
        });
        await tx.externalOrder.create({ data: { tenantId, source: integration.provider, externalId: parsed.data.externalId, orderId: created.id, payload: req.body as Prisma.InputJsonObject } });
        await tx.deliveryJob.create({ data: { tenantId, unitId, orderId: created.id, address: parsed.data.address, provider: integration.provider, externalRef: parsed.data.externalId } });
        return created;
      });
      const successRes = { orderId: order.id, code: order.code, total: order.total };
      await prisma.webhookLog.create({ data: { tenantId, integrationId, source: req.params.source, event: 'order.inbound.success', payload: req.body as Prisma.InputJsonObject, response: successRes as any, status: 201, duration: Date.now() - startTime } });
      return res.status(201).json(successRes);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await prisma.externalOrder.findUnique({ where: { tenantId_source_externalId: { tenantId, source: integration.provider, externalId: parsed.data.externalId } } });
        if (raced) return res.status(200).json({ orderId: raced.orderId, duplicate: true });
      }
      throw error;
    }
  } catch (error) {
    const status = (error instanceof OrderEngineError) ? (error.httpStatus === 400 ? 422 : error.httpStatus) : 500;
    if (logTenantId) await prisma.webhookLog.create({ data: { tenantId: logTenantId, integrationId, source: req.params.source, event: 'order.inbound.fatal', payload: req.body as Prisma.InputJsonObject, response: { error: error instanceof Error ? error.message : String(error) } as any, status, duration: Date.now() - startTime } }).catch(() => {});
    if (error instanceof OrderEngineError) return res.status(status).json({ message: error.reason });
    return next(error);
  }
});

inboundRoutes.post('/:source/webhook', async (req, res, next) => {
  try {
    const { source } = req.params;
    if (req.headers['x-rm-connect-token'] !== process.env.RM_CONNECT_WEBHOOK_TOKEN) {
      return res.status(401).json({ message: 'Unauthorized webhook' });
    }

    const { event, externalId, reason } = req.body;

    if (event === 'order.cancelled') {
      const externalOrder = await prisma.externalOrder.findFirst({
        where: { source, externalId },
        include: { order: true }
      });

      if (externalOrder && externalOrder.order.status !== 'CANCELLED') {
        await serializable(prisma, async tx => {
          await tx.order.update({
            where: { id: externalOrder.orderId },
            data: { status: 'CANCELLED' }
          });
          const orderForEffects = { ...externalOrder.order, total: externalOrder.order.total };
          await applyStatusSideEffects(tx, orderForEffects, 'CANCELLED', null);
          await tx.auditLog.create({
            data: {
              tenantId: externalOrder.tenantId,
              actorUserId: null,
              action: 'ORDER_CANCELLED_BY_MARKETPLACE',
              entityType: 'Order',
              entityId: externalOrder.orderId,
              metadata: { source, externalId, reason }
            }
          });
        });
      }
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    return next(error);
  }
});
