import { MessageStatus, PrismaClient } from '@prisma/client';
import { automaticRetryAllowed, classifyDeliveryError, describeDeliveryError, type DeliveryErrorCode, type DeliveryErrorInfo } from './delivery-errors';
import { syncCampaignEventStatus } from './wa-comunicacao';

export const MAX_OUTBOX_ATTEMPTS = 5;
export const OUTBOX_BACKOFF_SECONDS = [5, 20, 60, 180];
const DISCONNECTED_RETRY_SECONDS = 15;

export type OutboxMessageState = {
  id: string;
  status?: string;
  tenantId: string;
  payload: unknown;
  dedupKey?: string | null;
  attempts?: number;
  cycleAttempts?: number;
  errorCode?: string | null;
  error?: string | null;
  recoveredAt?: Date | null;
};

export type OutboxFailureResult = {
  status: 'QUEUED' | 'FAILED';
  errorCode: DeliveryErrorCode;
  info: DeliveryErrorInfo;
  attempts: number;
  cycleAttempts: number;
  nextAttemptAt: Date | null;
};

export function outboxBackoffMs(cycleAttempts: number): number {
  const index = Math.max(0, Math.min(cycleAttempts - 1, OUTBOX_BACKOFF_SECONDS.length - 1));
  return OUTBOX_BACKOFF_SECONDS[index] * 1000;
}

function payloadOf(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
}

async function failLinkedChat(client: PrismaClient, message: OutboxMessageState, error: string) {
  const chatId = payloadOf(message.payload).chatMessageId;
  if (typeof chatId !== 'string') return;
  await client.whatsappChatMessage.updateMany({ where: { id: chatId, tenantId: message.tenantId, status: 'QUEUED' }, data: { status: 'FAILED', error: error.slice(0, 300) } }).catch(() => undefined);
}

// Records one failed attempt. Temporary failures stay QUEUED with a controlled backoff until the cycle limit; permanent
// failures (invalid number, opt-out, disabled, auth lost…) go straight to FAILED so they are not retried forever. A
// disconnected session does not consume the retry cycle: the message waits for the connection to come back.
export async function recordOutboxFailure(client: PrismaClient, message: OutboxMessageState, rawReason: string, now = new Date()): Promise<OutboxFailureResult> {
  const reason = (rawReason || 'SEND_FAILED').slice(0, 300);
  const errorCode = classifyDeliveryError(reason);
  const info = describeDeliveryError(errorCode);
  const attempts = (message.attempts ?? 0) + 1;

  if (errorCode === 'DISCONNECTED') {
    const nextAttemptAt = new Date(now.getTime() + DISCONNECTED_RETRY_SECONDS * 1000);
    await client.whatsappMessage.update({ where: { id: message.id }, data: { status: MessageStatus.QUEUED, attempts, error: reason, errorCode, lastAttemptAt: now, nextAttemptAt } });
    return { status: 'QUEUED', errorCode, info, attempts, cycleAttempts: message.cycleAttempts ?? 0, nextAttemptAt };
  }

  const cycleAttempts = (message.cycleAttempts ?? 0) + 1;
  const retry = automaticRetryAllowed(errorCode) && cycleAttempts < MAX_OUTBOX_ATTEMPTS;
  if (retry) {
    const nextAttemptAt = new Date(now.getTime() + outboxBackoffMs(cycleAttempts));
    await client.whatsappMessage.update({ where: { id: message.id }, data: { status: MessageStatus.QUEUED, attempts, cycleAttempts, error: reason, errorCode, lastAttemptAt: now, nextAttemptAt } });
    return { status: 'QUEUED', errorCode, info, attempts, cycleAttempts, nextAttemptAt };
  }
  // A session that lost authentication needs a reconnect before any retry can work: fail now, keep it recoverable in NÃO ENVIADAS.
  if (errorCode === 'AUTH') {
    await client.whatsappMessage.update({ where: { id: message.id }, data: { status: MessageStatus.FAILED, attempts, cycleAttempts, error: reason, errorCode, lastAttemptAt: now, nextAttemptAt: null } });
    await failLinkedChat(client, message, info.message);
    await syncCampaignEventStatus(client, message, 'FAILED', info.message);
    return { status: 'FAILED', errorCode, info, attempts, cycleAttempts, nextAttemptAt: null };
  }
  await client.whatsappMessage.update({ where: { id: message.id }, data: { status: MessageStatus.FAILED, attempts, cycleAttempts, error: reason, errorCode, lastAttemptAt: now, nextAttemptAt: null } });
  await failLinkedChat(client, message, info.message);
  await syncCampaignEventStatus(client, message, 'FAILED', info.message);
  return { status: 'FAILED', errorCode, info, attempts, cycleAttempts, nextAttemptAt: null };
}

// A confirmed send: clears the pending error, keeps the attempt count as history and marks a message that failed before
// as recovered (so the dashboard can show how many came back after "ENVIAR FILA"/automatic retry).
export async function markOutboxSent(client: PrismaClient, message: OutboxMessageState, providerRef: string, now = new Date()) {
  const wasRecovered = (message.attempts ?? 0) > 0 || Boolean(message.error) || Boolean(message.errorCode);
  const recoveredAt = wasRecovered ? (message.recoveredAt ?? now) : message.recoveredAt ?? null;
  await client.whatsappMessage.update({
    where: { id: message.id },
    data: { status: MessageStatus.SENT, providerRef, sentAt: now, error: null, errorCode: null, nextAttemptAt: null, lastAttemptAt: now, recoveredAt },
  });
}

// Puts a failed (or expired) message back in the queue for a new attempt. The attempt history is kept; cycleAttempts
// restarts and the TTL is measured from `requeuedAt`, so the recovery is not expired the moment it starts.
export async function requeueOutboxMessages(client: PrismaClient, tenantId: string, ids: string[], now = new Date()): Promise<number> {
  if (ids.length === 0) return 0;
  const result = await client.whatsappMessage.updateMany({
    where: { tenantId, id: { in: ids }, status: MessageStatus.FAILED },
    data: { status: MessageStatus.QUEUED, nextAttemptAt: null, cycleAttempts: 0, requeuedAt: now },
  });
  return result.count;
}

// The campaign tracker follows the outbox: a requeued recipient goes back to "aguardando" so the later SENT/FAILED
// sync is applied again (it only moves events that are still QUEUED).
export async function requeueCampaignEvents(client: PrismaClient, tenantId: string, messageIds: string[]): Promise<number> {
  if (messageIds.length === 0) return 0;
  const result = await client.marketingCampaignEvent.updateMany({
    where: { tenantId, whatsappMessageId: { in: messageIds }, status: 'FAILED' },
    data: { status: 'QUEUED', detail: null },
  });
  return result.count;
}

const SESSION_BACK_CODES = new Set<DeliveryErrorCode>(['DISCONNECTED', 'AUTH', 'TIMEOUT', 'RATE_LIMIT', 'EXPIRED']);

// When the WhatsApp session comes (back) online, failures caused by being offline are put back in the queue and the
// manager/worker sends them without the user clicking anything. Permanent failures stay untouched.
export async function resumeRecoverableOutbox(client: PrismaClient, tenantId: string, now = new Date()): Promise<number> {
  const failed = await client.whatsappMessage.findMany({ where: { tenantId, status: MessageStatus.FAILED }, select: { id: true, errorCode: true, error: true }, take: 1000 });
  const ids = failed.filter(message => {
    const code = classifyDeliveryError(message.errorCode ?? message.error);
    return SESSION_BACK_CODES.has(code);
  }).map(message => message.id);
  if (ids.length === 0) return 0;
  const queued = await requeueOutboxMessages(client, tenantId, ids, now);
  if (queued > 0) await requeueCampaignEvents(client, tenantId, ids).catch(() => undefined);
  return queued;
}
