import { Prisma, PrismaClient } from '@prisma/client';
import { loadSettings } from './settings';
import { tenantAllowsModule } from './licensing';
import { loadBotEnv } from './whatsapp-bot';
import { botStateSchema, respond, type BotState } from './whatsapp-router';
import { agentGate, loadMemory, runConversationTurn } from './whatsapp-agent';
import { runLocalSeller } from './whatsapp-agent/local';
import { track } from './whatsapp-agent/telemetry';
import { normalizeText } from './whatsapp-text';
import { MEDIA_PLACEHOLDER, MEDIA_REPLY, mediaOnlyKind } from './whatsapp-message-parser';

// `sentAt`: when the customer really sent it (WhatsApp's own timestamp). Messages that were waiting while the connection was down arrive late; the history keeps the real time.
export type InboundInput = { tenantId: string; jid: string; phone: string | null; name: string | null; text: string; externalId?: string | null; sentAt?: Date | null };
export type InboundOutcome = { conversationId: string | null; replies: string[]; intent: string; duplicate?: boolean };
// What arrival leaves behind: the stored customer message, ready to be answered later (and in order).
export type StoredInbound = { conversationId: string; rowId: string; createdAt: Date; text: string };

// Legal/compliance commands stay deterministic: they must work even when no AI is available.
const CLASSIC_COMMAND = /^(parar|stop|sair|cancelar mensagens|nao quero receber( mensagens)?)$/;
// A customer who was handed to a person can ask to go back to the virtual assistant (the panel button and the handoff timer also do it).
const BACK_TO_ASSISTANT = /\b(voltar|volta|voltem|retomar|continuar|prefiro|quero|pode ser|passa|passar|chama|chamar|falar)\b.*\b(robo|bot|assistente|atendente virtual|atendimento automatico|virtual)\b|\b(robo|assistente virtual|atendente virtual|atendimento automatico)\b.*\b(voltar|volta|retomar|pode ser)\b|^(voltar|volta|retomar)( pro| para)?( robo| bot)?$/;
// Messages per customer per 10 minutes the attendant will answer; beyond that the conversation is treated as spam and the model is not called.
const AGENT_BURST_LIMIT = 40;
// Messages sent one after the other (people type in pieces) are answered together, once; this is how far apart two pieces may be.
const BURST_WINDOW_MS = 90_000;

export async function recordOutbound(db: Prisma.TransactionClient | PrismaClient, tenantId: string, conversationId: string, body: string, source: 'BOT' | 'STAFF' | 'AUTO', externalId?: string | null) {
  await db.whatsappChatMessage.create({ data: { tenantId, conversationId, direction: 'OUT', source, body: body.slice(0, 4000), externalId: externalId ?? null, status: 'SENT' } });
  await db.whatsappConversation.update({ where: { id: conversationId }, data: { lastMessageAt: new Date() } });
}

// A reply is written BEFORE it is sent (status QUEUED, already carrying the WhatsApp id it will be sent with): whatever happens next — a crash, a lost connection — the reply exists
// and is delivered later instead of vanishing, the panel shows it as "sending", and sending it again after an uncertain failure reuses the id, so it can never be shown twice.
export async function queueOutbound(db: Prisma.TransactionClient | PrismaClient, tenantId: string, conversationId: string, body: string, source: 'BOT' | 'STAFF' | 'AUTO', externalId: string | null): Promise<string> {
  const row = await db.whatsappChatMessage.create({ data: { tenantId, conversationId, direction: 'OUT', source, body: body.slice(0, 4000), externalId, status: 'QUEUED' } });
  await db.whatsappConversation.update({ where: { id: conversationId }, data: { lastMessageAt: row.createdAt } });
  return row.id;
}
// The status helpers below always carry the tenant: a row id that arrived from anywhere else (an outbox payload typed by a user) can never touch another restaurant's message.
export const markOutboundSent = (db: Prisma.TransactionClient | PrismaClient, tenantId: string, id: string, externalId?: string | null) =>
  db.whatsappChatMessage.updateMany({ where: { id, tenantId, status: 'QUEUED' }, data: { status: 'SENT', error: null, ...(externalId ? { externalId } : {}) } });
export const markOutboundFailed = (db: Prisma.TransactionClient | PrismaClient, tenantId: string, id: string, error: string) =>
  db.whatsappChatMessage.updateMany({ where: { id, tenantId, status: 'QUEUED' }, data: { status: 'FAILED', error: error.slice(0, 300) } });
// What the customer's phone reports about a message this system sent: it only ever moves forward (sent → delivered → read).
const BEFORE: Record<'DELIVERED' | 'READ', string[]> = { DELIVERED: ['QUEUED', 'SENT'], READ: ['QUEUED', 'SENT', 'DELIVERED'] };
export const applyDeliveryStatus = async (db: PrismaClient, tenantId: string, externalId: string, status: 'DELIVERED' | 'READ') => {
  const result = await db.whatsappChatMessage.updateMany({ where: { tenantId, direction: 'OUT', externalId, OR: [{ status: { in: BEFORE[status] } }, { status: null }] }, data: { status, error: null } });
  // The provider confirmed receipt: the outbox message of the same send is now "entregue" (never guessed from SENT).
  await db.whatsappMessage.updateMany({ where: { tenantId, providerRef: externalId, status: 'SENT', deliveredAt: null }, data: { deliveredAt: new Date() } }).catch(() => undefined);
  return result;
};
// The customer message has been dealt with: answered, or nothing was due. Until then a restart or an error will bring it back.
export const markInboundProcessed = (db: Prisma.TransactionClient | PrismaClient, tenantId: string, rowId: string) => db.whatsappChatMessage.updateMany({ where: { id: rowId, tenantId, processedAt: null }, data: { processedAt: new Date() } });

export async function findOrCreateConversation(db: PrismaClient | Prisma.TransactionClient, tenantId: string, jid: string, phone: string | null, name: string | null) {
  return db.whatsappConversation.upsert({ where: { tenantId_jid: { tenantId, jid } }, create: { tenantId, jid, phone, name }, update: { ...(name ? { name } : {}), ...(phone ? { phone } : {}) } });
}

// Step 1, the moment the message arrives: keep it. Returns null for an empty message or one that was already received (a re-delivery never gets a second answer).
// Callers must store the messages of one customer one at a time, in the order they arrived.
export async function storeInbound(db: PrismaClient, input: InboundInput): Promise<StoredInbound | null> {
  const text = input.text.trim();
  if (!text) return null;
  const known = input.externalId ? await db.whatsappChatMessage.findFirst({ where: { tenantId: input.tenantId, externalId: input.externalId }, select: { id: true, body: true, direction: true, conversationId: true, createdAt: true } }) : null;
  if (known) {
    // Recorded as unreadable and now delivered with its content: the same message, finally readable, is answered. Any other repetition is a duplicate.
    if (known.direction !== 'IN' || known.body !== MEDIA_PLACEHOLDER.unreadable || text === known.body) return null;
    const claimed = await db.whatsappChatMessage.updateMany({ where: { id: known.id, tenantId: input.tenantId, body: known.body }, data: { body: text.slice(0, 4000), processedAt: null, attempts: 0 } });
    return claimed.count === 1 ? { conversationId: known.conversationId, rowId: known.id, createdAt: known.createdAt, text: text.slice(0, 4000) } : null;
  }
  const conversation = await findOrCreateConversation(db, input.tenantId, input.jid, input.phone, input.name);
  // Strictly increasing within the conversation, so "which message is the newest" never depends on a tie in the clock. A late message keeps the time the customer sent it.
  const latest = await db.whatsappChatMessage.findFirst({ where: { conversationId: conversation.id, direction: 'IN' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
  const sent = input.sentAt && input.sentAt.getTime() > 0 ? Math.min(input.sentAt.getTime(), Date.now()) : Date.now();
  const createdAt = new Date(Math.max(sent, (latest?.createdAt.getTime() ?? 0) + 1));
  const row = await db.whatsappChatMessage.create({ data: { tenantId: input.tenantId, conversationId: conversation.id, direction: 'IN', source: 'CUSTOMER', body: text.slice(0, 4000), externalId: input.externalId ?? null, createdAt } });
  // The conversation climbs the list by the time of its newest message (a late message does not make an old chat look fresh).
  const newest = await db.whatsappChatMessage.findFirst({ where: { conversationId: conversation.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
  await db.whatsappConversation.update({ where: { id: conversation.id }, data: { unread: { increment: 1 }, lastMessageAt: newest?.createdAt ?? createdAt } });
  return { conversationId: conversation.id, rowId: row.id, createdAt, text: text.slice(0, 4000) };
}

// Outgoing messages that never reached the customer (FAILED) are not part of the conversation as the customer lived it. Messages saved before the status existed have none: they count as sent.
export const NOT_FAILED = { OR: [{ status: null }, { status: { not: 'FAILED' } }] } satisfies Prisma.WhatsappChatMessageWhereInput;

// What the customer said in the last burst of messages that nobody has answered yet.
async function unansweredText(db: PrismaClient, conversationId: string, stored: StoredInbound): Promise<string> {
  const lastReply = await db.whatsappChatMessage.findFirst({ where: { conversationId, direction: 'OUT', source: { in: ['BOT', 'STAFF'] }, ...NOT_FAILED }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
  const since = Math.max(lastReply?.createdAt.getTime() ?? 0, stored.createdAt.getTime() - BURST_WINDOW_MS);
  const rows = await db.whatsappChatMessage.findMany({ where: { conversationId, direction: 'IN', createdAt: { gt: new Date(since), lte: stored.createdAt } }, orderBy: { createdAt: 'asc' }, take: 8, select: { body: true } });
  return (rows.length ? rows.map(row => row.body).join('\n') : stored.text).slice(0, 1000);
}

const readState = (raw: unknown): BotState => { const parsed = botStateSchema.safeParse(raw ?? null); return parsed.success ? parsed.data : null; };

// Step 2, when the customer's turn comes: compute the replies. The caller sends them and then calls recordOutbound for each one that was really delivered.
// Everything is read again here (the conversation may have changed while earlier messages were being answered). With `batch` (the live session path, which records
// every reply it sends) the customer's last burst of unanswered messages is answered as one.
export async function answerInbound(db: PrismaClient, input: InboundInput, stored: StoredInbound, now = new Date(), options: { batch?: boolean } = {}): Promise<InboundOutcome> {
  const conversation = await db.whatsappConversation.findUnique({ where: { id: stored.conversationId } });
  if (!conversation) return { conversationId: null, replies: [], intent: 'gone' };
  const base = { conversationId: conversation.id };
  // A newer message is already waiting: it is answered together with this one, in the context of both. A burst gets one coherent answer, not three.
  if (await db.whatsappChatMessage.findFirst({ where: { conversationId: conversation.id, direction: 'IN', createdAt: { gt: stored.createdAt } }, select: { id: true } })) return { ...base, replies: [], intent: 'batched' };

  const settings = await loadSettings(db, input.tenantId);
  if (!settings.whatsapp.botEnabled) return { ...base, replies: [], intent: 'bot_disabled' };

  const said = options.batch ? await unansweredText(db, conversation.id, stored) : stored.text.slice(0, 1000);
  // An unreadable message next to a readable one adds nothing to understand.
  const text = said.split('\n').filter(line => line !== MEDIA_PLACEHOLDER.unreadable).join('\n').trim() || said;
  const normalized = normalizeText(text);
  let returnedFromHandoff = false;
  if (conversation.handoff) {
    const active = !conversation.handoffUntil || conversation.handoffUntil > now;
    if (active && !(settings.whatsapp.agent.enabled && BACK_TO_ASSISTANT.test(normalized))) return { ...base, replies: [], intent: 'handoff_active' };
    returnedFromHandoff = active;
    await db.whatsappConversation.update({ where: { id: conversation.id }, data: { handoff: false, handoffUntil: null } });
  }

  const wantsBack = /^(voltar|iniciar|retomar)$/i.test(text);
  if (conversation.optOut && !wantsBack) return { ...base, replies: [], intent: 'opted_out' };

  // Only media (an audio, a photo…): the history keeps it, and the customer is asked once to write instead of the bot trying to "understand" a placeholder.
  const mediaKind = mediaOnlyKind(text);
  if (mediaKind) {
    const note = MEDIA_REPLY[mediaKind];
    if (!note) return { ...base, replies: [], intent: 'media_ignored' };
    const repeated = await db.whatsappChatMessage.findFirst({ where: { conversationId: conversation.id, direction: 'OUT', source: 'BOT', body: note, createdAt: { gt: new Date(now.getTime() - 10 * 60_000) } }, select: { id: true } });
    return { ...base, replies: repeated ? [] : [note], intent: 'media' };
  }

  const env = await loadBotEnv(db, input.tenantId, now);
  const greetDue = !conversation.lastGreetingAt || now.getTime() - conversation.lastGreetingAt.getTime() > settings.whatsapp.greetingCooldownHours * 3_600_000;

  // The AI attendant leads the conversation when it is on and available. When there is no AI (provider/consent/limit/error) the LOCAL deterministic seller takes over
  // with the same tools and memory, so free-text ordering keeps working and the customer never falls back into a numbered menu. The classic bot below only answers
  // what the local seller delegates explicitly (hours, store address, promotions, reservations, order status, knowledge base, opt-in/out...).
  const classicCommand = CLASSIC_COMMAND.test(normalized) || (conversation.optOut && /^(voltar|iniciar|retomar)$/.test(normalized));
  // RM Vendedor IA is a licensed branch (wa-seller): without it the classic bot keeps answering, never the seller.
  const sellerAllowed = classicCommand ? false : await tenantAllowsModule(db, input.tenantId, 'wa-seller');
  if (!classicCommand && settings.whatsapp.agent.enabled && sellerAllowed) {
    // Deterministic seller: same ToolContext contract as the AI agent, same persistent memory, every action logged.
    const useLocalSeller = async (): Promise<InboundOutcome | null> => {
      const turn = await runLocalSeller({
        db, env, now, conversationId: conversation.id, messageId: stored.rowId, text,
        memory: loadMemory(conversation.agentMemory), customer: { phone: conversation.phone, name: conversation.name }, greetingDue: greetDue, classicFlow: readState(conversation.stateData) !== null,
        saveMemory: async memory => { await db.whatsappConversation.update({ where: { id: conversation.id }, data: { agentMemory: memory as unknown as Prisma.InputJsonObject } }); },
        recordAction: async action => {
          try {
            await db.whatsappAgentAction.create({ data: { tenantId: env.tenantId, conversationId: conversation.id, messageId: stored.rowId, tool: action.tool, kind: action.kind, ok: action.ok, args: (action.args ?? Prisma.JsonNull) as Prisma.InputJsonValue, result: (action.result ?? Prisma.JsonNull) as Prisma.InputJsonValue, summary: action.summary, durationMs: action.durationMs } });
          } catch (error) { if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error; }
        },
      }).catch(error => { console.error('[local] o atendente local falhou:', error instanceof Error ? error.message : error); return null; });
      if (!turn || !turn.handled) return null;
      // O fallback genérico do atendente local (ajuda / não entendi) não substitui o robô clássico. Um pedido de produto que não existe (local_not_found) ou
      // com o catálogo vazio (no_products) foi entendido e é respondido aqui mesmo; só o que ninguém entendeu é delegado:
      // é ele que registra a dúvida em whatsappUnanswered, aplica o fallback de IA quando ligado, escala para uma pessoa depois de
      // repetidas incompreensões e mantém fluxos guiados em andamento (ex.: reserva esperando a resposta).
      if (['local_help', 'local_unclear'].includes(turn.intent)) return null;
      // Respostas apenas informativas do atendente local (base de conhecimento do dono / "não temos X") não apagam o estado do robô clássico em andamento
      // (ex.: uma reserva que ficou guardada esperando o cliente terminar de responder). Qualquer outro turno do atendente local limpa o estado antigo.
      const informational = ['local_knowledge', 'local_not_found', 'no_products', 'local_not_permitted'].includes(turn.intent);
      await db.whatsappConversation.update({
        where: { id: conversation.id },
        data: {
          ...(informational ? {} : { stateData: Prisma.JsonNull }),
          ...(turn.handoff ? { handoff: true, handoffUntil: new Date(now.getTime() + settings.whatsapp.handoffMinutes * 60_000) } : {}),
          ...(turn.optOut === true ? { optOut: true } : {}),
          ...(greetDue ? { lastGreetingAt: now } : {}),
        },
      });
      return { ...base, replies: turn.replies, intent: turn.handoff ? 'local_handoff' : turn.intent };
    };
    const gate = await agentGate(env);
    // RM VENDEDOR IA 3.0: Telemetria melhorada de roteamento
    track('whatsapp.routing_decision', {
      tenantId: input.tenantId,
      gate_available: gate.available,
      gate_reason: gate.available ? null : gate.reason?.slice(0, 80),
      agent_enabled: settings.whatsapp.agent.enabled,
      route: gate.available ? 'agent_ia' : 'local_seller'
    });
    
    if (gate.available) {
      const recent = await db.whatsappChatMessage.count({ where: { conversationId: conversation.id, direction: 'IN', createdAt: { gte: new Date(now.getTime() - 10 * 60_000) } } });
      if (recent > AGENT_BURST_LIMIT) return { ...base, replies: [], intent: 'rate_limited' };
      const turn = await runConversationTurn(db, env, conversation, { id: stored.rowId, text }, { now, greetingDue: greetDue, returnedFromHandoff });
      if (turn.ok) {
        await db.whatsappConversation.update({
          where: { id: conversation.id },
          data: {
            stateData: Prisma.JsonNull,
            ...(turn.handoff ? { handoff: true, handoffUntil: new Date(now.getTime() + settings.whatsapp.handoffMinutes * 60_000) } : {}),
            ...(turn.optOut === true ? { optOut: true } : {}), ...(turn.optOut === false ? { optOut: false } : {}),
            ...(greetDue ? { lastGreetingAt: now } : {}),
          },
        });
        return { ...base, replies: turn.replies, intent: turn.handoff ? 'agent_handoff' : 'agent' };
      }
      console.warn(`[agent] falha do atendente de IA nesta mensagem (${turn.code}); o atendente local assume`);
      track('agent.fallback_local', { reason: `failed:${turn.code}`, code: turn.code });
    } else {
      console.warn(`[agent] atendente de IA indisponível (${gate.reason}); o atendente local assume`);
      track('agent.fallback_local', { reason: gate.reason ? gate.reason.slice(0, 60) : 'unavailable' });
    }
    const local = await useLocalSeller();
    if (local) return local;
  }

  const result = await respond(db, env, { text, phone: input.phone, name: input.name ?? conversation.name, state: readState(conversation.stateData), greetDue }, { now });
  await db.whatsappConversation.update({
    where: { id: conversation.id },
    data: {
      stateData: result.state ? result.state as unknown as Prisma.InputJsonObject : Prisma.JsonNull,
      ...(result.handoff ? { handoff: true, handoffUntil: new Date(now.getTime() + settings.whatsapp.handoffMinutes * 60_000) } : {}),
      ...(result.optOut ? { optOut: true } : {}), ...(result.optIn ? { optOut: false } : {}),
      ...(result.greeted ? { lastGreetingAt: now } : {}),
    },
  });
  return { ...base, replies: result.replies, intent: result.intent };
}

// Store and answer in one go: for callers that handle one message at a time (the tests, the Cloud API webhook path).
export async function processInbound(db: PrismaClient, input: InboundInput, now = new Date()): Promise<InboundOutcome> {
  if (!input.text.trim()) return { conversationId: null, replies: [], intent: 'empty' };
  const stored = await storeInbound(db, input);
  if (!stored) return { conversationId: null, replies: [], intent: 'duplicate', duplicate: true };
  const outcome = await answerInbound(db, input, stored, now);
  await markInboundProcessed(db, input.tenantId, stored.rowId);
  return outcome;
}
