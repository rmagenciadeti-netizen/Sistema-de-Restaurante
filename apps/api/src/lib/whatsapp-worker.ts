import { MessageStatus, PrismaClient } from '@prisma/client';
import { syncCampaignEventStatus } from './wa-comunicacao';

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
export async function processWhatsappOutbox(client: PrismaClient, provider: WhatsappProvider | null, limit = 20, options: { excludeTenantIds?: string[] } = {}) {
  if (!provider) return { sent: 0, failed: 0, skipped: true as const };
  const batch = await client.whatsappMessage.findMany({ where: { status: MessageStatus.QUEUED, toPhone: { not: 'redacted' }, ...(options.excludeTenantIds?.length ? { tenantId: { notIn: options.excludeTenantIds } } : {}) }, orderBy: { createdAt: 'asc' }, take: limit });
  let sent = 0; let failed = 0;
  for (const message of batch) {
    try {
      const { providerRef } = await provider.send({ id: message.id, tenantId: message.tenantId, toPhone: message.toPhone, template: message.template, payload: message.payload });
      await client.whatsappMessage.update({ where: { id: message.id }, data: { status: MessageStatus.SENT, providerRef, sentAt: new Date() } });
      await syncConversationMessage(client, message, { status: 'SENT', externalId: providerRef });
      await syncCampaignEventStatus(client, message, 'SENT');
      sent++;
    } catch (error) {
      failed++;
      const reason = (error instanceof Error ? error.message : 'SEND_FAILED').slice(0, 500);
      await client.whatsappMessage.update({ where: { id: message.id }, data: { status: MessageStatus.FAILED, error: reason } });
      await syncConversationMessage(client, message, { status: 'FAILED', error: reason.slice(0, 300) });
      await syncCampaignEventStatus(client, message, 'FAILED', reason);
    }
  }
  return { sent, failed, skipped: false as const };
}
