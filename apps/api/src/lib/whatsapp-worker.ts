import { MessageStatus, PrismaClient } from '@prisma/client';
import { syncCampaignEventStatus } from './wa-comunicacao';
import { whatsappProviderFromEnv } from './whatsapp-cloud';
import { getActiveWhatsappManager } from './whatsapp-sessions';
import { recordOutboxFailure } from './outbox-control';

export type OutboundMessage = { id: string; tenantId: string; toPhone: string; template: string; payload: unknown };
// Implemented by a concrete official-provider adapter (e.g. WhatsApp Cloud API). None is bundled: sending requires contract, templates and credentials.
export interface WhatsappProvider {
  send(message: OutboundMessage): Promise<{ providerRef: string }>;
}

// A message typed in the panel is also a message of the conversation: it follows the fate of its outbox item.
async function syncConversationMessage(client: PrismaClient, message: { tenantId: string; payload: unknown }, outcome: { status: 'SENT'; externalId: string } | { status: 'FAILED'; error: string }) {
  const payload = message.payload && typeof message.payload === 'object' ? message.payload as Record<string, unknown> : {};
  if (typeof payload.chatMessageId !== 'string') return;
  await client.whatsappChatMessage.updateMany({ where: { id: payload.chatMessageId, tenantId: message.tenantId, status: 'QUEUED' }, data: outcome.status === 'SENT' ? { status: 'SENT', error: null, externalId: outcome.externalId } : { status: 'FAILED', error: outcome.error } }).catch(() => undefined);
}

// Meant to run from a single worker process. Without a configured provider the outbox stays QUEUED; nothing is marked as sent.
export async function processWhatsappOutbox(client: PrismaClient, provider: WhatsappProvider | null, limit = 20, options: { excludeTenantIds?: string[]; tenantIds?: string[] } = {}) {
  if (!provider) return { sent: 0, failed: 0, skipped: true as const };
  const tenantFilter = options.tenantIds?.length ? { tenantId: { in: options.tenantIds } } : options.excludeTenantIds?.length ? { tenantId: { notIn: options.excludeTenantIds } } : {};
  const batch = await client.whatsappMessage.findMany({ where: { status: MessageStatus.QUEUED, toPhone: { not: 'redacted' }, ...tenantFilter, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] }, orderBy: { createdAt: 'asc' }, take: limit });
  let sent = 0; let failed = 0;
  for (const message of batch) {
    try {
      const { providerRef } = await provider.send({ id: message.id, tenantId: message.tenantId, toPhone: message.toPhone, template: message.template, payload: message.payload });
      const now = new Date();
      const wasRecovered = (message.attempts ?? 0) > 0 || Boolean(message.error) || Boolean(message.errorCode);
      await client.whatsappMessage.update({ where: { id: message.id }, data: { status: MessageStatus.SENT, providerRef, sentAt: now, error: null, errorCode: null, nextAttemptAt: null, lastAttemptAt: now, recoveredAt: wasRecovered ? (message.recoveredAt ?? now) : message.recoveredAt ?? null } });
      await syncConversationMessage(client, message, { status: 'SENT', externalId: providerRef });
      await syncCampaignEventStatus(client, message, 'SENT');
      sent++;
    } catch (error) {
      const reason = (error instanceof Error ? error.message : 'SEND_FAILED').slice(0, 500);
      const outcome = await recordOutboxFailure(client, message, reason);
      if (outcome.status === 'FAILED') {
        failed++;
        await syncConversationMessage(client, message, { status: 'FAILED', error: outcome.info.message.slice(0, 300) });
      }
    }
  }
  return { sent, failed, skipped: false as const };
}

// Sends the tenant's queued messages right now (manual "Enviar"/"Testar" buttons): the QR session manager when the number is connected in this
// process, otherwise the official cloud provider. Returns what really happened, never just "queued".
export async function dispatchOutboxNow(client: PrismaClient, tenantId: string): Promise<{ sent: number; failed: number; pending: number; channel: 'qr' | 'cloud' | 'none' }> {
  // detect the tenant's channel even when there is nothing to do: the UI uses it to say whether WhatsApp is connected
  const manager = getActiveWhatsappManager();
  let sent = 0; let failed = 0; let channel: 'qr' | 'cloud' | 'none' = 'none';
  if (manager?.canSend(tenantId)) {
    channel = 'qr';
    const result = await manager.processOutbox(50, tenantId);
    sent += result.sent; failed += result.failed;
  } else {
    // Um número pareado por QR Code nunca é desviado para a Cloud API (que recusaria as mensagens sem template).
    const usesQr = whatsappProviderFromEnv() ? (await client.whatsappSession.findUnique({ where: { tenantId }, select: { desired: true } }))?.desired === 'CONNECTED' : false;
    const provider = usesQr ? null : whatsappProviderFromEnv();
    if (usesQr) channel = 'qr';
    if (provider) {
      channel = 'cloud';
      const result = await processWhatsappOutbox(client, provider, 50, { tenantIds: [tenantId] });
      sent += result.sent; failed += result.failed;
    } else if (manager) {
      await manager.expireStaleOutbox(tenantId, 50).catch(() => 0);
    }
  }
  const pending = await client.whatsappMessage.count({ where: { tenantId, status: MessageStatus.QUEUED } });
  return { sent, failed, pending, channel };
}
