import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { CASH_ROLES, MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { can } from '../lib/access/can';
import { loadSettings } from '../lib/settings';
import { MANAGER_STALE_MS } from '../lib/whatsapp-sessions';
import { aiSource, currentAiProvider } from '../lib/ai-provider';
import { AGENT_MODULE, llmCalls } from '../lib/ai/usage';
import { agentGate, loadMemory, simulateAgentTurn, simulationSessionSchema } from '../lib/whatsapp-agent';
import { telemetrySnapshot } from '../lib/whatsapp-agent/telemetry';
import { AUTO_MESSAGES, autoMessageDef } from '../lib/whatsapp-messages';
import { loadBotEnv } from '../lib/whatsapp-bot';
import { botStateSchema, respond } from '../lib/whatsapp-router';
import { moduleDenied } from '../lib/licensing';
import { whatsappMonitor } from '../lib/whatsapp-monitor';

export const whatsappRoutes = Router();
whatsappRoutes.use(requireAuth, requireTenant, requireRoles(...CASH_ROLES));
// This endpoint creates an auditable outbox item. A configured official provider and worker are required to send messages.
whatsappRoutes.post('/outbox', async (req, res, next) => {
  try { const input = z.object({ toPhone: z.string().min(8).max(30), template: z.string().min(1).max(100), orderId: z.string().uuid().optional(), payload: z.record(z.string(), z.unknown()).optional() }).safeParse(req.body); if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() }); const tenantId = req.auth!.tenantId!; if (input.data.orderId && !await prisma.order.findFirst({ where: { id: input.data.orderId, tenantId, ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}) } })) return res.status(404).json({ message: 'Order not found' });
    // express.json has already restricted nested payload values to JSON.
    const payload = input.data.payload as Prisma.InputJsonObject | undefined;
    const message = await prisma.whatsappMessage.create({ data: { ...input.data, payload, tenantId, status: 'QUEUED' } }); return res.status(202).json({ message, delivery: 'QUEUED_NOT_SENT', note: 'Configure um provedor oficial e worker para realizar o envio.' }); }
  catch (error) { return next(error); }
});
whatsappRoutes.get('/outbox', async (req, res, next) => {
  try { const items = await prisma.whatsappMessage.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: { createdAt: 'desc' }, take: 100 }); return res.json({ items, total: items.length }); }
  catch (error) { return next(error); }
});
whatsappRoutes.post('/outbox/:id/retry', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    // A manual "send again" is a new attempt with a new WhatsApp id (the old one may have been refused); automatic retries keep theirs.
    const updated = await prisma.whatsappMessage.updateMany({ where: { id: req.params.id, tenantId, status: 'FAILED', toPhone: { not: 'redacted' } }, data: { status: 'QUEUED', error: null, attempts: 0, nextAttemptAt: null, providerRef: null, createdAt: new Date() } });
    if (updated.count !== 1) return res.status(409).json({ message: 'Only failed messages can be retried' });
    // The conversation message that follows this outbox item goes back to "sending" with it.
    const item = await prisma.whatsappMessage.findFirst({ where: { id: req.params.id, tenantId }, select: { payload: true } });
    const payload = item?.payload && typeof item.payload === 'object' ? item.payload as Record<string, unknown> : {};
    if (typeof payload.chatMessageId === 'string') await prisma.whatsappChatMessage.updateMany({ where: { id: payload.chatMessageId, tenantId, status: 'FAILED' }, data: { status: 'QUEUED', error: null, attempts: 0 } });
    return res.status(204).end();
  } catch (error) { return next(error); }
});


// ---------------------------------------------------------------------------------------------------------------------
// WhatsApp Web (QR) session, conversations, automatic messages, knowledge base and bot simulator.
// The session itself lives in the session manager process (lib/whatsapp-sessions.ts); these routes only coordinate through the DB.
// ---------------------------------------------------------------------------------------------------------------------
const manage = requireRoles(...MANAGEMENT_ROLES);
// A number is only reported as connected while something is really looking after it: the session manager answers and its own heartbeat for this number is recent.
const SESSION_HEARTBEAT_STALE_MS = 120_000;
const sessionView = async (tenantId: string) => {
  const [row, manager] = await Promise.all([
    prisma.whatsappSession.upsert({ where: { tenantId }, create: { tenantId }, update: {} }),
    prisma.whatsappManager.findUnique({ where: { id: 'default' } }),
  ]);
  const managerOnline = Boolean(manager && Date.now() - manager.heartbeatAt.getTime() < MANAGER_STALE_MS);
  const looked = Boolean(row.heartbeatAt && Date.now() - row.heartbeatAt.getTime() < SESSION_HEARTBEAT_STALE_MS);
  return {
    status: row.status === 'CONNECTED' && !(managerOnline && looked) ? 'CONNECTING' : row.status, desired: row.desired === 'CONNECTED' || row.desired === 'RENEW' ? 'CONNECTED' : 'DISCONNECTED', qr: row.status === 'QR_READY' ? row.qr : null, phone: row.phone, pushName: row.pushName,
    lastError: row.lastError, connectedAt: row.connectedAt, managerOnline,
    // What the number has really done, not just whether it is "connected": the last sign of life from WhatsApp, the last customer message received, the last message sent.
    lastEventAt: row.lastEventAt, lastInboundAt: row.lastInboundAt, lastOutboundAt: row.lastOutboundAt,
    cloudConfigured: Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID), aiConfigured: currentAiProvider() !== null,
  };
};
// Opening the connection screen marks the session as "being watched" (the manager then keeps renewing expired QR Codes). With ?autoConnect=1 and a number
// that was never paired, a manager/admin also starts the connection by itself, so the QR Code appears without pressing anything.
whatsappRoutes.get('/session', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const current = await prisma.whatsappSession.upsert({ where: { tenantId }, create: { tenantId }, update: { viewedAt: new Date() } });
    const canManage = can(req, 'whatsapp.connection:manage');
    if (req.query.autoConnect === '1' && canManage && !current.phone && current.desired !== 'CONNECTED' && current.desired !== 'RENEW') {
      await prisma.whatsappSession.update({ where: { tenantId }, data: { desired: 'CONNECTED', status: 'CONNECTING', qr: null, lastError: null, viewedAt: new Date() } });
      await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'WHATSAPP_SESSION_CONNECT', entityType: 'WhatsappSession', entityId: tenantId, metadata: { auto: true } } });
    }
    return res.json(await sessionView(tenantId));
  } catch (error) { return next(error); }
});
// "Renovar": restarts the connection (a fresh QR Code when the number is not paired). Works while connecting, waiting for the scan or after an error.
whatsappRoutes.post('/session/renew', manage, async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    await prisma.whatsappSession.upsert({ where: { tenantId }, create: { tenantId, desired: 'RENEW', status: 'CONNECTING' }, update: { desired: 'RENEW', status: 'CONNECTING', qr: null, lastError: null, viewedAt: new Date() } });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'WHATSAPP_SESSION_RENEW', entityType: 'WhatsappSession', entityId: tenantId } });
    return res.status(202).json(await sessionView(tenantId));
  } catch (error) { return next(error); }
});
whatsappRoutes.post('/session/connect', manage, async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const current = await prisma.whatsappSession.findUnique({ where: { tenantId } });
    if (current?.status === 'CONNECTED' && current.desired === 'CONNECTED') return res.status(202).json(await sessionView(tenantId));
    await prisma.whatsappSession.upsert({ where: { tenantId }, create: { tenantId, desired: 'CONNECTED', status: 'CONNECTING' }, update: { desired: 'CONNECTED', status: 'CONNECTING', qr: null, lastError: null } });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'WHATSAPP_SESSION_CONNECT', entityType: 'WhatsappSession', entityId: tenantId } });
    return res.status(202).json(await sessionView(tenantId));
  } catch (error) { return next(error); }
});
whatsappRoutes.post('/session/disconnect', manage, async (req, res, next) => {
  try {
    const parsed = z.object({ logout: z.boolean().default(false) }).safeParse(req.body ?? {}); if (!parsed.success) return res.status(400).json({ message: 'Validation failed' });
    const tenantId = req.auth!.tenantId!;
    await prisma.whatsappSession.upsert({ where: { tenantId }, create: { tenantId }, update: { desired: parsed.data.logout ? 'LOGOUT' : 'DISCONNECTED', ...(parsed.data.logout ? {} : { qr: null }) } });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: parsed.data.logout ? 'WHATSAPP_SESSION_LOGOUT' : 'WHATSAPP_SESSION_DISCONNECT', entityType: 'WhatsappSession', entityId: tenantId } });
    return res.status(202).json(await sessionView(tenantId));
  } catch (error) { return next(error); }
});

whatsappRoutes.get('/stats', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!; const today = new Date(new Date().setHours(0, 0, 0, 0));
    const [conversations, inboundToday, botRepliesToday, handoffOpen, unanswered, outboundQueued] = await Promise.all([
      prisma.whatsappConversation.count({ where: { tenantId } }),
      prisma.whatsappChatMessage.count({ where: { tenantId, direction: 'IN', createdAt: { gte: today } } }),
      prisma.whatsappChatMessage.count({ where: { tenantId, source: 'BOT', createdAt: { gte: today } } }),
      prisma.whatsappConversation.count({ where: { tenantId, handoff: true, OR: [{ handoffUntil: null }, { handoffUntil: { gt: new Date() } }] } }),
      prisma.whatsappUnanswered.count({ where: { tenantId } }),
      prisma.whatsappMessage.count({ where: { tenantId, status: 'QUEUED' } }),
    ]);
    return res.json({ conversations, inboundToday, botRepliesToday, handoffOpen, unanswered, outboundQueued, monitor: await whatsappMonitor(prisma, tenantId) });
  } catch (error) { return next(error); }
});

whatsappRoutes.get('/conversations', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : ''; const filter = req.query.filter;
    const tenantId = req.auth!.tenantId!;
    const where: Prisma.WhatsappConversationWhereInput = {
      tenantId,
      ...(filter === 'handoff' ? { handoff: true } : {}), ...(filter === 'unread' ? { unread: { gt: 0 } } : {}),
      ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q.replace(/\D/g, '') || '§' } }] } : {}),
    };
    const rows = await prisma.whatsappConversation.findMany({ where, orderBy: { lastMessageAt: 'desc' }, take: 100, include: { messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { body: true } } } });
    const now = new Date();
    return res.json({ items: rows.map(row => ({ id: row.id, phone: row.phone, name: row.name, lastMessageAt: row.lastMessageAt, lastMessage: row.messages[0]?.body ?? null, unread: row.unread, handoff: row.handoff && (!row.handoffUntil || row.handoffUntil > now), optOut: row.optOut })), total: rows.length });
  } catch (error) { return next(error); }
});
whatsappRoutes.get('/conversations/:id/messages', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const conversation = await prisma.whatsappConversation.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true } });
    if (!conversation) return res.status(404).json({ message: 'Conversation not found' });
    const rows = await prisma.whatsappChatMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, direction: true, source: true, body: true, createdAt: true, status: true, error: true } });
    await prisma.whatsappConversation.update({ where: { id: conversation.id }, data: { unread: 0 } });
    return res.json({ items: rows.reverse().map(chatMessageView), total: rows.length });
  } catch (error) { return next(error); }
});
// What the panel shows for a message. Messages the customer sent have no delivery status; messages saved before statuses existed were sent.
const chatMessageView = (row: { id: string; direction: string; source: string; body: string; createdAt: Date; status: string | null; error: string | null }) => ({
  id: row.id, direction: row.direction, source: row.source, body: row.body, createdAt: row.createdAt,
  status: row.direction === 'OUT' ? row.status ?? 'SENT' : null, error: row.status === 'FAILED' ? row.error : null,
});
whatsappRoutes.post('/conversations/:id/messages', async (req, res, next) => {
  try {
    const parsed = z.object({ text: z.string().trim().min(1).max(1000) }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const conversation = await prisma.whatsappConversation.findFirst({ where: { id: req.params.id, tenantId } });
    if (!conversation) return res.status(404).json({ message: 'Conversation not found' });
    // A customer who keeps the number private (a "LID" address) has no phone to show, but the conversation knows the exact WhatsApp address to answer at.
    const phone = conversation.phone ?? (conversation.jid.endsWith('@s.whatsapp.net') ? conversation.jid.split('@')[0] : null);
    if (!phone && !conversation.jid.endsWith('@lid')) return res.status(409).json({ message: 'Este contato não tem número de telefone identificado' });
    const settings = await loadSettings(prisma, tenantId);
    // The message exists in the conversation from this moment ("enviando…") and follows the outbox item: sent, delivered, read — or failed, with the reason.
    const created = await prisma.$transaction(async tx => {
      const chat = await tx.whatsappChatMessage.create({ data: { tenantId, conversationId: conversation.id, direction: 'OUT', source: 'STAFF', body: parsed.data.text, status: 'QUEUED' } });
      await tx.whatsappMessage.create({ data: { tenantId, toPhone: phone ?? conversation.jid.split('@')[0], template: 'free_text', payload: { text: parsed.data.text, chatMessageId: chat.id, jid: conversation.jid }, status: 'QUEUED' } });
      await tx.whatsappConversation.update({ where: { id: conversation.id }, data: { handoff: true, handoffUntil: new Date(Date.now() + settings.whatsapp.handoffMinutes * 60_000), lastMessageAt: chat.createdAt } });
      return chat;
    });
    return res.status(202).json({ queued: true, message: chatMessageView(created) });
  } catch (error) { return next(error); }
});
// "Tentar de novo" on a message that failed: it goes back to the queue and the same bubble follows the new attempt.
whatsappRoutes.post('/conversations/:id/messages/:messageId/retry', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const message = await prisma.whatsappChatMessage.findFirst({ where: { id: req.params.messageId, conversationId: req.params.id, tenantId, direction: 'OUT', status: 'FAILED' }, include: { conversation: { select: { jid: true, phone: true } } } });
    if (!message) return res.status(409).json({ message: 'Only a message that failed to send can be sent again' });
    const { phone, jid } = message.conversation;
    const toPhone = phone ?? jid.split('@')[0];
    await prisma.$transaction(async tx => {
      await tx.whatsappChatMessage.update({ where: { id: message.id }, data: { status: 'QUEUED', error: null, attempts: 0 } });
      const outbox = await tx.whatsappMessage.findFirst({ where: { tenantId, template: 'free_text', payload: { path: ['chatMessageId'], equals: message.id } }, orderBy: { createdAt: 'desc' } });
      if (outbox) await tx.whatsappMessage.update({ where: { id: outbox.id }, data: { status: 'QUEUED', error: null, attempts: 0, nextAttemptAt: null, providerRef: null, createdAt: new Date() } });
      else await tx.whatsappMessage.create({ data: { tenantId, toPhone, template: 'free_text', payload: { text: message.body, chatMessageId: message.id, jid }, status: 'QUEUED' } });
    });
    return res.status(202).json({ queued: true });
  } catch (error) { return next(error); }
});
whatsappRoutes.patch('/conversations/:id', async (req, res, next) => {
  try {
    const parsed = z.object({ handoff: z.boolean().optional(), optOut: z.boolean().optional() }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed' });
    const tenantId = req.auth!.tenantId!;
    const settings = await loadSettings(prisma, tenantId);
    const updated = await prisma.whatsappConversation.updateMany({ where: { id: req.params.id, tenantId }, data: { ...(parsed.data.handoff === undefined ? {} : parsed.data.handoff ? { handoff: true, handoffUntil: new Date(Date.now() + settings.whatsapp.handoffMinutes * 60_000) } : { handoff: false, handoffUntil: null, stateData: Prisma.JsonNull }), ...(parsed.data.optOut === undefined ? {} : { optOut: parsed.data.optOut }) } });
    if (updated.count !== 1) return res.status(404).json({ message: 'Conversation not found' });
    const row = await prisma.whatsappConversation.findUniqueOrThrow({ where: { id: req.params.id } });
    return res.json({ id: row.id, phone: row.phone, name: row.name, lastMessageAt: row.lastMessageAt, unread: row.unread, handoff: row.handoff, optOut: row.optOut });
  } catch (error) { return next(error); }
});

const autoView = (def: typeof AUTO_MESSAGES[number], row?: { enabled: boolean; body: string } | null) => ({ key: def.key, title: def.title, description: def.description, enabled: row ? row.enabled : def.defaultEnabled, body: row?.body ?? def.defaultBody, defaultBody: def.defaultBody, variables: def.variables });
whatsappRoutes.get('/auto-messages', async (req, res, next) => {
  try {
    const rows = await prisma.whatsappAutoMessage.findMany({ where: { tenantId: req.auth!.tenantId! } });
    const byKey = new Map(rows.map(row => [row.key, row]));
    return res.json({ items: AUTO_MESSAGES.map(def => autoView(def, byKey.get(def.key))), total: AUTO_MESSAGES.length });
  } catch (error) { return next(error); }
});
whatsappRoutes.put('/auto-messages/:key', manage, async (req, res, next) => {
  try {
    const def = autoMessageDef(req.params.key); if (!def) return res.status(404).json({ message: 'Unknown message' });
    const parsed = z.object({ enabled: z.boolean(), body: z.string().trim().min(1).max(1000) }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const unknown = [...parsed.data.body.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)].map(match => match[1]).filter(name => !def.variables.includes(name));
    if (unknown.length) return res.status(400).json({ message: `Variáveis desconhecidas: ${[...new Set(unknown)].join(', ')}` });
    const tenantId = req.auth!.tenantId!;
    const row = await prisma.whatsappAutoMessage.upsert({ where: { tenantId_key: { tenantId, key: def.key } }, create: { tenantId, key: def.key, ...parsed.data }, update: parsed.data });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'WHATSAPP_AUTO_MESSAGE_UPDATED', entityType: 'WhatsappAutoMessage', entityId: def.key, metadata: { enabled: parsed.data.enabled } } });
    return res.json(autoView(def, row));
  } catch (error) { return next(error); }
});
whatsappRoutes.post('/auto-messages/:key/reset', manage, async (req, res, next) => {
  try {
    const def = autoMessageDef(req.params.key); if (!def) return res.status(404).json({ message: 'Unknown message' });
    await prisma.whatsappAutoMessage.deleteMany({ where: { tenantId: req.auth!.tenantId!, key: def.key } });
    return res.json(autoView(def));
  } catch (error) { return next(error); }
});

const knowledgeSchema = z.object({ title: z.string().trim().min(2).max(100), keywords: z.array(z.string().trim().min(1).max(40)).min(1).max(20), answer: z.string().trim().min(1).max(1500), active: z.boolean().optional() });
whatsappRoutes.get('/knowledge', async (req, res, next) => {
  try { const items = await prisma.whatsappKnowledge.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: { createdAt: 'desc' }, take: 300 }); return res.json({ items, total: items.length }); } catch (error) { return next(error); }
});
whatsappRoutes.post('/knowledge', manage, async (req, res, next) => {
  try {
    const parsed = knowledgeSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    if (await prisma.whatsappKnowledge.count({ where: { tenantId } }) >= 300) return res.status(409).json({ message: 'Limite de 300 respostas atingido' });
    return res.status(201).json(await prisma.whatsappKnowledge.create({ data: { ...parsed.data, tenantId } }));
  } catch (error) { return next(error); }
});
whatsappRoutes.patch('/knowledge/:id', manage, async (req, res, next) => {
  try {
    const parsed = knowledgeSchema.partial().safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const updated = await prisma.whatsappKnowledge.updateMany({ where: { id: req.params.id, tenantId: req.auth!.tenantId! }, data: parsed.data });
    if (updated.count !== 1) return res.status(404).json({ message: 'Knowledge entry not found' });
    return res.json(await prisma.whatsappKnowledge.findUniqueOrThrow({ where: { id: req.params.id } }));
  } catch (error) { return next(error); }
});
whatsappRoutes.delete('/knowledge/:id', manage, async (req, res, next) => {
  try { const removed = await prisma.whatsappKnowledge.deleteMany({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } }); return removed.count === 1 ? res.status(204).end() : res.status(404).json({ message: 'Knowledge entry not found' }); } catch (error) { return next(error); }
});
whatsappRoutes.get('/unanswered', async (req, res, next) => {
  try { const items = await prisma.whatsappUnanswered.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: [{ count: 'desc' }, { lastAskedAt: 'desc' }], take: 100 }); return res.json({ items, total: items.length }); } catch (error) { return next(error); }
});
whatsappRoutes.delete('/unanswered/:id', manage, async (req, res, next) => {
  try { const removed = await prisma.whatsappUnanswered.deleteMany({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } }); return removed.count === 1 ? res.status(204).end() : res.status(404).json({ message: 'Not found' }); } catch (error) { return next(error); }
});

// Runs the real bot logic against real tenant data without sending anything or writing state (reservations are not created).
whatsappRoutes.post('/bot/simulate', async (req, res, next) => {
  try {
    const parsed = z.object({ text: z.string().trim().min(1).max(1000), state: botStateSchema.optional() }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const env = await loadBotEnv(prisma, tenantId);
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { name: true } });
    const result = await respond(prisma, env, { text: parsed.data.text, phone: null, name: user?.name ?? 'Cliente', state: parsed.data.state ?? null, greetDue: !parsed.data.state && /^(oi|ola|olá|bom dia|boa tarde|boa noite)\b/i.test(parsed.data.text) }, { dryRun: true });
    return res.json({ replies: result.replies, state: result.state, intent: result.intent, intents: result.intents, handoff: result.handoff });
  } catch (error) { return next(error); }
});

// ---------------------------------------------------------------------------------------------------------------------
// AI attendant: status, simulator (real data, nothing written), what it did, and what it remembers about a customer.
// ---------------------------------------------------------------------------------------------------------------------
whatsappRoutes.get('/agent/status', async (req, res, next) => {
  try {
    const denied = moduleDenied('wa-seller', req.auth); if (denied) return res.status(403).json({ message: denied });
    const tenantId = req.auth!.tenantId!;
    const env = await loadBotEnv(prisma, tenantId);
    const gate = await agentGate(env);
    const source = aiSource(); const today = new Date(new Date().setHours(0, 0, 0, 0));
    const [calls, operationsToday, handoffOpen] = await Promise.all([
      llmCalls(tenantId, { module: AGENT_MODULE }),
      prisma.whatsappAgentAction.count({ where: { tenantId, kind: 'WRITE', ok: true, createdAt: { gte: today } } }),
      prisma.whatsappConversation.count({ where: { tenantId, handoff: true, OR: [{ handoffUntil: null }, { handoffUntil: { gt: new Date() } }] } }),
    ]);
    const ai = env.settings.ai;
    return res.json({
      enabled: env.settings.whatsapp.agent.enabled, botEnabled: env.settings.whatsapp.botEnabled, available: gate.available, reason: gate.available ? null : gate.reason,
      provider: source.provider, model: source.model, providerConfigured: source.source !== 'none', toolCalling: Boolean(currentAiProvider()?.chat), consent: ai.externalConsent, externalEnabled: ai.externalEnabled,
      usage: { callsToday: calls, dailyLimit: ai.limits.llmCallsWhatsappDay }, operationsToday, handoffOpen,
      mode: gate.available && env.settings.whatsapp.botEnabled ? 'AI' : env.settings.whatsapp.botEnabled ? 'CLASSIC' : 'OFF',
      // Structured counters/durations of this process (intent, tools, fallback, handoff, orders) — no customer content.
      telemetry: telemetrySnapshot(),
    });
  } catch (error) { return next(error); }
});

whatsappRoutes.post('/agent/simulate', async (req, res, next) => {
  try {
    const denied = moduleDenied('wa-seller', req.auth); if (denied) return res.status(403).json({ message: denied });
    const parsed = z.object({ text: z.string().trim().min(1).max(1000), session: simulationSessionSchema.optional(), phone: z.string().max(20).optional() }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const env = await loadBotEnv(prisma, tenantId);
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { name: true } });
    const phone = parsed.data.phone?.replace(/\D/g, '') || null;
    return res.json(await simulateAgentTurn(prisma, env, { text: parsed.data.text, session: parsed.data.session, phone: phone && phone.length >= 8 ? phone : null, name: user?.name ?? 'Cliente' }));
  } catch (error) { return next(error); }
});

whatsappRoutes.get('/agent/actions', async (req, res, next) => {
  try {
    const denied = moduleDenied('wa-seller', req.auth); if (denied) return res.status(403).json({ message: denied });
    const tenantId = req.auth!.tenantId!;
    const only = req.query.kind === 'ALL' ? {} : { kind: 'WRITE' };
    const conversationId = typeof req.query.conversationId === 'string' ? req.query.conversationId : undefined;
    const rows = await prisma.whatsappAgentAction.findMany({ where: { tenantId, ...only, ...(conversationId ? { conversationId } : {}) }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, tool: true, kind: true, ok: true, summary: true, createdAt: true, durationMs: true, conversation: { select: { id: true, name: true, phone: true } } } });
    return res.json({ items: rows.map(row => ({ id: row.id, tool: row.tool, kind: row.kind, ok: row.ok, summary: row.summary, at: row.createdAt, durationMs: row.durationMs, conversationId: row.conversation.id, customer: row.conversation.name ?? row.conversation.phone })), total: rows.length });
  } catch (error) { return next(error); }
});

whatsappRoutes.get('/conversations/:id/agent', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const conversation = await prisma.whatsappConversation.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true, agentMemory: true } });
    if (!conversation) return res.status(404).json({ message: 'Conversation not found' });
    const memory = loadMemory(conversation.agentMemory);
    const actions = await prisma.whatsappAgentAction.findMany({ where: { tenantId, conversationId: conversation.id, kind: { not: 'READ' } }, orderBy: { createdAt: 'desc' }, take: 15, select: { id: true, tool: true, kind: true, ok: true, summary: true, createdAt: true } });
    return res.json({
      profile: { name: memory.profile.name ?? null, addresses: memory.profile.addresses, preferences: memory.profile.preferences }, facts: memory.facts,
      reservation: memory.reservation, order: { items: memory.order.items.map(item => ({ name: item.name, quantity: item.quantity, options: item.optionNames })), fulfillment: memory.order.fulfillment ?? null, lastOrderNumber: memory.order.lastOrderNumber ?? null },
      delivery: memory.delivery, payment: memory.payment, pending: memory.pending.map(item => ({ action: item.action, summary: item.summary, expiresAt: item.expiresAt })), handoff: memory.support.handoff ?? null, summary: memory.summary ?? null, turns: memory.turns, actions,
    });
  } catch (error) { return next(error); }
});

whatsappRoutes.post('/conversations/:id/agent/reset', manage, async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const updated = await prisma.whatsappConversation.updateMany({ where: { id: req.params.id, tenantId }, data: { agentMemory: Prisma.JsonNull } });
    if (updated.count !== 1) return res.status(404).json({ message: 'Conversation not found' });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'WHATSAPP_AGENT_MEMORY_RESET', entityType: 'WhatsappConversation', entityId: req.params.id } });
    return res.status(204).end();
  } catch (error) { return next(error); }
});
