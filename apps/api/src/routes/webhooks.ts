import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { WEBHOOK_EVENTS, assertWebhookUrl, buildEnvelope, emitWebhookEvent, generateWebhookSecret, processDueWebhookDeliveries, sealWebhookSecret } from '../lib/webhooks';

// Partner-facing outbound webhooks: endpoint management, signing secrets (shown once), delivery history and manual replay.
export const webhookRoutes = Router();
webhookRoutes.use(requireAuth, requireTenant, requireRoles(...MANAGEMENT_ROLES));

const endpointSchema = z.object({
  url: z.string().trim().min(10).max(500),
  events: z.array(z.enum(WEBHOOK_EVENTS)).max(WEBHOOK_EVENTS.length).default([]),
  description: z.string().trim().max(160).nullish(),
  active: z.boolean().default(true),
});
const endpointSelect = { id: true, url: true, events: true, description: true, active: true, failureCount: true, lastDeliveryAt: true, lastStatusCode: true, createdAt: true, updatedAt: true } as const;
const deliverySelect = { id: true, endpointId: true, eventType: true, eventId: true, status: true, attempts: true, maxAttempts: true, nextAttemptAt: true, lastAttemptAt: true, lastStatusCode: true, lastError: true, deliveredAt: true, createdAt: true } as const;

const parseUrl = (raw: string) => {
  try { return assertWebhookUrl(raw).toString(); }
  catch (error) { throw Object.assign(new Error(error instanceof Error ? error.message : 'URL inválida'), { status: 422 }); }
};

webhookRoutes.get('/events', (_req, res) => res.json({ events: WEBHOOK_EVENTS }));

webhookRoutes.get('/', async (req, res, next) => {
  try {
    const endpoints = await prisma.webhookEndpoint.findMany({ where: { tenantId: req.auth!.tenantId! }, select: endpointSelect, orderBy: { createdAt: 'desc' } });
    return res.json({ endpoints });
  } catch (error) { return next(error); }
});

webhookRoutes.post('/', async (req, res, next) => {
  try {
    const parsed = endpointSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const url = parseUrl(parsed.data.url);
    const secret = generateWebhookSecret();
    const endpoint = await prisma.webhookEndpoint.create({
      data: { tenantId: req.auth!.tenantId!, url, secretSealed: sealWebhookSecret(secret), events: parsed.data.events, description: parsed.data.description ?? null, active: parsed.data.active, createdByUserId: req.auth!.userId },
      select: endpointSelect,
    });
    await prisma.auditLog.create({ data: { tenantId: req.auth!.tenantId!, actorUserId: req.auth!.userId, action: 'WEBHOOK_ENDPOINT_CREATED', entityType: 'WebhookEndpoint', entityId: endpoint.id, metadata: { url, events: endpoint.events } } }).catch(() => undefined);
    return res.status(201).json({ endpoint, secret });
  } catch (error) { return next(error); }
});

webhookRoutes.patch('/:id', async (req, res, next) => {
  try {
    const parsed = endpointSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const existing = await prisma.webhookEndpoint.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! }, select: { id: true } });
    if (!existing) return res.status(404).json({ message: 'Webhook não encontrado' });
    const endpoint = await prisma.webhookEndpoint.update({
      where: { id: existing.id },
      data: { ...(parsed.data.url ? { url: parseUrl(parsed.data.url) } : {}), ...(parsed.data.events ? { events: parsed.data.events } : {}), ...(parsed.data.description !== undefined ? { description: parsed.data.description ?? null } : {}), ...(parsed.data.active !== undefined ? { active: parsed.data.active } : {}) },
      select: endpointSelect,
    });
    return res.json({ endpoint });
  } catch (error) { return next(error); }
});

webhookRoutes.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await prisma.webhookEndpoint.deleteMany({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (deleted.count === 0) return res.status(404).json({ message: 'Webhook não encontrado' });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

webhookRoutes.post('/:id/rotate-secret', async (req, res, next) => {
  try {
    const existing = await prisma.webhookEndpoint.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! }, select: { id: true } });
    if (!existing) return res.status(404).json({ message: 'Webhook não encontrado' });
    const secret = generateWebhookSecret();
    await prisma.webhookEndpoint.update({ where: { id: existing.id }, data: { secretSealed: sealWebhookSecret(secret) } });
    return res.json({ secret });
  } catch (error) { return next(error); }
});

webhookRoutes.get('/:id/deliveries', async (req, res, next) => {
  try {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }).safeParse(req.query);
    if (!query.success) return res.status(400).json({ message: 'Invalid limit' });
    const endpoint = await prisma.webhookEndpoint.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! }, select: { id: true } });
    if (!endpoint) return res.status(404).json({ message: 'Webhook não encontrado' });
    const deliveries = await prisma.webhookDelivery.findMany({ where: { endpointId: endpoint.id, tenantId: req.auth!.tenantId! }, select: deliverySelect, orderBy: { createdAt: 'desc' }, take: query.data.limit });
    return res.json({ deliveries });
  } catch (error) { return next(error); }
});

webhookRoutes.post('/:id/test', async (req, res, next) => {
  try {
    const endpoint = await prisma.webhookEndpoint.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! }, select: { id: true, events: true, active: true } });
    if (!endpoint) return res.status(404).json({ message: 'Webhook não encontrado' });
    const envelope = buildEnvelope('webhook.test', { message: 'Evento de teste do RM Restaurant', requestedBy: req.auth!.userId });
    await prisma.webhookDelivery.upsert({
      where: { endpointId_eventId: { endpointId: endpoint.id, eventId: envelope.id } },
      create: { tenantId: req.auth!.tenantId!, endpointId: endpoint.id, eventType: envelope.type, eventId: envelope.id, payload: envelope as object },
      update: {},
    });
    await processDueWebhookDeliveries(prisma, 1).catch(() => undefined);
    const delivery = await prisma.webhookDelivery.findUnique({ where: { endpointId_eventId: { endpointId: endpoint.id, eventId: envelope.id } }, select: deliverySelect });
    return res.status(202).json({ delivery });
  } catch (error) { return next(error); }
});

webhookRoutes.post('/deliveries/:id/replay', async (req, res, next) => {
  try {
    const delivery = await prisma.webhookDelivery.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! }, select: { id: true, status: true } });
    if (!delivery) return res.status(404).json({ message: 'Entrega não encontrada' });
    if (delivery.status === 'PROCESSING') return res.status(409).json({ message: 'Entrega em andamento' });
    await prisma.webhookDelivery.update({ where: { id: delivery.id }, data: { status: 'PENDING', nextAttemptAt: new Date(), attempts: 0, lastError: null } });
    await processDueWebhookDeliveries(prisma, 1).catch(() => undefined);
    const updated = await prisma.webhookDelivery.findUnique({ where: { id: delivery.id }, select: deliverySelect });
    return res.status(202).json({ delivery: updated });
  } catch (error) { return next(error); }
});

// Internal helper used by the routes that emit business events: schedules delivery without ever blocking the request.
export function notifyWebhookEvent(tenantId: string, type: Parameters<typeof emitWebhookEvent>[2], data: unknown) {
  void emitWebhookEvent(prisma, tenantId, type, data)
    .then(ids => (ids.length ? processDueWebhookDeliveries(prisma) : 0))
    .catch(error => console.error('[webhooks] dispatch failed:', error instanceof Error ? error.message : error));
}
