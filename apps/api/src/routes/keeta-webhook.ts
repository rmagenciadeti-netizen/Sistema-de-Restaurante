import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { loadMarketplaceProviderCredentials } from '../lib/marketplace-provider-config';
import { keetaCredentialsOf, keetaProvider, mapKeetaOrderPayload, verifyKeetaWebhook } from '../lib/marketplace-keeta';
import { createInboundMarketplaceOrder } from '../lib/inbound-orders';
import { serializable } from '../lib/serializable';
import { applyStatusSideEffects } from '../lib/order-effects';

// ---- KEETA Open Delivery webhooks (official spec v1.0.7) ----
// The Keeta platform calls US here (the two endpoints the Software Service implements):
// - POST /inbound/keeta/newEvent — order events; headers X-App-Id, X-App-MerchantId, X-App-Signature. Signature:
//   SHA256 HMAC of the RAW body keyed by the company's client secret (Base64), timing-safe verified. 204 = received
//   (the preferred official answer); 403 wrong signature; 400 illegible body; 404 unknown merchant; 500 processing
//   failure (Keeta retries, no acknowledgment ever happened).
// - POST /inbound/keeta/authorization — authorization events 1301 (added) / 1302 (cancelled); same signature rule;
//   official response body { status: 0, title: 'success' }.
// The routes are mounted with express.raw BEFORE the JSON parser, so signatures are verified over the exact bytes.

export const keetaWebhookRoutes = Router();

// Locates the company that owns this webhook by its Software Service merchantId (X-App-MerchantId). Credentials are
// sealed per provider; the match opens each active KEETA config and compares the merchantId field.
async function findKeetaTenantByMerchant(merchantId: string): Promise<{ tenantId: string; clientSecret: string } | null> {
  if (!merchantId) return null;
  const configs = await prisma.marketplaceProviderConfig.findMany({ where: { provider: 'keeta', active: true, credentialsEnc: { not: null } }, select: { tenantId: true } });
  for (const config of configs) {
    const credentials = await loadMarketplaceProviderCredentials(config.tenantId, 'keeta');
    const parsed = keetaCredentialsOf(credentials);
    if (parsed && credentials?.merchantId && credentials.merchantId.trim() === merchantId) return { tenantId: config.tenantId, clientSecret: parsed.clientSecret };
  }
  return null;
}

keetaWebhookRoutes.post('/newEvent', async (req, res) => {
  const startedAt = Date.now();
  const rawBody = Buffer.isBuffer(req.body) ? (req.body as Buffer).toString('utf8') : String(req.body ?? '');
  const headers = req.headers as Record<string, string | undefined>;
  const merchantHeader = headers['x-app-merchantid'] ?? '';
  const match = await findKeetaTenantByMerchant(merchantHeader);
  if (!match) {
    // Never log the raw payload of an unmatched merchant: it could belong to another company.
    console.warn('[Keeta] Webhook newEvent: nenhum merchant configurado corresponde ao X-App-MerchantId recebido.');
    return res.status(404).json({ message: 'Merchant não configurado.' });
  }
  if (!verifyKeetaWebhook(rawBody, headers['x-app-signature'], match.clientSecret)) {
    await prisma.webhookLog.create({ data: { tenantId: match.tenantId, source: 'keeta', event: 'order.webhook.invalid_signature', payload: {}, response: { error: 'Assinatura X-App-Signature inválida.' }, status: 403, duration: Date.now() - startedAt } }).catch(() => {});
    return res.status(403).json({ message: 'Assinatura inválida.' });
  }
  let event: { eventId?: string; eventType?: string; orderId?: string };
  try { event = JSON.parse(rawBody); } catch {
    return res.status(400).json({ message: 'Corpo ilegível.' });
  }
  const eventId = typeof event.eventId === 'string' ? event.eventId : '';
  const eventType = typeof event.eventType === 'string' ? event.eventType : '';
  const orderId = typeof event.orderId === 'string' ? event.orderId : '';
  if (!eventId || !eventType || !orderId) {
    await prisma.webhookLog.create({ data: { tenantId: match.tenantId, source: 'keeta', event: 'order.webhook.invalid_payload', payload: { eventId, eventType, orderIdPresent: Boolean(orderId) }, response: { error: 'Campos eventId/eventType/orderId ausentes.' }, status: 400, duration: Date.now() - startedAt } }).catch(() => {});
    return res.status(400).json({ message: 'Campos obrigatórios ausentes.' });
  }

  const integration = await prisma.integration.findFirst({ where: { tenantId: match.tenantId, provider: 'keeta', active: true }, select: { id: true, unitId: true }, orderBy: { createdAt: 'desc' } });
  const stored = await loadMarketplaceProviderCredentials(match.tenantId, 'keeta');
  if (!integration?.unitId || !stored) {
    await prisma.webhookLog.create({ data: { tenantId: match.tenantId, source: 'keeta', event: 'order.webhook.unconfigured', payload: { eventId, eventType, orderId }, response: { error: 'Integração de entrada inexistente/inativa ou credenciais ausentes — evento NÃO processado.' }, status: 503, duration: Date.now() - startedAt } }).catch(() => {});
    return res.status(503).json({ message: 'Integração de entrada não configurada.' });
  }

  try {
    if (eventType === 'CREATED') {
      const parsed = keetaCredentialsOf(stored);
      if (!parsed) throw new Error('Credenciais KEETA ilegíveis para consultar o pedido.');
      const details = await keetaProvider.orderDetails(match.tenantId, parsed, orderId);
      const outcome = await createInboundMarketplaceOrder(prisma, { integrationId: integration.id, tenantId: match.tenantId, unitId: integration.unitId, source: 'keeta', payload: mapKeetaOrderPayload(details as Record<string, any>), rawPayload: { event, order: details }, startedAt });
      if (outcome.kind === 'created') {
        // The official confirm body needs the order code in OUR system: enrich the stored payload with the real RM order code.
        await prisma.externalOrder.update({ where: { tenantId_source_externalId: { tenantId: match.tenantId, source: 'keeta', externalId: orderId } }, data: { payload: { order: details, event, rmOrderCode: outcome.body.code } as Prisma.InputJsonObject } }).catch(() => {});
      }
      await prisma.webhookLog.create({ data: { tenantId: match.tenantId, integrationId: integration.id, source: 'keeta', event: `order.webhook.${eventType.toLowerCase()}`, payload: { eventId, orderId }, response: outcome.body as object, status: outcome.status, duration: Date.now() - startedAt } }).catch(() => {});
      // 204 is the officially preferred answer for a received webhook.
      return res.status(204).end();
    }
    if (eventType === 'CANCELLED') {
      const external = await prisma.externalOrder.findFirst({ where: { tenantId: match.tenantId, source: 'keeta', externalId: orderId }, include: { order: true } });
      if (external && external.order.status !== 'CANCELLED') {
        await serializable(prisma, async tx => {
          await tx.order.update({ where: { id: external.orderId }, data: { status: 'CANCELLED' } });
          await applyStatusSideEffects(tx, { ...external.order, total: external.order.total }, 'CANCELLED', null);
          await tx.auditLog.create({ data: { tenantId: match.tenantId, actorUserId: null, action: 'ORDER_CANCELLED_BY_MARKETPLACE', entityType: 'Order', entityId: external.orderId, metadata: { source: 'keeta', externalId: orderId, eventId } } });
        });
      }
      await prisma.webhookLog.create({ data: { tenantId: match.tenantId, integrationId: integration.id, source: 'keeta', event: 'order.webhook.cancelled', payload: { eventId, orderId }, response: { cancelled: true }, status: 204, duration: Date.now() - startedAt } }).catch(() => {});
      return res.status(204).end();
    }
    // Any other event type is informational for the inbound flow (platform-side transitions); logged with counters only.
    await prisma.webhookLog.create({ data: { tenantId: match.tenantId, integrationId: integration.id, source: 'keeta', event: `order.webhook.${eventType.toLowerCase()}`, payload: { eventId, orderId }, response: { received: true }, status: 204, duration: Date.now() - startedAt } }).catch(() => {});
    return res.status(204).end();
  } catch (error) {
    await prisma.webhookLog.create({ data: { tenantId: match.tenantId, integrationId: integration.id, source: 'keeta', event: 'order.webhook.fatal', payload: { eventId, eventType, orderId }, response: { error: error instanceof Error ? error.message : String(error) } as any, status: 500, duration: Date.now() - startedAt } }).catch(() => {});
    return res.status(500).json({ message: 'Falha ao processar o evento; a Keeta deve reenviar.' });
  }
});

keetaWebhookRoutes.post('/authorization', async (req, res) => {
  const startedAt = Date.now();
  const rawBody = Buffer.isBuffer(req.body) ? (req.body as Buffer).toString('utf8') : String(req.body ?? '');
  const headers = req.headers as Record<string, string | undefined>;
  let payload: { clientId?: number; authId?: string; opType?: number; shopId?: number; shopName?: string; createTime?: number };
  try { payload = JSON.parse(rawBody); } catch { return res.status(400).json({ message: 'Corpo ilegível.' }); }
  // The authorization webhook carries the application clientId (not our merchantId): find a company whose KEETA
  // application matches and verify with its secret; otherwise record nothing but the refusal (never a foreign payload).
  const configs = await prisma.marketplaceProviderConfig.findMany({ where: { provider: 'keeta', active: true, credentialsEnc: { not: null } }, select: { tenantId: true } });
  let verified: { tenantId: string; opType: number } | null = null;
  for (const config of configs) {
    const credentials = await loadMarketplaceProviderCredentials(config.tenantId, 'keeta');
    const parsed = keetaCredentialsOf(credentials);
    if (!parsed) continue;
    if (verifyKeetaWebhook(rawBody, headers['x-app-signature'], parsed.clientSecret)) { verified = { tenantId: config.tenantId, opType: payload.opType ?? 0 }; break; }
  }
  if (!verified) {
    console.warn('[Keeta] Webhook authorization: assinatura não corresponde a nenhuma aplicação configurada.');
    return res.status(403).json({ message: 'Assinatura inválida.' });
  }
  await prisma.webhookLog.create({
    data: {
      tenantId: verified.tenantId, source: 'keeta',
      event: verified.opType === 1 ? 'authorization.granted' : verified.opType === 2 ? 'authorization.revoked' : `authorization.op${verified.opType}`,
      payload: { clientId: payload.clientId ?? null, authId: payload.authId ?? null, shopId: payload.shopId ?? null, shopName: payload.shopName ?? null, createTime: payload.createTime ?? null },
      response: { status: 0, title: 'success' }, status: 200, duration: Date.now() - startedAt,
    },
  }).catch(() => {});
  return res.status(200).json({ status: 0, title: 'success' });
});