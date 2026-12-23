import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { authStoreFor, type AuthStore } from './whatsapp-auth-store';
import { createBaileysLogger, redact, type LogSink } from './whatsapp-log';
import { digitsOfJid, epochSeconds, interpretMessage, MEDIA_PLACEHOLDER, readContent, type DropReason, type InboundMessage, type WaMessage } from './whatsapp-message-parser';

export type { InboundMessage, MediaKind } from './whatsapp-message-parser';
// `error`: the code WhatsApp gave when it refused the message (FAILED only).
export type DeliveryUpdate = { id: string; status: 'DELIVERED' | 'READ' | 'FAILED'; error?: string };
export type TransportHandlers = {
  onQr(qr: string): void;
  onOpen(info: { phone: string | null; name: string | null }): void;
  onClose(info: { loggedOut: boolean; error?: string; code?: number | null }): void;
  onMessage(message: InboundMessage): void;
  // Something typed on the restaurant's own phone (or another linked device) to a customer.
  onOwnMessage?(message: InboundMessage): void;
  // The customer's phone received / read a message this system sent.
  onDelivery?(update: DeliveryUpdate): void;
};

// What the socket has really done, for the health view: "connected" alone proves nothing, a message that arrived does.
export type TransportStats = {
  openedAt: number | null; lastEventAt: number | null; lastInboundAt: number | null;
  upserts: { notify: number; append: number; other: number };
  accepted: number; offline: number; own: number; undecryptable: number; deliveries: number; closes: number;
  dropped: Partial<Record<DropReason | `undecryptable_${'absent' | 'key_used' | 'bad_mac' | 'no_session' | 'prekey' | 'other' | 'live' | 'queued' | 'own' | 'recorded'}`, number>>;
  lastClose: { code: number | null; reason: string | null; at: number } | null;
};
export const emptyStats = (): TransportStats => ({ openedAt: null, lastEventAt: null, lastInboundAt: null, upserts: { notify: 0, append: 0, other: 0 }, accepted: 0, offline: 0, own: 0, undecryptable: 0, deliveries: 0, closes: 0, dropped: {}, lastClose: null });

// One live connection to WhatsApp Web for one tenant. The manager only depends on this interface, so tests use a fake.
export interface WaTransport {
  start(handlers: TransportHandlers): Promise<void>;
  // `messageId`: the WhatsApp id to send with (chosen by the caller, stored first). Sending again with the same id after an uncertain failure can never show the message twice.
  sendText(jid: string, text: string, options?: { typingMs?: number; messageId?: string }): Promise<string | null>;
  newMessageId?(): string;
  resolveJid(digits: string): Promise<string | null>;
  stop(options?: { logout?: boolean }): Promise<void>;
  stats?(): TransportStats;
}
export type TransportFactory = (tenantId: string) => WaTransport;

// Kept for callers that only want the text of a message.
export function extractText(message: Record<string, any> | null | undefined): string {
  const content = readContent(message);
  return content && 'text' in content ? content.text : '';
}

const SEND_TIMEOUT_MS = Number(process.env.WHATSAPP_SEND_TIMEOUT_MS) || 45_000;
const VERSION_TIMEOUT_MS = 8_000;
const VERSION_TTL_MS = 6 * 3_600_000;
const SENT_MEMORY = 300;

function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(label)), ms); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

// The WhatsApp Web version the library announces. Fetched with a time limit (a hung request must never freeze the connection) and kept for hours;
// when it cannot be fetched the library's own default is used.
let versionCache: { at: number; version: number[] } | null = null;
async function waVersion(baileys: any): Promise<number[] | undefined> {
  if (versionCache && Date.now() - versionCache.at < VERSION_TTL_MS) return versionCache.version;
  try {
    const latest = await withTimeout(Promise.resolve(baileys.fetchLatestBaileysVersion({ timeout: VERSION_TIMEOUT_MS })), VERSION_TIMEOUT_MS + 2_000, 'VERSION_TIMEOUT');
    if (Array.isArray(latest?.version) && latest.version.length === 3) versionCache = { at: Date.now(), version: latest.version };
  } catch { /* the cached or bundled version is used */ }
  return versionCache?.version;
}

export type BaileysOptions = {
  load?: () => Promise<any>;
  log?: LogSink;
  // The text of a message this system sent, by WhatsApp id: lets the library re-send it when the customer's phone asks (otherwise the customer sees "Aguardando mensagem").
  lookupSent?: (id: string) => Promise<string | null>;
  now?: () => number;
  // How long a message that could not be decrypted waits for WhatsApp to deliver it again before it is recorded as unreadable.
  unreadableGraceMs?: number;
};

// Unofficial WhatsApp Web client (Baileys). Credentials come from the AuthStore (encrypted in the database by default); treat them like a password.
export class BaileysTransport implements WaTransport {
  private sock: any = null;
  private baileys: any = null;
  private readonly counters = emptyStats();
  private readonly sent = new Map<string, { at: number; text: string }>();
  private chain: Promise<void> = Promise.resolve();
  private readonly load: () => Promise<any>;
  private readonly log: LogSink;
  private readonly now: () => number;
  private lastUndecryptableLog = 0;
  private readonly unreadable = new Map<string, { timer: NodeJS.Timeout; record: () => Promise<void> }>();

  constructor(private readonly auth: AuthStore, private readonly options: BaileysOptions = {}) {
    this.load = options.load ?? (() => import('@whiskeysockets/baileys'));
    this.log = options.log ?? ((level, line) => (level === 'error' ? console.error : console.log)(`[baileys] ${line}`));
    this.now = options.now ?? Date.now;
  }

  stats(): TransportStats { return { ...this.counters, upserts: { ...this.counters.upserts }, dropped: { ...this.counters.dropped }, lastClose: this.counters.lastClose ? { ...this.counters.lastClose } : null }; }
  private touch() { this.counters.lastEventAt = this.now(); }

  async start(handlers: TransportHandlers): Promise<void> {
    const baileys: any = this.baileys = await this.load();
    const makeSocket = baileys.default?.default ?? baileys.default ?? baileys.makeWASocket;
    const { state, saveCreds } = await this.auth.load(baileys);
    const version = await waVersion(baileys);
    this.log('info', `connecting (WhatsApp Web version ${version?.join('.') ?? 'bundled with the library'})`);
    const sock = makeSocket({
      ...(version ? { version } : {}), auth: state, logger: createBaileysLogger(this.log, 'warn'), printQRInTerminal: false, browser: ['RM Restaurant', 'Chrome', '1.0.0'], markOnlineOnConnect: false, syncFullHistory: false,
      // Groups, status updates and channels are never answered: the library skips decrypting them (less work for a small server, fewer retry storms).
      shouldIgnoreJid: (jid: string) => jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter'),
      getMessage: async (key: { id?: string | null }) => { const text = await this.sentText(key?.id); return text ? { conversation: text } : undefined; },
    });
    this.sock = sock;
    this.counters.lastEventAt = this.now();
    sock.ev.on('creds.update', () => { this.touch(); saveCreds().catch((error: unknown) => this.log('error', `the pairing could not be saved: ${error instanceof Error ? error.message : String(error)}`)); });
    sock.ev.on('connection.update', (update: { connection?: string; qr?: string; receivedPendingNotifications?: boolean; lastDisconnect?: { error?: { message?: string; output?: { statusCode?: number } } } }) => {
      this.touch();
      if (update.qr) handlers.onQr(update.qr);
      if (update.connection === 'open') {
        this.counters.openedAt = this.now();
        this.log('info', `connection open (private-number id ${sock.user?.lid ? 'known' : 'not provided'})`);
        handlers.onOpen({ phone: digitsOfJid(sock.user?.id ?? null) ?? (sock.user?.id ? String(sock.user.id).split(':')[0].split('@')[0] : null), name: sock.user?.name ?? null });
      }
      if (update.receivedPendingNotifications) this.log('info', `messages waiting while offline were delivered (accepted so far: ${this.counters.accepted}, offline: ${this.counters.offline})`);
      if (update.connection === 'close') {
        const code = update.lastDisconnect?.error?.output?.statusCode ?? null;
        const reason = update.lastDisconnect?.error?.message ?? null;
        this.counters.closes += 1; this.counters.lastClose = { code, reason: reason ? redact(reason).slice(0, 160) : null, at: this.now() };
        handlers.onClose({ loggedOut: code === baileys.DisconnectReason?.loggedOut, error: reason ?? undefined, code });
      }
    });
    sock.ev.on('messages.upsert', ({ messages, type }: { messages: WaMessage[]; type: string }) => {
      this.touch();
      this.chain = this.chain.then(() => this.upsert(sock, handlers, messages ?? [], type)).catch(error => { this.log('error', `a WhatsApp event could not be processed: ${error instanceof Error ? error.message : String(error)}`); });
    });
    sock.ev.on('messages.update', (updates: { key?: { id?: string | null; fromMe?: boolean | null }; update?: { status?: number | null; messageStubParameters?: unknown[] | null } }[]) => {
      this.touch();
      for (const item of updates ?? []) {
        const id = item.key?.id; const status = item.update?.status;
        if (!id || !item.key?.fromMe || typeof status !== 'number') continue;
        // proto.WebMessageInfo.Status: 0 error, 2 server ack, 3 delivered, 4 read, 5 played.
        if (status === 3) { this.counters.deliveries += 1; handlers.onDelivery?.({ id, status: 'DELIVERED' }); }
        else if (status >= 4) { this.counters.deliveries += 1; handlers.onDelivery?.({ id, status: 'READ' }); }
        else if (status === 0) {
          // WhatsApp accepted the message from the socket and then refused it (for instance 463: this account may not start or continue that chat right now).
          const raw = item.update?.messageStubParameters?.[0];
          const error = typeof raw === 'string' || typeof raw === 'number' ? String(raw).slice(0, 20) : undefined;
          this.log('warn', `WhatsApp refused a message it had accepted for sending${error ? ` (error ${redact(error)})` : ''}`);
          handlers.onDelivery?.({ id, status: 'FAILED', ...(error ? { error } : {}) });
        }
      }
    });
  }

  // "notify" is a live message; "append" is what WhatsApp had queued while the connection was down (or recovered from the phone). Both are customer messages.
  private async upsert(sock: any, handlers: TransportHandlers, messages: WaMessage[], type: string) {
    const kind = type === 'notify' ? 'notify' : type === 'append' ? 'append' : 'other';
    this.counters.upserts[kind] += 1;
    for (const item of messages) {
      const result = interpretMessage(item, kind !== 'notify');
      if (result.kind === 'dropped') { this.drop(result.reason, item, kind); if (result.reason === 'undecryptable') this.waitForContent(sock, handlers, item, kind !== 'notify'); continue; }
      const message = result.message;
      if (message.id) { clearTimeout(this.unreadable.get(message.id)?.timer); this.unreadable.delete(message.id); }
      if (!message.phone && message.jid.endsWith('@lid')) message.phone = await this.phoneForLid(sock, message.jid);
      if (result.kind === 'own') {
        if (message.id && this.sent.has(message.id)) { this.drop('echo', item, kind); continue; }
        this.counters.own += 1; handlers.onOwnMessage?.(message);
        continue;
      }
      this.counters.accepted += 1; if (kind !== 'notify') this.counters.offline += 1;
      this.counters.lastInboundAt = this.now();
      handlers.onMessage(message);
    }
  }

  // The library asks WhatsApp to send the message again. If nothing readable comes, the customer's attempt is handed over as an unreadable message: it stays in the
  // conversation, the staff sees it and the customer is asked to repeat. Old ones are only recorded.
  private waitForContent(sock: any, handlers: TransportHandlers, item: WaMessage, offline: boolean) {
    const id = item.key?.id; const jid = item.key?.remoteJid;
    // "Key used already" is a second copy of a message that was read before.
    if (!id || !jid || item.key.fromMe || this.unreadable.has(id) || /already|never filled/i.test(String(item.messageStubParameters?.[0] ?? ''))) return;
    const record = async () => {
      if (!this.unreadable.delete(id)) return;
      const phone = digitsOfJid(jid) ?? digitsOfJid(item.key.remoteJidAlt) ?? digitsOfJid(item.key.senderPn) ?? (jid.endsWith('@lid') ? await this.phoneForLid(sock, jid) : null);
      this.counters.dropped.undecryptable_recorded = (this.counters.dropped.undecryptable_recorded ?? 0) + 1;
      handlers.onMessage({ jid, phone, name: item.pushName?.trim() || null, text: MEDIA_PLACEHOLDER.unreadable, id, timestamp: epochSeconds(item.messageTimestamp), media: 'unreadable', offline });
    };
    const timer = setTimeout(() => { void record().catch(error => this.log('error', `an unreadable message could not be recorded: ${error instanceof Error ? error.message : String(error)}`)); }, this.options.unreadableGraceMs ?? 45_000);
    timer.unref();
    this.unreadable.set(id, { timer, record });
  }

  private drop(reason: DropReason, item: WaMessage, kind: 'notify' | 'append' | 'other') {
    this.counters.dropped[reason] = (this.counters.dropped[reason] ?? 0) + 1;
    if (reason !== 'undecryptable') return;
    this.counters.undecryptable += 1;
    // Why it could not be read (a category, never content): tells a message WhatsApp did not deliver to this device from a broken encryption session.
    const raw = String(item.messageStubParameters?.[0] ?? '');
    const why = /absent/i.test(raw) ? 'absent' : /already|never filled/i.test(raw) ? 'key_used' : /mac/i.test(raw) ? 'bad_mac' : /session|record/i.test(raw) ? 'no_session' : /pre ?key/i.test(raw) ? 'prekey' : 'other';
    // Live or from WhatsApp's queue, and whether the restaurant's own phone wrote it: tells "customers are not being read" from leftovers of a reconnection.
    for (const label of [`undecryptable_${why}`, kind === 'notify' ? 'undecryptable_live' : 'undecryptable_queued', ...(item.key?.fromMe ? ['undecryptable_own' as const] : [])] as const) this.counters.dropped[label] = (this.counters.dropped[label] ?? 0) + 1;
    const sentAt = epochSeconds(item.messageTimestamp); const age = sentAt ? `, sent ${Math.max(0, Math.round(this.now() / 60_000 - sentAt / 60))} min ago` : '';
    if (this.now() - this.lastUndecryptableLog < 10_000) return;
    this.lastUndecryptableLog = this.now();
    this.log('warn', `a message from ${redact(String(item.key?.remoteJid ?? '?'))} arrived but could not be decrypted (${why}${age}); WhatsApp is asked to send it again (${this.counters.undecryptable} so far)`);
  }

  // The customer's phone number behind a LID, when this library version can look it up (the number is private when WhatsApp says so).
  private async phoneForLid(sock: any, lid: string): Promise<string | null> {
    try {
      const store = sock.signalRepository?.lidMapping;
      if (typeof store?.getPNForLID !== 'function') return null;
      return digitsOfJid(await withTimeout(Promise.resolve(store.getPNForLID(lid)), 3_000, 'LID_TIMEOUT'));
    } catch { return null; }
  }

  private rememberSent(id: string | null | undefined, text: string) {
    if (!id) return;
    this.sent.set(id, { at: this.now(), text });
    if (this.sent.size <= SENT_MEMORY) return;
    // Oldest first (Map keeps insertion order): drop what is no longer needed for retries.
    for (const key of this.sent.keys()) { if (this.sent.size <= SENT_MEMORY * 0.8) break; this.sent.delete(key); }
  }
  private async sentText(id: string | null | undefined): Promise<string | null> {
    if (!id) return null;
    const known = this.sent.get(id);
    if (known) return known.text;
    try { return (await this.options.lookupSent?.(id)) ?? null; } catch { return null; }
  }

  async sendText(jid: string, text: string, options: { typingMs?: number; messageId?: string } = {}): Promise<string | null> {
    const sock = this.sock;
    if (!sock) throw new Error('NOT_CONNECTED');
    if (options.typingMs && options.typingMs > 0) {
      await withTimeout(Promise.resolve(sock.presenceSubscribe(jid)), 5_000, 'PRESENCE_TIMEOUT').catch(() => undefined);
      await withTimeout(Promise.resolve(sock.sendPresenceUpdate('composing', jid)), 5_000, 'PRESENCE_TIMEOUT').catch(() => undefined);
      await new Promise(resolve => setTimeout(resolve, options.typingMs));
      await withTimeout(Promise.resolve(sock.sendPresenceUpdate('paused', jid)), 5_000, 'PRESENCE_TIMEOUT').catch(() => undefined);
    }
    // The id is chosen before sending, so the echo of this message (which the library reports as "sent by this account") is never mistaken for staff typing on the phone.
    const id = options.messageId ?? this.newMessageId();
    this.rememberSent(id, text);
    const sent = await withTimeout(Promise.resolve(sock.sendMessage(jid, { text }, id ? { messageId: id } : undefined)), SEND_TIMEOUT_MS, 'SEND_TIMEOUT');
    const finalId: string | null = sent?.key?.id ?? id ?? null;
    this.rememberSent(finalId, text);
    return finalId;
  }

  newMessageId(): string {
    const baileys = this.baileys ?? {};
    return typeof baileys.generateMessageIDV2 === 'function' ? baileys.generateMessageIDV2(this.sock?.user?.id) : typeof baileys.generateMessageID === 'function' ? baileys.generateMessageID() : `3EB0${randomBytes(18).toString('hex').toUpperCase()}`;
  }

  async resolveJid(digits: string): Promise<string | null> {
    if (!this.sock) throw new Error('NOT_CONNECTED');
    const [found] = (await withTimeout(Promise.resolve(this.sock.onWhatsApp(digits)), 30_000, 'LOOKUP_TIMEOUT')) ?? [];
    return found?.exists ? found.jid : null;
  }

  async stop(options: { logout?: boolean } = {}): Promise<void> {
    const sock = this.sock; this.sock = null;
    // The connection is going away: what was still waiting to be delivered again is recorded now instead of being forgotten.
    for (const { timer, record } of [...this.unreadable.values()]) { clearTimeout(timer); if (!options.logout) await record().catch(() => undefined); }
    this.unreadable.clear();
    if (!sock) return;
    try {
      if (options.logout) await sock.logout();
      else sock.end(undefined);
    } catch { /* already closed */ }
    // A key still being written when the process exits would leave that contact without a session: every later message of theirs unreadable.
    await withTimeout(Promise.resolve(this.auth.flush?.()), 10_000, 'FLUSH_TIMEOUT').catch(error => this.log('error', `the encryption keys may not be fully saved: ${error instanceof Error ? error.message : String(error)}`));
  }
}

export const defaultTransportFactory = (prisma: PrismaClient, log?: LogSink): TransportFactory => tenantId => {
  const tag = tenantId.slice(0, 8);
  return new BaileysTransport(authStoreFor(prisma, tenantId), {
    log: (level, line) => (log ?? ((lvl, text) => (lvl === 'error' ? console.error : console.log)(`[baileys:${tag}] ${text}`)))(level, line),
    lookupSent: async id => (await prisma.whatsappChatMessage.findFirst({ where: { tenantId, direction: 'OUT', externalId: id }, select: { body: true } }))?.body ?? null,
  });
};
