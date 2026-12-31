import type { PrismaClient } from '@prisma/client';
import { describeDeliveryError } from './delivery-errors';
import { MANAGER_STALE_MS } from './whatsapp-sessions';

// Painel de monitoramento: só o que o banco realmente registrou. Nada é estimado nem preenchido quando não há dado.
const DAY_MS = 24 * 3_600_000;
export const STUCK_AFTER_MS = 2 * 60_000;
export const CONNECTION_EVENTS = ['WHATSAPP_CONNECTION_OPENED', 'WHATSAPP_CONNECTION_CLOSED'];

export async function whatsappMonitor(db: PrismaClient, tenantId: string, now = new Date()) {
  const since = new Date(now.getTime() - DAY_MS);
  const stuckBefore = new Date(now.getTime() - STUCK_AFTER_MS);
  const [session, manager, byStatus, oldestQueued, stuckReplies, unhandled, failedOutbox, failedChat, recent, events] = await Promise.all([
    db.whatsappSession.findUnique({ where: { tenantId }, select: { status: true, lastError: true, lastEventAt: true, lastInboundAt: true, lastOutboundAt: true } }),
    db.whatsappManager.findUnique({ where: { id: 'default' }, select: { heartbeatAt: true } }),
    db.whatsappMessage.groupBy({ by: ['status'], where: { tenantId, createdAt: { gte: since } }, _count: { _all: true } }),
    db.whatsappMessage.findFirst({ where: { tenantId, status: 'QUEUED' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    db.whatsappChatMessage.count({ where: { tenantId, direction: 'OUT', status: 'QUEUED', createdAt: { gte: since, lt: stuckBefore } } }),
    db.whatsappChatMessage.count({ where: { tenantId, direction: 'IN', processedAt: null, createdAt: { gte: since, lt: stuckBefore } } }),
    db.whatsappMessage.findMany({ where: { tenantId, status: 'FAILED', createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 200, select: { errorCode: true, error: true } }),
    db.whatsappChatMessage.findMany({ where: { tenantId, direction: 'OUT', status: 'FAILED', createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 200, select: { error: true } }),
    db.whatsappChatMessage.findMany({ where: { tenantId, createdAt: { gte: since }, OR: [{ direction: 'IN' }, { source: 'BOT' }] }, orderBy: { createdAt: 'desc' }, take: 400, select: { conversationId: true, direction: true, createdAt: true } }),
    db.auditLog.findMany({ where: { tenantId, action: { in: CONNECTION_EVENTS } }, orderBy: { createdAt: 'desc' }, take: 20, select: { action: true, createdAt: true, metadata: true } }),
  ]);

  // Tempo entre a chegada da mensagem do cliente e a primeira resposta do robô gravada para ela.
  const waiting = new Map<string, number>();
  const times: number[] = [];
  for (const message of recent.reverse()) {
    const at = message.createdAt.getTime();
    if (message.direction === 'IN') { if (!waiting.has(message.conversationId)) waiting.set(message.conversationId, at); continue; }
    const asked = waiting.get(message.conversationId);
    if (asked !== undefined) { times.push(at - asked); waiting.delete(message.conversationId); }
  }

  const reasons = new Map<string, number>();
  for (const failure of failedOutbox) { const text = describeDeliveryError(failure.errorCode ?? failure.error).message; reasons.set(text, (reasons.get(text) ?? 0) + 1); }
  for (const failure of failedChat) { const text = failure.error?.slice(0, 200) || describeDeliveryError(null).message; reasons.set(text, (reasons.get(text) ?? 0) + 1); }

  const count = (status: string) => byStatus.find(row => row.status === status)?._count._all ?? 0;
  const workerOnline = Boolean(manager && now.getTime() - manager.heartbeatAt.getTime() < MANAGER_STALE_MS);
  const connected = session?.status === 'CONNECTED' && workerOnline;
  const oldestQueuedSeconds = oldestQueued ? Math.round((now.getTime() - oldestQueued.createdAt.getTime()) / 1000) : null;
  const alerts: string[] = [];
  if (!workerOnline) alerts.push('O serviço que mantém o WhatsApp não está respondendo.');
  if (connected && oldestQueuedSeconds !== null && oldestQueuedSeconds * 1000 > STUCK_AFTER_MS) alerts.push('Conectado, mas há mensagens paradas na fila de envio.');
  if (connected && stuckReplies > 0) alerts.push('Conectado, mas há respostas de conversa que não saíram.');
  if (unhandled > 0) alerts.push('Há mensagens de clientes recebidas e ainda não processadas.');

  return {
    connection: session?.status ?? 'DISCONNECTED',
    workerOnline,
    workerHeartbeatAt: manager?.heartbeatAt ?? null,
    lastEventAt: session?.lastEventAt ?? null,
    lastInboundAt: session?.lastInboundAt ?? null,
    lastOutboundAt: session?.lastOutboundAt ?? null,
    last24h: { pending: count('QUEUED'), sent: count('SENT'), failed: count('FAILED') + failedChat.length },
    oldestQueuedSeconds,
    stuckReplies,
    unhandledInbound: unhandled,
    averageResponseMs: times.length ? Math.round(times.reduce((sum, value) => sum + value, 0) / times.length) : null,
    responsesMeasured: times.length,
    failures: [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([reason, total]) => ({ reason, total })),
    connectionHistory: events.map(event => ({ type: event.action === 'WHATSAPP_CONNECTION_OPENED' ? 'OPENED' as const : 'CLOSED' as const, at: event.createdAt, code: (event.metadata as { code?: number | null } | null)?.code ?? null })),
    alerts,
  };
}
