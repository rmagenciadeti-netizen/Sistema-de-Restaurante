import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { MessageStatus, Prisma, PrismaClient } from '@prisma/client';
import { loadSettings } from './settings';
import { NOT_FAILED, answerInbound, applyDeliveryStatus, findOrCreateConversation, markInboundProcessed, markOutboundFailed, markOutboundSent, queueOutbound, recordOutbound, storeInbound, type InboundInput, type StoredInbound } from './whatsapp-inbound';
import { isOptedOut, phoneVariants, renderStored, toWhatsappDigits } from './whatsapp-auto';
import { ACCOUNT_CODE_TEMPLATE, accessCodeText, CODE_WINDOW_MS } from './account-code';
import { autoMessageDef } from './whatsapp-messages';
import { effectiveModules, globallyBlockedModules, licenseDenial } from './licensing';
import { syncCampaignEventStatus } from './wa-comunicacao';
import { markOutboxSent, recordOutboxFailure, resumeRecoverableOutbox } from './outbox-control';
import { describeDeliveryError } from './delivery-errors';
import { hasPairing, wipeAllAuth } from './whatsapp-auth-store';
import { redact } from './whatsapp-log';
import { defaultTransportFactory, emptyStats, type DeliveryUpdate, type InboundMessage, type TransportFactory, type TransportStats, type WaTransport } from './whatsapp-transport';

export const MANAGER_STALE_MS = 20_000;
const MESSAGE_TTL_MS = 60 * 60 * 1000;
const MAX_PER_MINUTE = 20;
const MAX_UNCONFIRMED_CLOSES = 4;
// While someone is looking at the connection screen the QR Code keeps being renewed (Baileys rotates it every ~20 s and closes after ~1 min).
export const VIEWER_ACTIVE_MS = 3 * 60_000;
const MAX_SESSIONS = () => Math.max(1, Number(process.env.WHATSAPP_MAX_SESSIONS) || 25);
// A customer message that waited in WhatsApp's queue (the connection was down) longer than this is kept in the conversation for the staff, but the robot does not answer it hours later.
export const answerMaxAgeMs = () => Math.max(60_000, Number(process.env.WHATSAPP_ANSWER_MAX_AGE_MS) || 30 * 60_000);
// How often a customer message / queued reply is tried before giving up, how soon after arrival a message nobody handled is picked up again, and how often the manager looks.
const MAX_HANDLING_ATTEMPTS = 3;
const MAX_SEND_ATTEMPTS = 4;
const RECOVER_AFTER_MS = 15_000;
const MAINTAIN_EVERY_MS = 10_000;
const HEARTBEAT_EVERY_MS = 30_000;
// A socket that is neither open nor producing QR codes for this long is stuck: it is dropped and opened again.
const CONNECT_STUCK_MS = 90_000;
const newWhatsappId = () => `3EB0${randomBytes(18).toString('hex').toUpperCase()}`;

// What this manager did with the messages of one restaurant since it started: shown in the health view, so "it receives and answers" is a fact and not a belief.
export type InboundCounters = { stored: number; duplicates: number; answered: number; replies: number; stale: number; failures: number; lastStoredAt: number | null; lastReplyAt: number | null;
  // Customer messages the robot deliberately did not answer, by reason (a person is attending, the robot is off, opted out…): silence is always explained.
  silent?: Record<string, number> };
const emptyCounters = (): InboundCounters => ({ stored: 0, duplicates: 0, answered: 0, replies: 0, stale: 0, failures: 0, lastStoredAt: null, lastReplyAt: null });
export type SessionDiagnostics = { tenantId: string; connected: boolean; transport: TransportStats; inbound: InboundCounters };

type Live = {
  transport: WaTransport; connected: boolean; unconfirmedCloses: number; sentAt: number[]; chains: Map<string, Promise<void>>; storing: Map<string, Promise<unknown>>; counters: InboundCounters;
  // Last time the socket showed signs of life while opening (a QR code, an event): a socket that shows none for a long while is stuck. Last heartbeat written to the database.
  progressAt: number; heartbeatAt: number;
};
type Options = { factory?: TransportFactory; pollMs?: number; maintainMs?: number; sleep?: (ms: number) => Promise<void>; log?: (message: string) => void; identity?: { pid: number; host: string }; lockId?: string; tenantIds?: string[] };

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// The service says in plain words why WhatsApp closed the connection (the technical text of the library is for the log, not for the restaurant).
const CLOSE_NOTES: Record<number, string> = {
  403: 'O WhatsApp recusou a conexão deste número (conta restrita ou bloqueada).',
  405: 'O WhatsApp recusou a versão da conexão; o serviço tenta de novo sozinho.',
  411: 'O WhatsApp pediu que o aparelho seja conectado de novo.',
  428: 'A conexão com o WhatsApp foi encerrada; reconectando.',
  440: 'Este número foi aberto em outro lugar ao mesmo tempo; reconectando.',
  500: 'A sessão do WhatsApp ficou inválida. Se continuar, leia o QR Code de novo.',
  515: 'O WhatsApp pediu para reiniciar a conexão; reconectando.',
  516: 'O WhatsApp encerrou a vinculação logo depois de aceitá-la (erro 516, instabilidade conhecida do WhatsApp em algumas contas, principalmente WhatsApp Business). Tente de novo mais tarde.',
};
const QR_EXPIRED_NOTE = 'O QR Code expirou sem ser lido.';
const closeNote = (code: number | null | undefined, error: string | undefined) => (code != null ? CLOSE_NOTES[code] : undefined) ?? error;

// WhatsApp can accept a message from the socket and refuse it afterwards. The conversation says so (and why, when the code is known) instead of showing the reply as sent.
const REFUSAL_REASONS: Record<string, string> = { '463': 'o WhatsApp restringiu temporariamente o envio para este contato' };
const refusalNote = (code?: string) => `O WhatsApp recusou a mensagem${code ? ` (erro ${code}${REFUSAL_REASONS[code] ? `: ${REFUSAL_REASONS[code]}` : ''})` : ''}.`;

// Owns every WhatsApp socket of this deployment. Coordinates with the API only through the WhatsappSession rows:
// the API writes `desired`; the manager writes status/qr/phone. Run exactly one manager (worker or API process).
export class WhatsappSessionManager {
  private readonly live = new Map<string, Live>();
  private readonly retryAt = new Map<string, number>();
  private readonly failures = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly factory: TransportFactory;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (message: string) => void;

  private leader = false;
  private lastTickAt = 0;
  private resumedAbandoned = false;
  // Set while this process is shutting down: the sockets it closes itself are not failures to report or retry.
  private closing = false;
  private readonly me: { pid: number; host: string };
  private readonly lockId: string;
  private readonly only?: string[];

  constructor(private readonly prisma: PrismaClient, private readonly options: Options = {}) {
    this.lockId = options.lockId ?? 'default';
    this.only = options.tenantIds;
    this.me = options.identity ?? { pid: process.pid, host: os.hostname() };
    this.factory = options.factory ?? defaultTransportFactory(prisma);
    this.sleep = options.sleep ?? defaultSleep;
    this.log = options.log ?? (message => console.log(`[whatsapp] ${message}`));
  }

  // Several processes (API and worker) may run a manager: only the holder of the WhatsappManager row operates the sockets, the others stand by and
  // take over when its heartbeat goes stale (crash) or is released (deploy). Two sockets for the same account would kick each other out.
  async start() {
    this.running = true; this.closing = false;
    const loop = async () => {
      if (!this.running) return;
      try { await this.tick(); } catch (error) { this.log(`tick error: ${error instanceof Error ? error.message : String(error)}`); }
      if (this.running) this.timer = setTimeout(() => void loop(), this.options.pollMs ?? 2000);
    };
    await loop();
  }

  async stop() {
    this.running = false; this.closing = true;
    if (this.timer) clearTimeout(this.timer);
    for (const [tenantId, entry] of this.live) { await entry.transport.stop().catch(() => undefined); this.live.delete(tenantId); }
    // Hand over immediately instead of making the next instance wait for the heartbeat to go stale.
    if (this.leader) await this.prisma.whatsappManager.updateMany({ where: { id: this.lockId, ...this.me }, data: { heartbeatAt: new Date(0) } }).catch(() => undefined);
    this.leader = false;
  }

  isLeader() { return this.leader; }
  // The loop that keeps the sockets alive ran recently: a loop stuck on a slow call is not really leading, whatever the flag says.
  loopAlive(maxAgeMs = MANAGER_STALE_MS) { return this.running && Date.now() - this.lastTickAt < maxAgeMs; }

  private async acquire(): Promise<boolean> {
    const mine = this.me;
    const updated = await this.prisma.whatsappManager.updateMany({ where: { id: this.lockId, OR: [{ heartbeatAt: { lt: new Date(Date.now() - MANAGER_STALE_MS) } }, mine] }, data: { heartbeatAt: new Date(), ...mine } });
    if (updated.count === 1) return true;
    try { await this.prisma.whatsappManager.create({ data: { id: this.lockId, heartbeatAt: new Date(), ...mine } }); return true; } catch { return false; }
  }

  liveTenantIds() { return [...this.live.keys()]; }
  connectedTenantIds() { return [...this.live.entries()].filter(([, entry]) => entry.connected).map(([tenantId]) => tenantId); }

  async tick() {
    this.lastTickAt = Date.now();
    const leader = await this.acquire();
    if (!leader) {
      if (this.leader) { this.log('another manager took over: standing by'); for (const [tenantId, entry] of this.live) { this.live.delete(tenantId); await entry.transport.stop().catch(() => undefined); } }
      this.leader = false; return;
    }
    if (!this.leader) this.log('this process is now the WhatsApp session manager');
    this.leader = true;
    const rows = await this.prisma.whatsappSession.findMany(this.only ? { where: { tenantId: { in: this.only } } } : undefined);
    // Numbers that an earlier version gave up on after a few failed reconnections (it stopped even for paired numbers, writing "o QR Code expirou") are resumed once, here:
    // they were paired and nobody asked to disconnect them. If the pairing is really gone, WhatsApp asks for a QR Code and the session says so (see qrReady).
    if (!this.resumedAbandoned) {
      this.resumedAbandoned = true;
      for (const row of rows) {
        if (row.desired !== 'DISCONNECTED' || !row.lastError?.startsWith(QR_EXPIRED_NOTE)) continue;
        if (!row.phone && !await hasPairing(this.prisma, row.tenantId)) continue;
        this.log(`tenant ${row.tenantId} was given up by an earlier version although it had been paired: connecting it again`);
        await this.setSession(row.tenantId, { desired: 'CONNECTED', status: 'CONNECTING', lastError: null });
        row.desired = 'CONNECTED'; row.status = 'CONNECTING'; row.lastError = null;
      }
    }
    const denied = await this.unlicensed(rows.filter(row => row.desired === 'CONNECTED' || row.desired === 'RENEW').map(row => row.tenantId));
    for (const row of rows) {
      const entry = this.live.get(row.tenantId);
      if (denied.has(row.tenantId) && (row.desired === 'CONNECTED' || row.desired === 'RENEW')) {
        // Module revoked or license suspended by the administrator: the session is paused (pairing kept), and resumes when access returns.
        if (entry) { this.live.delete(row.tenantId); await entry.transport.stop().catch(() => undefined); }
        if (row.status !== 'DISCONNECTED' || !row.lastError) await this.setSession(row.tenantId, { status: 'DISCONNECTED', qr: null, lastError: 'O módulo WhatsApp não está liberado para esta empresa. Fale com o suporte.' });
        continue;
      }
      if (row.desired === 'LOGOUT') {
        if (entry) { this.live.delete(row.tenantId); await entry.transport.stop({ logout: true }).catch(() => undefined); }
        await wipeAllAuth(this.prisma, row.tenantId); this.failures.delete(row.tenantId); this.retryAt.delete(row.tenantId);
        await this.prisma.whatsappSession.update({ where: { tenantId: row.tenantId }, data: { desired: 'DISCONNECTED', status: 'LOGGED_OUT', qr: null, phone: null, pushName: null, connectedAt: null, lastError: null } });
      } else if (row.desired === 'RENEW') {
        // "Renovar": drop the socket, forget failed attempts and connect again (a fresh QR Code when the number is not paired).
        if (entry) { this.live.delete(row.tenantId); await entry.transport.stop().catch(() => undefined); }
        this.failures.delete(row.tenantId); this.retryAt.delete(row.tenantId);
        await this.prisma.whatsappSession.update({ where: { tenantId: row.tenantId }, data: { desired: 'CONNECTED', status: 'CONNECTING', qr: null, lastError: null } });
      } else if (row.desired === 'CONNECTED') {
        if (!entry && (this.retryAt.get(row.tenantId) ?? 0) <= Date.now()) {
          if (this.live.size >= MAX_SESSIONS()) { await this.setSession(row.tenantId, { status: 'CONNECTING', lastError: 'Capacidade de sessões do servidor atingida. Tente novamente em instantes.' }); continue; }
          await this.connect(row.tenantId);
        }
      } else if (entry) {
        this.live.delete(row.tenantId); await entry.transport.stop().catch(() => undefined);
        await this.prisma.whatsappSession.update({ where: { tenantId: row.tenantId }, data: { status: 'DISCONNECTED', qr: null } });
      } else if (row.status === 'CONNECTED' || row.status === 'CONNECTING' || row.status === 'QR_READY') {
        // Nobody holds this number and nobody is asked to: the stored status is a leftover (the process restarted after "Desconectar"). Showing "Conectado" would be a lie.
        await this.prisma.whatsappSession.update({ where: { tenantId: row.tenantId }, data: { status: 'DISCONNECTED', qr: null } });
      }
    }
    this.logSessions(rows, denied);
    await this.processOutbox();
    await this.maintain();
  }

  private lastSummary = '';
  // One line saying what the manager sees (which numbers are asked to be connected, which really are, why one is not): written when it changes, so the service log
  // answers "why is this number not connected?" without anyone having to look in the database.
  private logSessions(rows: { tenantId: string; desired: string; status: string; phone: string | null; lastError: string | null }[], denied: Set<string>) {
    const parts = rows.map(row => `${row.tenantId.slice(0, 8)}:${row.desired}/${row.status}${row.phone ? '/paired' : '/never-paired'}${this.live.get(row.tenantId)?.connected ? '/open' : this.live.has(row.tenantId) ? '/opening' : ''}${denied.has(row.tenantId) ? '/not-licensed' : ''}${row.lastError ? `/error="${row.lastError.slice(0, 70)}"` : ''}`);
    const line = `sessions=${rows.length} [${parts.join(' ')}]`;
    if (line !== this.lastSummary) { this.lastSummary = line; this.log(line); }
  }

  private lastMaintainAt = 0;
  // Everything that makes the system heal by itself, run every few seconds by the leader: sockets that are stuck while opening are restarted, the database gets a
  // heartbeat per connected number, customer messages nobody handled (a crash, an error) are handled now, and replies that are still waiting to be sent are sent.
  async maintain(force = false) {
    const now = Date.now();
    if (!force && now - this.lastMaintainAt < (this.options.maintainMs ?? MAINTAIN_EVERY_MS)) return;
    this.lastMaintainAt = now;
    for (const [tenantId, entry] of [...this.live]) {
      if (!entry.connected && now - entry.progressAt > CONNECT_STUCK_MS) {
        this.log(`tenant ${tenantId} connection did not open for ${Math.round((now - entry.progressAt) / 1000)}s: starting it again`);
        this.live.delete(tenantId); await entry.transport.stop().catch(() => undefined);
        await this.failConnection(tenantId, entry, 'A conexão com o WhatsApp não abriu a tempo; tentando de novo.');
        continue;
      }
      if (entry.connected && (force || now - entry.heartbeatAt >= HEARTBEAT_EVERY_MS)) {
        entry.heartbeatAt = now;
        const lastEvent = entry.transport.stats?.().lastEventAt;
        await this.setSession(tenantId, { heartbeatAt: new Date(now), ...(lastEvent ? { lastEventAt: new Date(lastEvent) } : {}) });
      }
    }
    await this.recoverInbound().catch(error => this.log(`recovery error: ${error instanceof Error ? error.message : String(error)}`));
    await this.redeliver().catch(error => this.log(`redelivery error: ${error instanceof Error ? error.message : String(error)}`));
  }

  // Tenants whose license/module does not allow the WhatsApp area right now (same rule the API gate applies to /api/v1/whatsapp).
  private async unlicensed(tenantIds: string[]): Promise<Set<string>> {
    const denied = new Set<string>();
    if (tenantIds.length === 0) return denied;
    const [tenants, blocked] = await Promise.all([
      this.prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, license: true, modules: { select: { moduleKey: true, blocked: true, startsAt: true, endsAt: true } } } }),
      globallyBlockedModules(async () => (await this.prisma.saaSModule.findMany({ where: { blocked: true }, select: { key: true } })).map(item => item.key)),
    ]);
    for (const tenant of tenants) if (licenseDenial(tenant.license, effectiveModules(tenant.modules, blocked), '/api/v1/whatsapp')) denied.add(tenant.id);
    return denied;
  }

  // Histórico de conexões e quedas para o painel de monitoramento; falhar aqui nunca afeta a sessão.
  private async connectionEvent(tenantId: string, action: string, code?: number | null) {
    await this.prisma.auditLog.create({ data: { tenantId, action, entityType: 'WhatsappSession', entityId: tenantId, metadata: { code: code ?? null } } }).catch(() => undefined);
  }

  private async setSession(tenantId: string, data: Prisma.WhatsappSessionUpdateInput) {
    await this.prisma.whatsappSession.update({ where: { tenantId }, data }).catch(() => undefined);
  }

  private async connect(tenantId: string) {
    const transport = this.factory(tenantId);
    const entry: Live = { transport, connected: false, unconfirmedCloses: this.failures.get(tenantId) ?? 0, sentAt: [], chains: new Map(), storing: new Map(), counters: emptyCounters(), progressAt: Date.now(), heartbeatAt: 0 };
    this.live.set(tenantId, entry);
    await this.setSession(tenantId, { status: 'CONNECTING', qr: null });
    try {
      await transport.start({
        // Both handlers run inside Baileys' event emitter, which does not await them: a rejected promise here would be an
        // unhandled rejection and, in the API process (Node >= 15 default), end the whole server. They are caught here.
        onQr: qr => { entry.progressAt = Date.now(); void this.qrReady(tenantId, entry, qr).catch(error => this.log(`QR handling failed: ${error instanceof Error ? error.message : String(error)}`)); },
        onOpen: info => {
          entry.connected = true; entry.unconfirmedCloses = 0; entry.progressAt = entry.heartbeatAt = Date.now(); this.failures.delete(tenantId);
          this.log(`tenant ${tenantId} connected as ${info.phone}`);
          void this.connectionEvent(tenantId, 'WHATSAPP_CONNECTION_OPENED');
          void this.setSession(tenantId, { status: 'CONNECTED', qr: null, phone: info.phone, pushName: info.name, connectedAt: new Date(), heartbeatAt: new Date(), lastEventAt: new Date(), lastError: null });
          void resumeRecoverableOutbox(this.prisma, tenantId).catch(error => this.log(`could not resume failed messages: ${error instanceof Error ? error.message : String(error)}`));
        },
        onClose: info => { entry.progressAt = Date.now(); void this.handleClose(tenantId, entry, info).catch(error => this.log(`close handling failed: ${error instanceof Error ? error.message : String(error)}`)); },
        onMessage: message => this.receive(tenantId, entry, message),
        onOwnMessage: message => { void this.ownMessage(tenantId, message).catch(error => this.log(`could not record a message typed on the phone: ${error instanceof Error ? error.message : String(error)}`)); },
        onDelivery: update => { void this.delivery(tenantId, entry, update).catch(() => undefined); },
      });
    } catch (error) {
      this.live.delete(tenantId);
      await this.failConnection(tenantId, entry, error instanceof Error ? error.message : 'START_FAILED');
    }
  }

  private async failConnection(tenantId: string, entry: Live, reason: string) {
    const attempts = entry.unconfirmedCloses + 1;
    this.failures.set(tenantId, attempts);
    this.log(`tenant ${tenantId} could not connect (attempt ${attempts}): ${reason.slice(0, 200)}`);
    const row = await this.prisma.whatsappSession.findUnique({ where: { tenantId }, select: { viewedAt: true, phone: true } }).catch(() => null);
    // A number that was paired before is never given up: its pairing is still valid, WhatsApp or the network is just not answering for a while, and giving up would leave the
    // restaurant without its robot until someone noticed. "Paired" includes a link the phone accepted but whose first connection never completed here (the credentials are
    // saved at that moment). Only a number that never paired stops generating QR codes nobody reads — unless someone is still looking at the screen, in which case the
    // code keeps being renewed. The pairing screen opening again reconnects by itself.
    const paired = Boolean(row?.phone) || await hasPairing(this.prisma, tenantId);
    const viewing = Boolean(row?.viewedAt && Date.now() - row.viewedAt.getTime() < VIEWER_ACTIVE_MS);
    if (!paired && !entry.connected && attempts >= MAX_UNCONFIRMED_CLOSES && !viewing) {
      this.failures.delete(tenantId); this.retryAt.delete(tenantId);
      await this.setSession(tenantId, { desired: 'DISCONNECTED', status: 'DISCONNECTED', qr: null, lastError: `${QR_EXPIRED_NOTE} Clique em Conectar para gerar outro.` });
      return;
    }
    this.retryAt.set(tenantId, Date.now() + Math.min(paired ? 120_000 : 60_000, 2_000 * 2 ** Math.min(attempts, 6)));
    await this.setSession(tenantId, { status: 'CONNECTING', lastError: reason.slice(0, 300) });
  }

  // WhatsApp asks for a QR Code. For a number that was never paired that is the normal way in. For a number that WAS paired it means the saved pairing no longer works
  // (WhatsApp forgot it, or it cannot be read): reconnecting would only produce codes nobody expects, so the session is stopped and says so, ready for a new pairing.
  private async qrReady(tenantId: string, entry: Live, qr: string) {
    const row = await this.prisma.whatsappSession.findUnique({ where: { tenantId }, select: { phone: true } }).catch(() => null);
    const saved = await hasPairing(this.prisma, tenantId);
    if (!row?.phone && !saved) { await this.setSession(tenantId, { status: 'QR_READY', qr, lastError: null }); return; }
    if (this.live.get(tenantId) !== entry) return;
    this.live.delete(tenantId); await entry.transport.stop().catch(() => undefined);
    this.failures.delete(tenantId); this.retryAt.delete(tenantId);
    this.log(`tenant ${tenantId} WhatsApp asked for a new QR Code: the saved pairing no longer works`);
    // Credentials that claim a pairing WhatsApp refuses are useless: removed, so the next "Conectar" is a clean first pairing.
    if (saved) await wipeAllAuth(this.prisma, tenantId);
    await this.setSession(tenantId, { desired: 'DISCONNECTED', status: 'LOGGED_OUT', qr: null, phone: null, pushName: null, connectedAt: null, lastError: 'O pareamento deste número se perdeu (o WhatsApp pediu um novo QR Code). Clique em Conectar e leia o QR Code de novo.' });
  }

  private async handleClose(tenantId: string, entry: Live, info: { loggedOut: boolean; error?: string; code?: number | null }) {
    if (this.closing || this.live.get(tenantId) !== entry) return;
    this.live.delete(tenantId);
    await entry.transport.stop().catch(() => undefined);
    if (entry.connected) void this.connectionEvent(tenantId, 'WHATSAPP_CONNECTION_CLOSED', info.code ?? null);
    this.log(`tenant ${tenantId} connection closed (code=${info.code ?? 'n/a'} wasConnected=${entry.connected}${info.loggedOut ? ' loggedOut' : ''}${info.error ? ` reason="${redact(info.error).slice(0, 120)}"` : ''})`);
    if (info.loggedOut) {
      await wipeAllAuth(this.prisma, tenantId); this.failures.delete(tenantId); this.retryAt.delete(tenantId);
      this.log(`tenant ${tenantId} was logged out by WhatsApp (the linked device was removed): the saved pairing is discarded and a new QR Code is needed`);
      await this.setSession(tenantId, { desired: 'DISCONNECTED', status: 'LOGGED_OUT', qr: null, phone: null, pushName: null, connectedAt: null, lastError: 'O WhatsApp encerrou esta sessão (o aparelho foi desconectado em "Aparelhos conectados" no celular ou removido pelo próprio WhatsApp). Clique em Conectar e leia o QR Code de novo.' });
      return;
    }
    const note = closeNote(info.code, info.error)?.slice(0, 300) ?? null;
    // 515: WhatsApp asks for a fresh connection right after the phone accepted the QR Code. The pairing is done and this is the normal next step: it must neither count as a
    // failure (a few of those would stop the session at the very moment it was paired) nor wait.
    if (info.code === 515) { this.failures.delete(tenantId); this.retryAt.set(tenantId, Date.now() + 500); await this.setSession(tenantId, { status: 'CONNECTING', qr: null, lastError: null }); return; }
    // 440: another connection took this number over. Reconnecting at once would only start a tug of war between the two.
    if (entry.connected) { this.failures.delete(tenantId); this.retryAt.set(tenantId, Date.now() + (info.code === 440 ? 30_000 : 2_000)); await this.setSession(tenantId, { status: 'CONNECTING', lastError: note }); return; }
    await this.failConnection(tenantId, entry, note ?? 'CONNECTION_CLOSED');
  }

  // The AI attendant can take seconds per message: a few conversations run at once (the provider has its own rate limits), the rest wait their turn.
  private active = 0;
  private readonly waiters: (() => void)[] = [];
  private async withSlot<T>(work: () => Promise<T>): Promise<T> {
    const limit = Math.max(1, Number(process.env.WHATSAPP_PARALLEL_CHATS) || 4);
    // A waiter inherits the slot of whoever finishes, so the limit is never exceeded, not even for an instant.
    if (this.active >= limit) await new Promise<void>(resolve => this.waiters.push(resolve)); else this.active += 1;
    try { return await work(); } finally { const next = this.waiters.shift(); if (next) next(); else this.active -= 1; }
  }

  // The sends of the last minute: a number that sends too fast looks like spam to WhatsApp, so each restaurant's number has its own budget per minute.
  private recentSends(entry: Live) {
    const now = Date.now();
    entry.sentAt = entry.sentAt.filter(time => now - time < 60_000);
    return entry.sentAt;
  }

  // A reply waits for its turn in the budget. It does so inside its own customer's chain, never inside the manager loop (see processOutbox).
  private async throttle(entry: Live) {
    const recent = this.recentSends(entry);
    if (recent.length >= MAX_PER_MINUTE) await this.sleep(60_000 - (Date.now() - recent[0]) + 50);
    entry.sentAt.push(Date.now());
  }

  // A customer's message is stored the moment it arrives (one at a time, in arrival order) and answered when its turn comes: one customer's messages are handled
  // strictly in order, so a reply may rely on the previous one, and a burst of messages sent in pieces is answered once, together. Different customers run in parallel.
  // Every message is kept, however late it arrives (WhatsApp delivers what was queued while the connection was down); only a fresh one is answered by the robot.
  private receive(tenantId: string, entry: Live, message: InboundMessage) {
    const sentAtMs = message.timestamp ? message.timestamp * 1000 : null;
    const input: InboundInput = { tenantId, jid: message.jid, phone: message.phone, name: message.name, text: message.text, externalId: message.id, sentAt: sentAtMs ? new Date(sentAtMs) : null };
    const previousStore = entry.storing.get(message.jid) ?? Promise.resolve();
    const stored: Promise<StoredInbound | null> = previousStore.then(() => storeInbound(this.prisma, input)).then(saved => {
      if (saved) { entry.counters.stored += 1; entry.counters.lastStoredAt = Date.now(); void this.setSession(tenantId, { lastInboundAt: new Date() }); } else entry.counters.duplicates += 1;
      return saved;
    }).catch(error => { entry.counters.failures += 1; this.log(`could not store a message: ${error instanceof Error ? error.message : String(error)}`); return null; });
    const storeTail = stored.then(() => undefined);
    entry.storing.set(message.jid, storeTail);
    void storeTail.then(() => { if (entry.storing.get(message.jid) === storeTail) entry.storing.delete(message.jid); });
    void this.enqueue(entry, message.jid, async () => {
      const saved = await stored; if (!saved) return;
      const waitedMs = sentAtMs ? Math.max(0, Date.now() - sentAtMs) : 0;
      this.log(`tenant ${tenantId} customer message stored${message.offline ? ' (it was waiting while offline)' : ''}${waitedMs > 60_000 ? ` waited=${Math.round(waitedMs / 1000)}s` : ''}`);
      if (waitedMs > answerMaxAgeMs()) { entry.counters.stale += 1; await markInboundProcessed(this.prisma, tenantId, saved.rowId); this.log(`tenant ${tenantId} message is too old to be answered by the robot; it stays in the conversation for the staff`); return; }
      const receivedAt = Date.now() - waitedMs;
      await this.settle(entry, message.jid); await this.handle(tenantId, entry, input, saved, message.jid, receivedAt);
    });
  }

  // One customer's work (answering, retrying, delivering) runs strictly one piece after the other; a failure is counted and logged, never allowed to break the chain.
  private enqueue(entry: Live, jid: string, work: () => Promise<void>): Promise<void> {
    const previous = entry.chains.get(jid) ?? Promise.resolve();
    const next: Promise<void> = previous
      .then(work)
      .catch(error => { entry.counters.failures += 1; this.log(`message error: ${error instanceof Error ? error.message : String(error)}`); })
      .finally(() => { if (entry.chains.get(jid) === next) entry.chains.delete(jid); });
    entry.chains.set(jid, next);
    return next;
  }

  // People type in pieces ("quero reservar" ... "pra 4 pessoas"): wait a moment for the rest of the burst and for any piece still being stored, so the customer gets
  // one answer to everything they said. Outside the concurrency limit: waiting never holds a slot the AI attendant could use.
  private async settle(entry: Live, jid: string) {
    const wait = Math.max(0, Number(process.env.WHATSAPP_BATCH_WAIT_MS ?? 500) || 0);
    if (wait > 0) await this.sleep(wait);
    await entry.storing.get(jid);
  }

  // Answering (the AI attendant can take seconds) takes one of the few concurrency slots; delivering (the per-minute budget, the typing pause) never holds one.
  private async handle(tenantId: string, entry: Live, input: InboundInput, stored: StoredInbound, jid: string, receivedAt?: number) {
    const ids = await this.withSlot(() => this.answer(tenantId, entry, input, stored, jid));
    if (ids.length === 0) return;
    // Um pedido pode ter sido criado nesta resposta: os avisos dele saem já.
    this.wake();
    await this.deliver(tenantId, entry, jid, ids, receivedAt);
    if (receivedAt) this.log(`tenant ${tenantId} answered in ${Date.now() - receivedAt}ms (arrival to sent)`);
  }

  // Answers one stored customer message. The replies are written to the conversation first (status QUEUED) and only then is the customer message counted as handled:
  // from that moment a crash or a lost connection cannot lose the answer, it is delivered by `deliver` now or by `redeliver` as soon as the number is connected again.
  // Returns the conversation messages that are ready to be sent.
  private async answer(tenantId: string, entry: Live, input: InboundInput, stored: StoredInbound, jid: string): Promise<string[]> {
    await this.prisma.whatsappChatMessage.updateMany({ where: { id: stored.rowId, tenantId }, data: { attempts: { increment: 1 } } });
    const outcome = await answerInbound(this.prisma, input, stored, new Date(), { batch: true });
    if (!outcome.conversationId || outcome.replies.length === 0) { const silent = (entry.counters.silent ??= {}); silent[outcome.intent] = (silent[outcome.intent] ?? 0) + 1; await markInboundProcessed(this.prisma, tenantId, stored.rowId); this.log(`tenant ${tenantId} no reply sent (${outcome.intent})`); return []; }
    entry.counters.answered += 1;
    // All the replies and the "handled" mark are written together: either the customer's message is fully answered on paper, or it is still waiting to be handled.
    return this.prisma.$transaction(async tx => {
      const queued: string[] = [];
      for (const reply of outcome.replies) queued.push(await queueOutbound(tx, tenantId, outcome.conversationId!, reply, 'BOT', entry.transport.newMessageId?.() ?? newWhatsappId()));
      await markInboundProcessed(tx, tenantId, stored.rowId);
      return queued;
    });
  }

  // Sends replies that are already written to the conversation, in order. A failure keeps the reply queued (another try follows) and holds back the ones after it,
  // so the customer never receives the second answer before the first.
  private async deliver(tenantId: string, entry: Live, jid: string, rowIds: string[], receivedAt?: number) {
    const settings = await loadSettings(this.prisma, tenantId);
    for (const rowId of rowIds) {
      const row = await this.prisma.whatsappChatMessage.findFirst({ where: { id: rowId, tenantId, status: 'QUEUED' }, select: { id: true, body: true, externalId: true, attempts: true } });
      if (!row) continue;
      await this.throttle(entry);
      // O atraso configurado é um tempo MÍNIMO contado da chegada da mensagem, nunca somado ao processamento.
      const elapsed = receivedAt ? Date.now() - receivedAt : Number.POSITIVE_INFINITY;
      const typingMs = settings.whatsapp.humanizeTyping && elapsed < 2000 ? Math.min(800, 2000 - elapsed) : 0;
      const pause = settings.whatsapp.replyDelaySeconds * 1000 - elapsed - typingMs;
      if (pause > 0) await this.sleep(pause);
      let id: string | null;
      try {
        id = await entry.transport.sendText(jid, row.body, { typingMs, messageId: row.externalId ?? undefined });
      } catch (error) {
        entry.counters.failures += 1;
        const reason = error instanceof Error ? error.message : String(error);
        this.log(`reply failed (attempt ${row.attempts + 1}/${MAX_SEND_ATTEMPTS}): ${reason}`);
        if (row.attempts + 1 >= MAX_SEND_ATTEMPTS) await markOutboundFailed(this.prisma, tenantId, row.id, reason);
        else await this.prisma.whatsappChatMessage.update({ where: { id: row.id }, data: { attempts: { increment: 1 }, error: reason.slice(0, 300) } });
        break;
      }
      // From here the reply is out: a database hiccup while recording it must not turn it into a failed send. The row keeps its WhatsApp id, so if it stays queued the sweep
      // sends it again with the same id and the customer still sees it once.
      entry.counters.replies += 1; entry.counters.lastReplyAt = Date.now();
      await markOutboundSent(this.prisma, tenantId, row.id, id).catch(error => this.log(`a reply was sent but could not be recorded (it is sent again with the same id): ${error instanceof Error ? error.message : String(error)}`));
      void this.setSession(tenantId, { lastOutboundAt: new Date() });
    }
  }

  // Customer messages that nobody handled (the process stopped between storing and answering, or answering failed) are handled again, newest burst first answered as one.
  // A message is only taken back while it is still fresh, never while this process is already working on that customer, and never when a reply to it already exists.
  private async recoverInbound() {
    const now = Date.now();
    for (const [tenantId, entry] of [...this.live]) {
      if (!entry.connected) continue;
      const rows = await this.prisma.whatsappChatMessage.findMany({
        where: { tenantId, direction: 'IN', processedAt: null, attempts: { lt: MAX_HANDLING_ATTEMPTS }, createdAt: { gt: new Date(now - answerMaxAgeMs()), lt: new Date(now - RECOVER_AFTER_MS) } },
        orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, body: true, createdAt: true, conversation: { select: { id: true, jid: true, phone: true, name: true } } },
      });
      const byConversation = new Map<string, typeof rows>();
      for (const row of rows) byConversation.set(row.conversation.id, [...(byConversation.get(row.conversation.id) ?? []), row]);
      for (const group of byConversation.values()) {
        const latest = group[group.length - 1]; const { jid } = latest.conversation;
        if (entry.chains.has(jid) || entry.storing.has(jid)) continue;
        const answered = await this.prisma.whatsappChatMessage.findFirst({ where: { conversationId: latest.conversation.id, direction: 'OUT', source: { in: ['BOT', 'STAFF'] }, createdAt: { gt: latest.createdAt }, ...NOT_FAILED }, select: { id: true } });
        // The earlier messages of the burst are answered together with the newest one.
        await this.prisma.whatsappChatMessage.updateMany({ where: { id: { in: group.slice(0, -1).map(row => row.id) }, processedAt: null }, data: { processedAt: new Date() } });
        if (answered) { await markInboundProcessed(this.prisma, tenantId, latest.id); continue; }
        this.log(`tenant ${tenantId} a customer message was not handled yet: handling it now`);
        const input: InboundInput = { tenantId, jid, phone: latest.conversation.phone, name: latest.conversation.name, text: latest.body };
        const stored: StoredInbound = { conversationId: latest.conversation.id, rowId: latest.id, createdAt: latest.createdAt, text: latest.body };
        void this.enqueue(entry, jid, async () => { await this.settle(entry, jid); await this.handle(tenantId, entry, input, stored, jid); });
      }
    }
  }

  // Replies written to the conversation but not yet sent (the connection dropped, or sending failed) go out as soon as the number is connected; one that has waited too long
  // to still make sense is marked as failed instead of being sent hours later.
  private async redeliver() {
    const now = Date.now();
    for (const [tenantId, entry] of [...this.live]) {
      if (!entry.connected) continue;
      const rows = await this.prisma.whatsappChatMessage.findMany({
        where: { tenantId, direction: 'OUT', source: 'BOT', status: 'QUEUED', attempts: { lt: MAX_SEND_ATTEMPTS } },
        orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, createdAt: true, conversation: { select: { id: true, jid: true } } },
      });
      if (rows.length === 0) continue;
      // A reply the staff sent again ("Tentar de novo") belongs to the outbox, which has its own schedule: sending it here as well could deliver it twice.
      const owned = await this.outboxOwned(tenantId);
      const byConversation = new Map<string, typeof rows>();
      for (const row of rows) if (!owned.has(row.id)) byConversation.set(row.conversation.id, [...(byConversation.get(row.conversation.id) ?? []), row]);
      for (const group of byConversation.values()) {
        const { jid } = group[0].conversation;
        if (entry.chains.has(jid)) continue;
        const fresh: string[] = [];
        for (const row of group) {
          if (now - row.createdAt.getTime() > answerMaxAgeMs()) await markOutboundFailed(this.prisma, tenantId, row.id, 'EXPIRED'); else fresh.push(row.id);
        }
        if (fresh.length) void this.enqueue(entry, jid, () => this.deliver(tenantId, entry, jid, fresh));
      }
    }
  }

  // The conversation messages an outbox item is still going to send (a reply the staff sent again): the outbox decides when they go out, never the sweep above.
  private async outboxOwned(tenantId: string): Promise<Set<string>> {
    const pending = await this.prisma.whatsappMessage.findMany({ where: { tenantId, status: MessageStatus.QUEUED, template: 'free_text' }, select: { payload: true } });
    const ids = new Set<string>();
    for (const item of pending) {
      const id = item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload) ? (item.payload as Record<string, unknown>).chatMessageId : null;
      if (typeof id === 'string') ids.add(id);
    }
    return ids;
  }

  // Something the restaurant typed on its own phone (or another linked device) to a customer of the system: it belongs to the conversation, and a person is now talking, so the
  // robot steps back for the usual handoff time. Chats of the phone that never wrote to this system are not copied into it.
  private async ownMessage(tenantId: string, message: InboundMessage) {
    const conversation = await this.prisma.whatsappConversation.findUnique({ where: { tenantId_jid: { tenantId, jid: message.jid } }, select: { id: true } });
    if (!conversation) return;
    if (message.id && await this.prisma.whatsappChatMessage.findFirst({ where: { tenantId, externalId: message.id }, select: { id: true } })) return;
    const sentAt = message.timestamp ? new Date(Math.min(message.timestamp * 1000, Date.now())) : new Date();
    await this.prisma.whatsappChatMessage.create({ data: { tenantId, conversationId: conversation.id, direction: 'OUT', source: 'STAFF', body: message.text.slice(0, 4000), externalId: message.id, status: 'SENT', createdAt: sentAt } });
    const settings = await loadSettings(this.prisma, tenantId);
    const until = new Date(sentAt.getTime() + settings.whatsapp.handoffMinutes * 60_000);
    await this.prisma.whatsappConversation.update({ where: { id: conversation.id }, data: { lastMessageAt: sentAt, ...(until.getTime() > Date.now() ? { handoff: true, handoffUntil: until } : {}) } });
    this.log(`tenant ${tenantId} a message typed on the phone was added to the conversation`);
  }

  // What the customer's phone says about a message we sent: delivered, read. Or WhatsApp itself refusing it, which is a failure the staff must see (and a counted one).
  private async delivery(tenantId: string, entry: Live, update: DeliveryUpdate) {
    if (update.status === 'FAILED') {
      const refused = await this.prisma.whatsappChatMessage.updateMany({ where: { tenantId, direction: 'OUT', externalId: update.id, OR: [{ status: { in: ['QUEUED', 'SENT'] } }, { status: null }] }, data: { status: 'FAILED', error: refusalNote(update.error) } });
      if (refused.count > 0) { entry.counters.failures += 1; this.log(`tenant ${tenantId} WhatsApp refused a message of the conversation${update.error ? ` (error ${update.error})` : ''}: it is marked as failed`); }
      await this.prisma.whatsappMessage.updateMany({ where: { tenantId, providerRef: update.id, status: MessageStatus.SENT }, data: { status: MessageStatus.FAILED, errorCode: 'REJECTED', error: `WhatsApp refused${update.error ? `: ${update.error}` : ''}`, nextAttemptAt: null } }).catch(() => undefined);
      return;
    }
    await applyDeliveryStatus(this.prisma, tenantId, update.id, update.status);
  }

  // What each live session has really done since it started (for the health view): sockets opened, messages seen and why some were not kept, messages stored and answered.
  diagnostics(): SessionDiagnostics[] {
    return [...this.live.entries()].map(([tenantId, entry]) => ({ tenantId, connected: entry.connected, transport: entry.transport.stats?.() ?? emptyStats(), inbound: { ...entry.counters } }));
  }

  // Sends queued messages (automatic notices and staff replies) for tenants whose QR session is connected. A send that fails for a moment (the connection is being
  // re-established) is tried again after a short pause instead of being lost; only a message that cannot ever be sent (not on WhatsApp, template off…) fails at once.
  canSend(tenantId: string): boolean { return Boolean(this.live.get(tenantId)?.connected); }
  // Nothing may wait forever: a queued message that could not be delivered inside the TTL (number disconnected, session never came back) is closed as FAILED with
  // the reason visible in the history, instead of sitting in "queued" indefinitely.
  async expireStaleOutbox(onlyTenantId?: string, limit = 100) {
    const cutoff = new Date(Date.now() - MESSAGE_TTL_MS);
    const stale = await this.prisma.whatsappMessage.findMany({
      where: { status: MessageStatus.QUEUED, toPhone: { not: 'redacted' }, OR: [{ requeuedAt: null, createdAt: { lt: cutoff } }, { requeuedAt: { lt: cutoff } }], ...(onlyTenantId ? { tenantId: onlyTenantId } : {}) },
      select: { id: true, tenantId: true, payload: true, dedupKey: true }, orderBy: { createdAt: 'asc' }, take: limit,
    });
    let expired = 0;
    for (const message of stale) {
      const claimed = await this.prisma.whatsappMessage.updateMany({ where: { id: message.id, status: MessageStatus.QUEUED }, data: { status: MessageStatus.FAILED, error: 'EXPIRED', errorCode: 'EXPIRED', nextAttemptAt: null } });
      if (claimed.count !== 1) continue;
      expired += 1;
      await syncCampaignEventStatus(this.prisma, message, 'FAILED', describeDeliveryError('EXPIRED').message).catch(() => undefined);
      const payload = message.payload && typeof message.payload === 'object' ? message.payload as Record<string, unknown> : {};
      if (typeof payload.chatMessageId === 'string') await this.prisma.whatsappChatMessage.updateMany({ where: { id: payload.chatMessageId, tenantId: message.tenantId, status: 'QUEUED' }, data: { status: 'FAILED', error: 'EXPIRED' } });
    }
    return expired;
  }
  // Uma passagem por vez: o laço do gerenciador e um "Enviar" manual lendo a mesma linha QUEUED enviariam a mensagem duas vezes.
  private outboxChain: Promise<unknown> = Promise.resolve();
  processOutbox(limit = 20, onlyTenantId?: string): Promise<{ sent: number; failed: number }> {
    const run = this.outboxChain.then(() => this.drainOutbox(limit, onlyTenantId));
    this.outboxChain = run.catch(() => undefined);
    return run;
  }

  // Chamado assim que algo é gravado na fila, para não esperar o próximo ciclo.
  wake(): void {
    if (this.running && this.leader) void this.processOutbox().catch(error => this.log(`outbox error: ${error instanceof Error ? error.message : String(error)}`));
  }

  // Endereço WhatsApp do destinatário: a conversa que já existe com esse número vale mais que uma consulta; a consulta tenta com e sem o nono dígito.
  private async addressOf(tenantId: string, entry: Live, phone: string): Promise<string | null> {
    const variants = phoneVariants(phone);
    const known = await this.prisma.whatsappConversation.findFirst({ where: { tenantId, phone: { in: variants } }, orderBy: { lastMessageAt: 'desc' }, select: { jid: true } });
    if (known?.jid && /@(s\.whatsapp\.net|lid)$/.test(known.jid)) return known.jid;
    let failure: unknown = null;
    for (const digits of variants) {
      try { const jid = await entry.transport.resolveJid(digits); if (jid) return jid; }
      catch (error) { failure = error; }
    }
    if (failure) throw failure;
    return null;
  }

  private async drainOutbox(limit: number, onlyTenantId?: string) {
    await this.expireStaleOutbox(onlyTenantId).catch(() => 0);
    // A number that has used up its minute is left alone until a later pass (its messages stay queued): waiting here would hold the whole manager loop — every restaurant,
    // the reconnections and the heartbeats — for up to a minute.
    const hasBudget = (tenantId: string) => { const entry = this.live.get(tenantId); return Boolean(entry?.connected) && this.recentSends(entry!).length < MAX_PER_MINUTE; };
    const tenantIds = (onlyTenantId ? (this.canSend(onlyTenantId) ? [onlyTenantId] : []) : this.connectedTenantIds()).filter(hasBudget);
    if (tenantIds.length === 0) return { sent: 0, failed: 0 };
    const due: Prisma.WhatsappMessageWhereInput = { status: MessageStatus.QUEUED, tenantId: { in: tenantIds }, toPhone: { not: 'redacted' }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] };
    // Mensagens manuais, de pedido e de conversa passam na frente de disparos em massa.
    const bulk: Prisma.WhatsappMessageWhereInput[] = [{ dedupKey: { startsWith: 'campaign:' } }, { dedupKey: { startsWith: 'birthday:' } }];
    const urgent = await this.prisma.whatsappMessage.findMany({ where: { AND: [due, { OR: [{ dedupKey: null }, { NOT: { OR: bulk } }] }] }, orderBy: { createdAt: 'asc' }, take: limit });
    const rest = urgent.length < limit ? await this.prisma.whatsappMessage.findMany({ where: { AND: [due, { OR: bulk }] }, orderBy: { createdAt: 'asc' }, take: limit - urgent.length }) : [];
    const batch = [...urgent, ...rest];
    let sent = 0; let failed = 0;
    // The conversation shows the same fate as the outbox: a staff message typed in the panel is a chat message from the moment it is queued.
    const linkedChat = (message: { tenantId: string; payload: unknown }) => { const payload = message.payload && typeof message.payload === 'object' ? message.payload as Record<string, unknown> : {}; return typeof payload.chatMessageId === 'string' ? payload.chatMessageId : null; };
    const fail = async (message: { id: string; tenantId: string; payload: unknown; dedupKey?: string | null }, error: string) => {
      failed += 1;
      const info = describeDeliveryError(error);
      await this.prisma.whatsappMessage.update({ where: { id: message.id }, data: { status: MessageStatus.FAILED, error, errorCode: info.code, lastAttemptAt: new Date(), nextAttemptAt: null } });
      await syncCampaignEventStatus(this.prisma, message, 'FAILED', info.message);
      const chatId = linkedChat(message);
      if (chatId) await this.prisma.whatsappChatMessage.updateMany({ where: { id: chatId, tenantId: message.tenantId, status: 'QUEUED' }, data: { status: 'FAILED', error: info.message.slice(0, 300) } });
    };
    for (const message of batch) {
      const entry = this.live.get(message.tenantId);
      if (!entry?.connected) continue;
      const startedAt = message.requeuedAt ?? message.createdAt;
      if (Date.now() - startedAt.getTime() > MESSAGE_TTL_MS) { await fail(message, 'EXPIRED'); continue; }
      const payload = (message.payload && typeof message.payload === 'object' ? message.payload : {}) as Record<string, unknown>;
      // Linhas antigas com outro nome de template mas com o texto pronto (ex.: birthday_test) saem como texto livre.
      const freeText = message.template === 'free_text' || (!autoMessageDef(message.template) && message.template !== ACCOUNT_CODE_TEMPLATE && typeof payload.text === 'string');
      let body: string;
      if (freeText) body = String(payload.text ?? '').trim();
      else if (message.template === ACCOUNT_CODE_TEMPLATE) {
        // A login code is something the customer has just asked for: it does not depend on the automatic-message switches and is useless after a few minutes.
        if (Date.now() - message.createdAt.getTime() > CODE_WINDOW_MS * 2) { await fail(message, 'EXPIRED'); continue; }
        body = accessCodeText(payload);
      } else {
        const def = autoMessageDef(message.template);
        if (!def) { await fail(message, 'UNKNOWN_TEMPLATE'); continue; }
        const [settings, override] = await Promise.all([loadSettings(this.prisma, message.tenantId), this.prisma.whatsappAutoMessage.findUnique({ where: { tenantId_key: { tenantId: message.tenantId, key: def.key } } })]);
        if (!settings.whatsapp.autoMessagesEnabled || !(override ? override.enabled : def.defaultEnabled)) { await fail(message, 'DISABLED'); continue; }
        if (await isOptedOut(this.prisma, message.tenantId, message.toPhone)) { await fail(message, 'OPT_OUT'); continue; }
        body = renderStored(override?.body ?? def.defaultBody, { nome: payload.customerName ?? '', pedido: payload.orderCode ?? '', ...payload } as unknown as Record<string, string | number>);
      }
      if (!body) { await fail(message, 'EMPTY_MESSAGE'); continue; }
      const chatId = linkedChat(message);
      let jid: string | null; let messageId: string; let waId: string | null;
      try {
        // A reply typed in the panel already knows the exact WhatsApp address of the conversation (a private-number customer has no phone to look up).
        const knownJid = typeof payload.jid === 'string' && /^[0-9]+(:[0-9]+)?@(s\.whatsapp\.net|lid)$/.test(payload.jid) ? payload.jid : null;
        
        // Normalize phone number for WhatsApp (QR path uses Baileys JID resolution)
        const normalizedPhone = knownJid ? '' : toWhatsappDigits(message.toPhone);
        if (!knownJid && !normalizedPhone) {
          await fail(message, 'PHONE_NORMALIZATION_FAILED');
          continue;
        }
        
        jid = knownJid ?? await this.addressOf(message.tenantId, entry, message.toPhone);
        if (!jid) { await fail(message, 'NOT_ON_WHATSAPP'); continue; }
        if (!hasBudget(message.tenantId)) continue;
        entry.sentAt.push(Date.now());
        // The WhatsApp id is chosen and stored BEFORE the first attempt and kept for every retry (a timeout, a connection that dropped after the message left): sending again
        // with the same id cannot show the message twice. Without it each retry would be a brand-new message.
        messageId = message.providerRef ?? entry.transport.newMessageId?.() ?? newWhatsappId();
        if (message.providerRef !== messageId) await this.prisma.whatsappMessage.update({ where: { id: message.id }, data: { providerRef: messageId } });
        if (chatId) await this.prisma.whatsappChatMessage.updateMany({ where: { id: chatId, tenantId: message.tenantId, status: 'QUEUED' }, data: { externalId: messageId } });
        waId = await entry.transport.sendText(jid, body, { typingMs: 0, messageId });
      } catch (error) {
        const reason = (error instanceof Error ? error.message : 'SEND_FAILED').slice(0, 300);
        const outcome = await recordOutboxFailure(this.prisma, message, reason);
        if (outcome.status === 'FAILED') {
          this.log(`outbox message failed for good after ${outcome.attempts} attempts [${outcome.errorCode}]: ${reason}`);
          failed += 1;
        }
        continue;
      }
      // The message is out. What is recorded now is written in one transaction and can never schedule a second send by itself: if it fails, the next pass sends again with the
      // same id (the customer still sees it once) and records it then.
      try {
        await this.prisma.$transaction(async tx => {
          const now = new Date();
          const wasRecovered = message.attempts > 0 || Boolean(message.error) || Boolean(message.errorCode);
          await tx.whatsappMessage.update({ where: { id: message.id }, data: { status: MessageStatus.SENT, providerRef: waId ?? messageId, sentAt: now, error: null, errorCode: null, nextAttemptAt: null, lastAttemptAt: now, recoveredAt: wasRecovered ? (message.recoveredAt ?? now) : message.recoveredAt ?? null } });
          // A line already in the conversation (a reply typed in the panel) is updated; only a message without one (an automatic notice) gets its line now. Whether the line
          // exists decides it, not whether it was still "queued": a delivery receipt or a refusal may already have changed it.
          const linked = chatId ? await tx.whatsappChatMessage.findFirst({ where: { id: chatId, tenantId: message.tenantId }, select: { id: true } }) : null;
          if (linked) await markOutboundSent(tx, message.tenantId, linked.id, waId ?? messageId);
          else {
            const conversation = await findOrCreateConversation(tx, message.tenantId, jid, jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0] : null, null);
            await recordOutbound(tx, message.tenantId, conversation.id, body, freeText ? 'STAFF' : 'AUTO', waId ?? messageId);
          }
        });
        await syncCampaignEventStatus(this.prisma, message, 'SENT');
        void this.setSession(message.tenantId, { lastOutboundAt: new Date() });
        sent += 1;
      } catch (error) {
        this.log(`tenant ${message.tenantId} a message was sent but could not be recorded (it is sent again with the same id): ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { sent, failed };
  }
}

// Mode: unset/'auto' (default) lets both the API and the worker run a manager with leader election, so QR sessions work whichever of them is deployed;
// 'api' or 'worker' restricts it to one process; 'off' disables QR sessions.
export type SessionsMode = 'api' | 'worker' | 'auto' | 'off';
export function whatsappSessionsMode(env: NodeJS.ProcessEnv = process.env): SessionsMode {
  const value = env.WHATSAPP_SESSIONS_MODE;
  return value === 'api' || value === 'worker' || value === 'off' ? value : 'auto';
}
export const runsInApi = (mode = whatsappSessionsMode()) => mode === 'api' || mode === 'auto';
export const runsInWorker = (mode = whatsappSessionsMode()) => mode === 'worker' || mode === 'auto';

// The manager runs inside the API process by default: manual sends (report, campaign, birthday test…) call it directly so the message leaves now
// instead of waiting for the next loop pass.
let activeManager: WhatsappSessionManager | null = null;
export const setActiveWhatsappManager = (manager: WhatsappSessionManager | null) => { activeManager = manager; };
export const getActiveWhatsappManager = () => activeManager;
