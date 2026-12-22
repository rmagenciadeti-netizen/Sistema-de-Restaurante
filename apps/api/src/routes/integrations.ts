import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { serializable } from '../lib/serializable';
import { requireAuth, requireTenant } from '../middleware/auth';
import { MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { OrderEngineError } from '../lib/order-engine';
import { applyStatusSideEffects } from '../lib/order-effects';
import { emailProviders, fiscalProviders, paymentProviders } from '../lib/providers';
import { runIfoodPollCycle } from '../lib/ifood-poll';
import { runKeetaPollCycle } from '../lib/keeta-poll';
import { runRappiPollCycle } from '../lib/rappi-poll';
import { mapKeetaOrderPayload, verifyKeetaWebhook } from '../lib/marketplace-keeta';
import { createInboundMarketplaceOrder, mapIfoodOrderPayload } from '../lib/inbound-orders';
import { MARKETPLACE_PROVIDER_FIELDS, SUPPORTED_MARKETPLACE_PROVIDERS, listMarketplaceProviderConfigs, loadMarketplaceProviderCredentials, marketplaceFieldKeys, upsertMarketplaceProviderCredentials, type SupportedMarketplaceProvider } from '../lib/marketplace-provider-config';
import { webhookTokenOk } from '../lib/marketplace-config';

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

// One polling cycle for the iFood events. The whole flow (lease, credential checks, merchant filter, order
// creation, acknowledgment of the processed events, history and backoff) lives in lib/ifood-poll.ts so the
// worker and this management route execute exactly the same code.
integrationRoutes.post('/marketplace/ifood/poll', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const stored = await loadMarketplaceProviderCredentials(tenantId, 'ifood');
    if (!stored) return res.status(409).json({ message: 'Cadastre as credenciais do iFood antes de consultar os eventos (Integrações › Marketplaces).' });
    const integration = await prisma.integration.findFirst({ where: { tenantId, provider: 'ifood', active: true }, select: { id: true, unitId: true }, orderBy: { createdAt: 'desc' } });
    if (!integration?.unitId) return res.status(409).json({ message: 'Crie a integração de entrada do iFood (Integrações › Marketplaces e API) para definir a unidade que recebe os pedidos.' });
    const result = await runIfoodPollCycle(prisma, { tenantId, unitId: integration.unitId, integrationId: integration.id, storedCredentials: stored, source: 'manual', actorUserId: req.auth!.userId });
    if (result.kind === 'skipped-lease') return res.status(409).json({ message: result.message });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'IFOOD_POLL', entityType: 'IfoodSyncRun', entityId: integration.id, metadata: result.kind === 'ran' ? { status: result.status, received: result.received, created: result.created.length, duplicates: result.duplicates.length, failed: result.failed.length, acknowledged: result.acknowledged } : { skipped: result.kind } } });
    return res.json(result);
  } catch (error) { return next(error); }
});

// History of the scheduled/manual iFood polling cycles of this company (outcome, counters, backoff) — the data
// behind the Integrações screen. Counters only: no payload content ever leaves the database.
integrationRoutes.get('/marketplace/ifood/runs', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const rows = await prisma.ifoodSyncRun.findMany({ where: { tenantId }, orderBy: { updatedAt: 'desc' }, take: 50, select: { id: true, unitId: true, running: true, lastStartedAt: true, lastFinishedAt: true, lastStatus: true, lastError: true, eventsReceived: true, ordersCreated: true, duplicates: true, failed: true, ignored: true, acknowledged: true, runs: true, totalCreated: true, consecutiveFailures: true, nextAttemptAt: true, updatedAt: true } });
    return res.json({ items: rows, total: rows.length });
  } catch (error) { return next(error); }
});

// ---- KEETA Open Delivery (official spec v1.0.7, api-docs.mykeeta.com) ----
// One polling cycle with the same engine the worker uses (lease, backoff, ack of processed events only).
integrationRoutes.post('/marketplace/keeta/poll', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const stored = await loadMarketplaceProviderCredentials(tenantId, 'keeta');
    if (!stored) return res.status(409).json({ message: 'Cadastre as credenciais da KEETA antes de consultar os eventos (Integrações › Marketplaces).' });
    const integration = await prisma.integration.findFirst({ where: { tenantId, provider: 'keeta', active: true }, select: { id: true, unitId: true }, orderBy: { createdAt: 'desc' } });
    if (!integration?.unitId) return res.status(409).json({ message: 'Crie a integração de entrada da KEETA (Integrações › Marketplaces e API) para definir a unidade que recebe os pedidos.' });
    const result = await runKeetaPollCycle(prisma, { tenantId, unitId: integration.unitId, integrationId: integration.id, storedCredentials: stored, source: 'manual', actorUserId: req.auth!.userId });
    if (result.kind === 'skipped-lease') return res.status(409).json({ message: result.message });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'KEETA_POLL', entityType: 'PartnerSyncRun', entityId: integration.id, metadata: result.kind === 'ran' ? { status: result.status, received: result.received, created: result.created.length, duplicates: result.duplicates.length, failed: result.failed.length, acknowledged: result.acknowledged } : { skipped: result.kind } } });
    return res.json(result);
  } catch (error) { return next(error); }
});

integrationRoutes.get('/marketplace/keeta/runs', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const rows = await prisma.partnerSyncRun.findMany({ where: { tenantId, provider: 'keeta' }, orderBy: { updatedAt: 'desc' }, take: 50, select: { id: true, unitId: true, running: true, lastStartedAt: true, lastFinishedAt: true, lastStatus: true, lastError: true, eventsReceived: true, ordersCreated: true, duplicates: true, failed: true, ignored: true, acknowledged: true, runs: true, totalCreated: true, consecutiveFailures: true, nextAttemptAt: true, updatedAt: true } });
    return res.json({ items: rows, total: rows.length });
  } catch (error) { return next(error); }
});

// ---- RAPPI Restaurants Public API (dev-portal.rappi.com/pt) ----
integrationRoutes.post('/marketplace/rappi/poll', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const stored = await loadMarketplaceProviderCredentials(tenantId, 'rappi');
    if (!stored) return res.status(409).json({ message: 'Cadastre as credenciais do Rappi antes de consultar os pedidos (Integrações › Marketplaces).' });
    const integration = await prisma.integration.findFirst({ where: { tenantId, provider: 'rappi', active: true }, select: { id: true, unitId: true }, orderBy: { createdAt: 'desc' } });
    if (!integration?.unitId) return res.status(409).json({ message: 'Crie a integração de entrada do Rappi (Integrações › Marketplaces e API) para definir a unidade que recebe os pedidos.' });
    const result = await runRappiPollCycle(prisma, { tenantId, unitId: integration.unitId, integrationId: integration.id, storedCredentials: stored, source: 'manual', actorUserId: req.auth!.userId });
    if (result.kind === 'skipped-lease') return res.status(409).json({ message: result.message });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'RAPPI_POLL', entityType: 'PartnerSyncRun', entityId: integration.id, metadata: result.kind === 'ran' ? { status: result.status, received: result.received, created: result.created.length, duplicates: result.duplicates.length, failed: result.failed.length, accepted: result.accepted } : { skipped: result.kind } } });
    return res.json(result);
  } catch (error) { return next(error); }
});

integrationRoutes.get('/marketplace/rappi/runs', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const rows = await prisma.partnerSyncRun.findMany({ where: { tenantId, provider: 'rappi' }, orderBy: { updatedAt: 'desc' }, take: 50, select: { id: true, unitId: true, running: true, lastStartedAt: true, lastFinishedAt: true, lastStatus: true, lastError: true, eventsReceived: true, ordersCreated: true, duplicates: true, failed: true, ignored: true, acknowledged: true, runs: true, totalCreated: true, consecutiveFailures: true, nextAttemptAt: true, updatedAt: true } });
    return res.json({ items: rows, total: rows.length });
  } catch (error) { return next(error); }
});
export const inboundRoutes = Router();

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
      payload = mapIfoodOrderPayload(payload);
    }

    const outcome = await createInboundMarketplaceOrder(prisma, { integrationId, tenantId, unitId, source: integration.provider, payload, rawPayload: req.body, startedAt: startTime });
    // The usage stamp stays exactly where it was: valid payloads (created, duplicate or unknown products), never a schema refusal.
    if (outcome.kind !== 'invalid') await prisma.integration.update({ where: { id: integration.id }, data: { lastUsedAt: new Date() } });
    return res.status(outcome.status).json(outcome.body);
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
    if (!webhookTokenOk(req.headers['x-rm-connect-token'])) {
      return res.status(401).json({ message: 'Unauthorized webhook' });
    }

    const { event, externalId, reason } = req.body;

    // DDA ingestion through the RM Connect bridge: a boleto captured by the institution/provider reaches the
    // banking module here. The typeable line dedupes; supplier identification runs when the document is informed.
    if (event === 'dda.boleto.registered') {
      const { tenantId, typeableLine, barcode, originalAmount, currentAmount, interestAmount, penaltyAmount, discountAmount,
        dueAt, issuedAt, beneficiaryName, beneficiaryDocument, payerName, payerDocument, ourNumber, titleId, issuerBank, instructions } = req.body.payload ?? {};
      if (!tenantId || !typeableLine || typeof originalAmount !== 'number') return res.status(400).json({ message: 'Payload DDA incompleto (tenantId, typeableLine, originalAmount).' });
      const key = typeableLine.replace(/\D/g, '');
      const boleto = await prisma.ddaBoleto.upsert({
        where: { tenantId_typeableLine: { tenantId, typeableLine: key } },
        create: {
          tenantId, typeableLine: key, source: 'BRIDGE', provider: source,
          barcode: barcode ?? null, ourNumber: ourNumber ?? null, titleId: titleId ?? null,
          originalAmount, currentAmount: currentAmount ?? null, interestAmount: interestAmount ?? 0,
          penaltyAmount: penaltyAmount ?? 0, discountAmount: discountAmount ?? 0,
          issuedAt: issuedAt ? new Date(issuedAt) : null, dueAt: dueAt ? new Date(dueAt) : null,
          beneficiaryName: beneficiaryName ?? null, beneficiaryDocument: beneficiaryDocument ?? null,
          payerName: payerName ?? null, payerDocument: payerDocument ?? null,
          issuerBank: issuerBank ?? null, instructions: instructions ?? null, status: 'PENDING', lastConsultedAt: new Date(),
        },
        update: { currentAmount: currentAmount ?? null, dueAt: dueAt ? new Date(dueAt) : null, lastConsultedAt: new Date() },
      });
      if (beneficiaryDocument) {
        const suppliers = await prisma.supplier.findMany({ where: { tenantId, active: true }, select: { id: true, document: true } });
        const exact = suppliers.find(supplier => (supplier.document ?? '').replace(/\D/g, '') === beneficiaryDocument.replace(/\D/g, ''));
        if (exact && boleto.supplierId !== exact.id) await prisma.ddaBoleto.update({ where: { id: boleto.id }, data: { supplierId: exact.id, status: 'IDENTIFIED' } });
      }
      return res.status(200).json({ received: true, boletoId: boleto.id });
    }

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
