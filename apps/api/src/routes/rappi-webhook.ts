import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { loadMarketplaceProviderCredentials } from '../lib/marketplace-provider-config';
import { rappiCredentialsOf, rappiProvider, mapRappiOrderPayload, verifyRappiWebhook } from '../lib/marketplace-rappi';
import { createInboundMarketplaceOrder } from '../lib/inbound-orders';
import { serializable } from '../lib/serializable';
import { applyStatusSideEffects } from '../lib/order-effects';

// ---- Rappi webhooks (dev-portal.rappi.com/pt/webhook-events) ----
// The Rappi platform calls US here: NEW_ORDER (same payload as GET orders), ORDER_EVENT_CANCEL (customer-side
// cancellation), PING (health check) and the other documented events. Every signed event must be verified with the
// company's webhook secret per the official rule (header `t=…,sign=…`; HMAC-SHA256 of "{t}.{rawBody}"); a mismatch
// is answered with a non-2xx code and the event is NOT processed — the homologation module of the partner portal
// tests exactly this behaviour.
// Mounted with express.raw BEFORE the JSON parser, so the signature covers the exact bytes received.

export const rappiWebhookRoutes = Router();

async function findRappiTenantByStoreId(storeId: string): Promise<{ tenantId: string; webhookSecret: string } | null> {
  if (!storeId) return null;
  const configs = await prisma.marketplaceProviderConfig.findMany({ where: { provider: 'rappi', active: true, credentialsEnc: { not: null } }, select: { tenantId: true } });
  for (const config of configs) {
    const credentials = await loadMarketplaceProviderCredentials(config.tenantId, 'rappi');
    const parsed = rappiCredentialsOf(credentials);
    if (!parsed?.webhookSecret) continue;
    if (credentials?.storeIds && credentials.storeIds.split(',').map(id => id.trim()).includes(storeId)) return { tenantId: config.tenantId, webhookSecret: parsed.webhookSecret };
  }
  return null;
}

rappiWebhookRoutes.post('/events', async (req, res) => {
  const startedAt = Date.now();
  const rawBody = Buffer.isBuffer(req.body) ? (req.body as Buffer).toString('utf8') : String(req.body ?? '');
  const headers = req.headers as Record<string, string | undefined>;
  let payload: { event?: string; store_id?: string | number; order_id?: string | number; data?: Record<string, any> };
  try { payload = JSON.parse(rawBody); } catch { return res.status(400).json({ message: 'Corpo ilegível.' }); }
  const eventName = typeof payload.event === 'string' ? payload.event : '';
  if (eventName === 'PING') return res.status(200).json({ received: true });
  // Signed events must be verified against the company's webhook secret before anything else happens.
  const storeId = payload.store_id != null ? String(payload.store_id) : '';
  const match = await findRappiTenantByStoreId(storeId);
  if (!match) {
    console.warn('[Rappi] Webhook: nenhuma empresa configurada corresponde à store_id recebida.');
    return res.status(404).json({ message: 'Loja não configurada.' });
  }
  if (!verifyRappiWebhook(rawBody, headers, match.webhookSecret)) {
    await prisma.webhookLog.create({ data: { tenantId: match.tenantId, source: 'rappi', event: 'order.webhook.invalid_signature', payload: { event: eventName }, response: { error: 'Assinatura do webhook inválida.' }, status: 401, duration: Date.now() - startedAt } }).catch(() => {});
    // Official rule: a non-2xx answer and no processing for an invalid signature.
    return res.status(401).json({ message: 'Assinatura inválida.' });
  }
  const integration = await prisma.integration.findFirst({ where: { tenantId: match.tenantId, provider: 'rappi', active: true }, select: { id: true, unitId: true }, orderBy: { createdAt: 'desc' } });
  const stored = await loadMarketplaceProviderCredentials(match.tenantId, 'rappi');
  const credentials = rappiCredentialsOf(stored);
  if (!integration?.unitId || !credentials) {
    await prisma.webhookLog.create({ data: { tenantId: match.tenantId, source: 'rappi', event: 'order.webhook.unconfigured', payload: { event: eventName }, response: { error: 'Integração de entrada inexistente/inativa ou credenciais ausentes — evento NÃO processado.' }, status: 503, duration: Date.now() - startedAt } }).catch(() => {});
    return res.status(503).json({ message: 'Integração de entrada não configurada.' });
  }
  const orderId = payload.order_id != null ? String(payload.order_id) : String(payload.data?.order_detail?.order_id ?? '');
  try {
    if (eventName === 'NEW_ORDER') {
      const order = (payload.data ?? payload) as Record<string, any>;
      const outcome = await createInboundMarketplaceOrder(prisma, { integrationId: integration.id, tenantId: match.tenantId, unitId: integration.unitId, source: 'rappi', payload: mapRappiOrderPayload(order), rawPayload: order, startedAt });
      if (outcome.kind === 'created') {
        await prisma.externalOrder.update({ where: { tenantId_source_externalId: { tenantId: match.tenantId, source: 'rappi', externalId: orderId } }, data: { payload: { ...order, rmOrderCode: outcome.body.code } as Prisma.InputJsonValue } }).catch(() => {});
        // Official acceptance: PUT take with the platform-suggested cooking time.
        const detail = order.order_detail ?? order;
        const cookingTime = Number(detail.cooking_time ?? detail.min_cooking_time ?? 20);
        await rappiProvider.takeOrder(match.tenantId, credentials, orderId, Number.isFinite(cookingTime) ? cookingTime : 20);
      }
      await prisma.webhookLog.create({ data: { tenantId: match.tenantId, integrationId: integration.id, source: 'rappi', event: 'order.webhook.new_order', payload: { orderId, storeId }, response: outcome.body as object, status: outcome.status, duration: Date.now() - startedAt } }).catch(() => {});
      return res.status(200).json({ received: true });
    }
    if (eventName === 'ORDER_EVENT_CANCEL') {
      const external = await prisma.externalOrder.findFirst({ where: { tenantId: match.tenantId, source: 'rappi', externalId: orderId }, include: { order: true } });
      if (external && external.order.status !== 'CANCELLED') {
        await serializable(prisma, async tx => {
          await tx.order.update({ where: { id: external.orderId }, data: { status: 'CANCELLED' } });
          await applyStatusSideEffects(tx, { ...external.order, total: external.order.total }, 'CANCELLED', null);
          await tx.auditLog.create({ data: { tenantId: match.tenantId, actorUserId: null, action: 'ORDER_CANCELLED_BY_MARKETPLACE', entityType: 'Order', entityId: external.orderId, metadata: { source: 'rappi', externalId: orderId } } });
        });
      }
      await prisma.webhookLog.create({ data: { tenantId: match.tenantId, integrationId: integration.id, source: 'rappi', event: 'order.webhook.cancelled', payload: { orderId }, response: { cancelled: true }, status: 200, duration: Date.now() - startedAt } }).catch(() => {});
      return res.status(200).json({ received: true });
    }
    // The other documented events (scheduled previews, menu approvals, connectivity, tracking) are informational
    // for the inbound flow; logged with identifiers only.
    await prisma.webhookLog.create({ data: { tenantId: match.tenantId, integrationId: integration.id, source: 'rappi', event: `order.webhook.${eventName.toLowerCase() || 'unknown'}`, payload: { orderId, storeId }, response: { received: true }, status: 200, duration: Date.now() - startedAt } }).catch(() => {});
    return res.status(200).json({ received: true });
  } catch (error) {
    await prisma.webhookLog.create({ data: { tenantId: match.tenantId, integrationId: integration.id, source: 'rappi', event: 'order.webhook.fatal', payload: { event: eventName, orderId }, response: { error: error instanceof Error ? error.message : String(error) } as any, status: 500, duration: Date.now() - startedAt } }).catch(() => {});
    return res.status(500).json({ message: 'Falha ao processar o evento; o Rappi deve reenviar.' });
  }
});