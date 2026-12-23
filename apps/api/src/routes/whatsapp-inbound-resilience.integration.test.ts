import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { saveSettingsSection } from '../lib/settings';
import { setAiProvider } from '../lib/ai-provider';
import { WhatsappSessionManager } from '../lib/whatsapp-sessions';
import { encryptAuth, hasPairing } from '../lib/whatsapp-auth-store';
import { summarizeSessions } from '../lib/worker-health';
import type { InboundMessage, TransportHandlers, TransportStats, WaTransport } from '../lib/whatsapp-transport';
import { emptyStats } from '../lib/whatsapp-transport';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Kept apart from the other WhatsApp suites: its own process, its own rate limiter.
const enabled = process.env.RUN_DB_TESTS === '1';
const suffix = () => randomBytes(4).toString('hex');

class FakeTransport implements WaTransport {
  handlers!: TransportHandlers; sent: { jid: string; text: string; messageId?: string }[] = []; counters: TransportStats = emptyStats(); failures: Error[] = []; stopped = false; private ids = 0;
  async start(handlers: TransportHandlers) { this.handlers = handlers; }
  async sendText(jid: string, text: string, options?: { messageId?: string }) {
    const failure = this.failures.shift(); if (failure) throw failure;
    this.sent.push({ jid, text, messageId: options?.messageId }); return options?.messageId ?? `out-${this.sent.length}`;
  }
  newMessageId() { this.ids += 1; return `FAKE${this.ids}`; }
  async resolveJid(digits: string) { return `${digits}@s.whatsapp.net`; }
  async stop() { this.stopped = true; }
  stats() { return this.counters; }
}
async function waitFor<T>(check: () => Promise<T | null | false | undefined>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const value = await check(); if (value) return value; if (Date.now() > end) throw new Error('waitFor timeout'); await new Promise(resolve => setTimeout(resolve, 25)); }
}
const seconds = (ago: number) => Math.floor(Date.now() / 1000) - ago;

test('inbound resilience: queued messages, private numbers, media, duplicates and isolation between restaurants', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'r'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
  process.env.WHATSAPP_BATCH_WAIT_MS = '0';
  setAiProvider(undefined);
  const id = suffix();
  const A = await prisma.tenant.create({ data: { name: `Fila A ${id}`, slug: `fila-a-${id}`, status: 'ACTIVE' } });
  const B = await prisma.tenant.create({ data: { name: `Fila B ${id}`, slug: `fila-b-${id}`, status: 'ACTIVE' } });
  // A restaurant whose number nobody asks to connect, but whose stored status still says "connected" (a leftover from before a restart).
  const C = await prisma.tenant.create({ data: { name: `Fila C ${id}`, slug: `fila-c-${id}`, status: 'ACTIVE' } });
  for (const tenant of [A, B]) await saveSettingsSection(prisma, tenant.id, 'whatsapp', { botEnabled: true, replyDelaySeconds: 0, humanizeTyping: false });
  const transports = new Map<string, FakeTransport>();
  const lockId = `lock-resilience-${id}`;
  const logs: string[] = [];
  const manager = new WhatsappSessionManager(prisma, { lockId, tenantIds: [A.id, B.id, C.id], identity: { pid: 4001, host: 'test' }, factory: tenantId => { const fake = new FakeTransport(); transports.set(tenantId, fake); return fake; }, sleep: async () => undefined, log: line => logs.push(line) });
  t.after(async () => {
    await manager.stop();
    await prisma.whatsappManager.deleteMany({ where: { id: lockId } });
    await prisma.tenant.deleteMany({ where: { id: { in: [A.id, B.id, C.id] } } });
    await prisma.$disconnect();
  });
  for (const tenant of [A, B]) await prisma.whatsappSession.upsert({ where: { tenantId: tenant.id }, create: { tenantId: tenant.id, desired: 'CONNECTED' }, update: { desired: 'CONNECTED' } });
  await prisma.whatsappSession.upsert({ where: { tenantId: C.id }, create: { tenantId: C.id, desired: 'DISCONNECTED', status: 'CONNECTED' }, update: { desired: 'DISCONNECTED', status: 'CONNECTED' } });
  await manager.tick();
  const fakeA = transports.get(A.id)!; const fakeB = transports.get(B.id)!;
  assert.ok(fakeA && fakeB, 'one socket per restaurant'); assert.equal(transports.has(C.id), false, 'and none for a restaurant nobody asks to connect');
  assert.equal((await prisma.whatsappSession.findUniqueOrThrow({ where: { tenantId: C.id } })).status, 'DISCONNECTED', 'a leftover "connected" status is corrected instead of shown as the truth');
  assert.ok(logs.some(line => line.startsWith('sessions=3 [') && line.includes(`${C.id.slice(0, 8)}:DISCONNECTED/CONNECTED`) && line.includes(`${A.id.slice(0, 8)}:CONNECTED/`)), 'the log says what the manager sees');
  fakeA.handlers.onOpen({ phone: '5566900001111', name: 'A' }); fakeB.handlers.onOpen({ phone: '5566900002222', name: 'B' });
  const message = (extra: Partial<InboundMessage>): InboundMessage => ({ jid: '5566111110001@s.whatsapp.net', phone: '5566111110001', name: 'Cliente', text: 'oi', id: `wa-${suffix()}`, timestamp: seconds(1), ...extra });
  const rows = (tenantId: string, jid: string, direction?: string) => prisma.whatsappChatMessage.findMany({ where: { tenantId, conversation: { jid }, ...(direction ? { direction } : {}) }, orderBy: { createdAt: 'asc' } });

  await t.test('a message that waited in WhatsApp\'s queue a few minutes is kept with the time the customer sent it and still answered', async () => {
    const jid = '5566111110001@s.whatsapp.net';
    fakeA.handlers.onMessage(message({ jid, text: 'olá, vocês estão abertos?', timestamp: seconds(300), offline: true }));
    await waitFor(async () => fakeA.sent.length > 0);
    const [inbound] = await rows(A.id, jid, 'IN');
    assert.ok(Math.abs(inbound.createdAt.getTime() - (Date.now() - 300_000)) < 5_000, 'the history shows when the customer wrote, not when it reached the server');
    assert.equal(await waitFor(async () => (await rows(A.id, jid, 'OUT')).length > 0), true, 'the reply is part of the history');
  });

  await t.test('a message that waited hours is kept for the staff, counted as unread and never answered by the robot', async () => {
    const jid = '5566111110002@s.whatsapp.net';
    const before = fakeA.sent.length;
    fakeA.handlers.onMessage(message({ jid, phone: '5566111110002', text: 'quero 3 pizzas pra ontem', timestamp: seconds(3 * 3600), offline: true }));
    const [inbound] = await waitFor(async () => { const found = await rows(A.id, jid, 'IN'); return found.length ? found : null; });
    assert.equal(inbound.body, 'quero 3 pizzas pra ontem');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(fakeA.sent.length, before, 'no automatic answer hours later');
    const conversation = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: A.id, jid } });
    assert.equal(conversation.unread, 1); assert.ok(Math.abs(conversation.lastMessageAt.getTime() - (Date.now() - 3 * 3_600_000)) < 5_000, 'an old chat does not look fresh');
  });

  await t.test('the same message delivered twice (live and from the queue) is stored and answered once', async () => {
    const jid = '5566111110003@s.whatsapp.net';
    const twice = message({ jid, phone: '5566111110003', text: 'horário de funcionamento', id: 'DUP-1' });
    fakeA.handlers.onMessage(twice); fakeA.handlers.onMessage({ ...twice, offline: true });
    await waitFor(async () => fakeA.sent.filter(entry => entry.jid === jid).length > 0);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal((await rows(A.id, jid, 'IN')).length, 1); assert.equal(fakeA.sent.filter(entry => entry.jid === jid).length, 1);
  });

  await t.test('a customer with a private number (LID) is answered at the LID, and the phone is filled in when it becomes known', async () => {
    const jid = '184467440737095@lid';
    fakeA.handlers.onMessage(message({ jid, phone: null, name: 'Cliente Privado', text: 'olá!', id: 'LID-1' }));
    await waitFor(async () => fakeA.sent.some(entry => entry.jid === jid));
    let conversation = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: A.id, jid } });
    assert.equal(conversation.phone, null); assert.equal(conversation.name, 'Cliente Privado');
    fakeA.handlers.onMessage(message({ jid, phone: '5566111119999', text: 'e o cardápio?', id: 'LID-2' }));
    await waitFor(async () => (await rows(A.id, jid, 'IN')).length === 2);
    conversation = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: A.id, jid } });
    assert.equal(conversation.phone, '5566111119999');
  });

  await t.test('an audio gets one polite note asking for text (not a second one), a sticker gets none, and both are in the history', async () => {
    const jid = '5566111110004@s.whatsapp.net';
    fakeA.handlers.onMessage(message({ jid, phone: '5566111110004', text: '[áudio]', media: 'audio', id: 'AUD-1' }));
    await waitFor(async () => fakeA.sent.some(entry => entry.jid === jid));
    assert.match(fakeA.sent.find(entry => entry.jid === jid)!.text, /não consigo ouvir áudios/);
    fakeA.handlers.onMessage(message({ jid, phone: '5566111110004', text: '[áudio]', media: 'audio', id: 'AUD-2' }));
    fakeA.handlers.onMessage(message({ jid, phone: '5566111110004', text: '[figurinha]', media: 'sticker', id: 'STK-1' }));
    await waitFor(async () => (await rows(A.id, jid, 'IN')).length === 3);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(fakeA.sent.filter(entry => entry.jid === jid).length, 1, 'the note is not repeated');
    assert.deepEqual((await rows(A.id, jid, 'IN')).map(row => row.body), ['[áudio]', '[áudio]', '[figurinha]']);
  });

  await t.test('restaurants never see each other\'s customers, even with the same WhatsApp address', async () => {
    const jid = '5566111110005@s.whatsapp.net';
    fakeA.handlers.onMessage(message({ jid, phone: '5566111110005', text: 'segredo da casa A', id: 'ISO-A' }));
    fakeB.handlers.onMessage(message({ jid, phone: '5566111110005', text: 'segredo da casa B', id: 'ISO-B' }));
    await waitFor(async () => (await rows(A.id, jid, 'IN')).length === 1 && (await rows(B.id, jid, 'IN')).length === 1);
    assert.equal((await rows(A.id, jid, 'IN'))[0].body, 'segredo da casa A'); assert.equal((await rows(B.id, jid, 'IN'))[0].body, 'segredo da casa B');
    assert.ok(!fakeA.sent.some(entry => /casa B/.test(entry.text)) && !fakeB.sent.some(entry => /casa A/.test(entry.text)));
    assert.equal(await prisma.whatsappConversation.count({ where: { jid } }), 2, 'one conversation per restaurant');
    // The same external id in two restaurants is not a duplicate.
    fakeA.handlers.onMessage(message({ jid: '5566111110006@s.whatsapp.net', text: 'oi', id: 'SAME-ID' })); fakeB.handlers.onMessage(message({ jid: '5566111110006@s.whatsapp.net', text: 'oi', id: 'SAME-ID' }));
    await waitFor(async () => (await prisma.whatsappChatMessage.count({ where: { externalId: 'SAME-ID' } })) === 2);
  });

  await t.test('the manager says what it really did: sockets, messages stored, answered and left for the staff', async () => {
    const diagnostics = manager.diagnostics();
    assert.equal(diagnostics.length, 2); assert.ok(diagnostics.every(item => item.connected));
    const a = diagnostics.find(item => item.tenantId === A.id)!;
    assert.ok(a.inbound.stored >= 9 && a.inbound.answered >= 4 && a.inbound.stale === 1 && a.inbound.duplicates >= 1 && a.inbound.failures === 0, JSON.stringify(a.inbound));
    const summary = summarizeSessions(diagnostics);
    assert.equal(summary.live, 2); assert.equal(summary.connected, 2); assert.equal(summary.failures, 0); assert.equal(summary.stale, 1);
    assert.equal(manager.loopAlive(), false, 'the loop is only alive while start() runs; tests tick by hand');
  });

  await t.test('a number that used up its minute does not hold the manager: its messages wait while the other restaurant\'s go out in the same pass', async () => {
    const live = (manager as unknown as { live: Map<string, { sentAt: number[] }> }).live;
    const queue = (tenantId: string, digits: string, text: string) => prisma.whatsappMessage.create({ data: { tenantId, toPhone: digits, template: 'free_text', payload: { text, jid: `${digits}@s.whatsapp.net` }, status: 'QUEUED' } });
    const waiting = await queue(A.id, '5566333330001', 'para a casa A'); await queue(B.id, '5566333330002', 'para a casa B');
    const toA = () => fakeA.sent.filter(entry => entry.jid === '5566333330001@s.whatsapp.net').length;
    const toB = () => fakeB.sent.filter(entry => entry.jid === '5566333330002@s.whatsapp.net').length;
    live.get(A.id)!.sentAt = Array.from({ length: 20 }, () => Date.now());
    try {
      await manager.processOutbox();
      assert.equal(toA(), 0, 'the number over its budget is left alone, not slept on');
      assert.equal(toB(), 1, 'the other restaurant is served in the same pass');
      assert.equal((await prisma.whatsappMessage.findUniqueOrThrow({ where: { id: waiting.id } })).status, 'QUEUED');
    } finally { live.get(A.id)!.sentAt = []; }
    await manager.processOutbox();
    assert.equal(toA(), 1, 'and it goes out as soon as the minute has passed');
  });

  await t.test('an outbox message can never touch another restaurant\'s conversation line, whatever its payload says', async () => {
    const jid = '5566333330003@s.whatsapp.net';
    const foreign = await prisma.whatsappConversation.create({ data: { tenantId: B.id, jid, phone: '5566333330003' } });
    const foreignLine = await prisma.whatsappChatMessage.create({ data: { tenantId: B.id, conversationId: foreign.id, direction: 'OUT', source: 'STAFF', body: 'mensagem da casa B', status: 'QUEUED' } });
    await prisma.whatsappMessage.create({ data: { tenantId: A.id, toPhone: '5566333330003', template: 'free_text', payload: { text: 'tentativa da casa A', chatMessageId: foreignLine.id, jid }, status: 'QUEUED' } });
    await manager.processOutbox();
    assert.deepEqual((await prisma.whatsappChatMessage.findUniqueOrThrow({ where: { id: foreignLine.id } })).status, 'QUEUED', 'the other restaurant\'s line is untouched');
    assert.equal((await prisma.whatsappChatMessage.findFirstOrThrow({ where: { tenantId: A.id, body: 'tentativa da casa A' } })).status, 'SENT', 'the sender gets its own line instead');
  });
});

test('durable pipeline: replies are written before they are sent, nothing is lost to a failure or a restart, and the panel shows what really happened', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'd'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 4).toString('base64');
  process.env.WHATSAPP_BATCH_WAIT_MS = '0';
  setAiProvider(undefined);
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, route: string, token: string, body?: unknown) => {
    const response = await fetch(base + route, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: (response.status === 204 ? null : await response.json().catch(() => null)) as any };
  };
  const id = suffix();
  const tenant = await prisma.tenant.create({ data: { name: `Durável ${id}`, slug: `duravel-${id}`, status: 'ACTIVE' } });
  const other = await prisma.tenant.create({ data: { name: `Outro ${id}`, slug: `outro-${id}`, status: 'ACTIVE' } });
  await saveSettingsSection(prisma, tenant.id, 'whatsapp', { botEnabled: true, replyDelaySeconds: 0, humanizeTyping: false, handoffMinutes: 30 });
  const token = async (tenantId: string, role: UserRole) => signAccessToken({ userId: (await prisma.user.create({ data: { tenantId, name: role, email: `${role}-${suffix()}@test.local`, passwordHash: 'x', role } })).id, tenantId, unitId: null, role });
  const admin = await token(tenant.id, UserRole.ADMIN); const otherAdmin = await token(other.id, UserRole.ADMIN);
  const lockId = `lock-durable-${id}`;
  let fake!: FakeTransport; let opened = 0;
  const manager = new WhatsappSessionManager(prisma, { lockId, tenantIds: [tenant.id], identity: { pid: 5001, host: 'test' }, factory: () => { fake = new FakeTransport(); opened += 1; return fake; }, sleep: async () => undefined, log: () => undefined });
  t.after(async () => {
    await manager.stop();
    await prisma.whatsappManager.deleteMany({ where: { id: lockId } });
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.tenant.deleteMany({ where: { id: { in: [tenant.id, other.id] } } });
    await prisma.$disconnect();
  });
  await prisma.whatsappSession.upsert({ where: { tenantId: tenant.id }, create: { tenantId: tenant.id, desired: 'CONNECTED' }, update: { desired: 'CONNECTED' } });
  await manager.tick();
  fake.handlers.onOpen({ phone: '5566900003333', name: 'Durável' });
  await waitFor(async () => (await prisma.whatsappSession.findUnique({ where: { tenantId: tenant.id } }))?.status === 'CONNECTED' && true);
  const message = (jid: string, extra: Partial<InboundMessage> = {}): InboundMessage => ({ jid, phone: jid.split('@')[0], name: 'Cliente', text: 'oi', id: `wa-${suffix()}`, timestamp: seconds(1), ...extra });
  const chat = (jid: string, direction?: string) => prisma.whatsappChatMessage.findMany({ where: { tenantId: tenant.id, conversation: { jid }, ...(direction ? { direction } : {}) }, orderBy: { createdAt: 'asc' } });

  await t.test('a reply is written before it is sent, keeps the same WhatsApp id when the first send fails, and is delivered once the connection works', async () => {
    const jid = '5566222220001@s.whatsapp.net';
    fake.failures.push(new Error('Connection Closed'));
    fake.handlers.onMessage(message(jid, { text: 'olá, bom dia' }));
    const queued = await waitFor(async () => (await chat(jid, 'OUT'))[0]);
    assert.equal(queued.status, 'QUEUED'); assert.equal(queued.externalId, 'FAKE1', 'the id is chosen and stored before the first attempt');
    await waitFor(async () => (await chat(jid, 'OUT'))[0].attempts === 1);
    assert.ok((await chat(jid, 'IN'))[0].processedAt, 'the customer message counts as handled once the reply is safe');
    assert.equal(fake.sent.length, 0);
    await manager.maintain(true);
    const sent = await waitFor(async () => { const [row] = await chat(jid, 'OUT'); return row.status === 'SENT' ? row : null; });
    assert.equal(sent.externalId, 'FAKE1'); assert.equal(fake.sent[0].messageId, 'FAKE1', 'sent again with the same id: it can never appear twice');
    assert.equal((await chat(jid, 'OUT')).length, 1, 'one reply, not two');
  });

  await t.test('the customer\'s phone reports delivery and reading; a late "delivered" never undoes "read"', async () => {
    const jid = '5566222220001@s.whatsapp.net';
    fake.handlers.onDelivery!({ id: 'FAKE1', status: 'DELIVERED' });
    await waitFor(async () => (await chat(jid, 'OUT'))[0].status === 'DELIVERED');
    fake.handlers.onDelivery!({ id: 'FAKE1', status: 'READ' });
    await waitFor(async () => (await chat(jid, 'OUT'))[0].status === 'READ');
    fake.handlers.onDelivery!({ id: 'FAKE1', status: 'DELIVERED' }); await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal((await chat(jid, 'OUT'))[0].status, 'READ');
    const shown = await call('GET', `/whatsapp/conversations/${(await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid } })).id}/messages`, admin);
    assert.deepEqual(shown.body.items.map((item: any) => [item.direction, item.status]), [['IN', null], ['OUT', 'READ']]);
  });

  await t.test('a reply that keeps failing is marked as failed with the reason, and "send again" brings it back to the queue and delivers it', async () => {
    const jid = '5566222220002@s.whatsapp.net';
    for (let index = 0; index < 4; index += 1) fake.failures.push(new Error('Timed Out'));
    fake.handlers.onMessage(message(jid, { text: 'qual o cardápio?' }));
    await waitFor(async () => (await chat(jid, 'OUT'))[0]?.attempts === 1);
    for (let index = 0; index < 3; index += 1) { await manager.maintain(true); await new Promise(resolve => setTimeout(resolve, 80)); }
    const failed = await waitFor(async () => { const [row] = await chat(jid, 'OUT'); return row.status === 'FAILED' ? row : null; });
    assert.equal(failed.error, 'Timed Out');
    const conversation = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid } });
    const view = (await call('GET', `/whatsapp/conversations/${conversation.id}/messages`, admin)).body.items.find((item: any) => item.id === failed.id);
    assert.deepEqual([view.status, view.error], ['FAILED', 'Timed Out']);
    assert.equal((await call('POST', `/whatsapp/conversations/${conversation.id}/messages/${failed.id}/retry`, otherAdmin)).status, 409, 'another restaurant cannot touch it');
    assert.equal((await call('POST', `/whatsapp/conversations/${conversation.id}/messages/${failed.id}/retry`, admin)).status, 202);
    assert.equal((await prisma.whatsappChatMessage.findUniqueOrThrow({ where: { id: failed.id } })).status, 'QUEUED');
    await manager.processOutbox();
    const delivered = await waitFor(async () => { const row = await prisma.whatsappChatMessage.findUniqueOrThrow({ where: { id: failed.id } }); return row.status === 'SENT' ? row : null; });
    assert.equal(delivered.error, null); assert.ok(fake.sent.some(entry => entry.jid === jid && entry.text === failed.body));
  });

  await t.test('a reply WhatsApp refuses after accepting it is shown as failed with the reason; one the phone already confirmed stays confirmed', async () => {
    const refusedJid = '5566222220006@s.whatsapp.net'; const confirmedJid = '5566222220007@s.whatsapp.net';
    fake.handlers.onMessage(message(refusedJid, { text: 'qual o cardápio?' }));
    fake.handlers.onMessage(message(confirmedJid, { text: 'qual o cardápio?' }));
    const sent = await waitFor(async () => { const [row] = await chat(refusedJid, 'OUT'); return row?.status === 'SENT' ? row : null; });
    const confirmed = await waitFor(async () => { const [row] = await chat(confirmedJid, 'OUT'); return row?.status === 'SENT' ? row : null; });
    const failuresBefore = manager.diagnostics()[0].inbound.failures;
    fake.handlers.onDelivery!({ id: confirmed.externalId!, status: 'DELIVERED' });
    await waitFor(async () => (await chat(confirmedJid, 'OUT'))[0].status === 'DELIVERED');
    fake.handlers.onDelivery!({ id: confirmed.externalId!, status: 'FAILED', error: '463' });
    fake.handlers.onDelivery!({ id: sent.externalId!, status: 'FAILED', error: '463' });
    const refused = await waitFor(async () => { const [row] = await chat(refusedJid, 'OUT'); return row.status === 'FAILED' ? row : null; });
    assert.match(refused.error ?? '', /O WhatsApp recusou a mensagem \(erro 463: .+\)/);
    assert.equal((await chat(confirmedJid, 'OUT'))[0].status, 'DELIVERED', 'a message the phone confirmed is never turned into a failure');
    assert.equal(manager.diagnostics()[0].inbound.failures, failuresBefore + 1, 'the refusal is counted once, as a failure');
    const conversation = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid: refusedJid } });
    const view = (await call('GET', `/whatsapp/conversations/${conversation.id}/messages`, admin)).body.items.find((item: any) => item.id === refused.id);
    assert.deepEqual([view.status, view.error], ['FAILED', refused.error]);
  });

  await t.test('a reply the staff sent again belongs to the outbox: the sweep that re-sends queued replies leaves it alone, so it can never go out twice', async () => {
    const jid = '5566222220008@s.whatsapp.net';
    const conversation = await prisma.whatsappConversation.create({ data: { tenantId: tenant.id, jid, phone: '5566222220008', name: 'Cliente' } });
    const row = await prisma.whatsappChatMessage.create({ data: { tenantId: tenant.id, conversationId: conversation.id, direction: 'OUT', source: 'BOT', body: 'Atendemos das 18h às 23h.', externalId: 'RETRY-1', status: 'QUEUED', attempts: 0 } });
    await prisma.whatsappMessage.create({ data: { tenantId: tenant.id, toPhone: '5566222220008', template: 'free_text', payload: { text: row.body, chatMessageId: row.id, jid }, status: 'QUEUED', nextAttemptAt: new Date(Date.now() + 60_000) } });
    const before = fake.sent.length;
    await manager.maintain(true); await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(fake.sent.length, before, 'the outbox item waits for its next attempt and owns the message');
    assert.equal((await prisma.whatsappChatMessage.findUniqueOrThrow({ where: { id: row.id } })).status, 'QUEUED');
    await prisma.whatsappMessage.deleteMany({ where: { tenantId: tenant.id, toPhone: '5566222220008' } });
    await manager.maintain(true);
    await waitFor(async () => (await prisma.whatsappChatMessage.findUniqueOrThrow({ where: { id: row.id } })).status === 'SENT' && true);
    assert.equal(fake.sent.length, before + 1, 'without an outbox item, the sweep delivers it');
  });

  await t.test('an outbox message keeps its WhatsApp id through every retry; a manual "send again" starts a new one', async () => {
    const jid = '5566222220009@s.whatsapp.net';
    const outbox = await prisma.whatsappMessage.create({ data: { tenantId: tenant.id, toPhone: '5566222220009', template: 'free_text', payload: { text: 'Seu pedido saiu para entrega.', jid }, status: 'QUEUED' } });
    fake.failures.push(new Error('SEND_TIMEOUT'));
    await manager.processOutbox();
    const first = await prisma.whatsappMessage.findUniqueOrThrow({ where: { id: outbox.id } });
    assert.deepEqual([first.status, first.attempts], ['QUEUED', 1]);
    assert.ok(first.providerRef, 'the id is chosen and stored before the first attempt');
    await prisma.whatsappMessage.update({ where: { id: outbox.id }, data: { nextAttemptAt: null } });
    const before = fake.sent.length;
    await manager.processOutbox();
    assert.equal(fake.sent.length, before + 1);
    assert.equal(fake.sent[before].messageId, first.providerRef, 'the retry carries the same id, so WhatsApp shows the message once');
    const done = await prisma.whatsappMessage.findUniqueOrThrow({ where: { id: outbox.id } });
    assert.deepEqual([done.status, done.providerRef], ['SENT', first.providerRef]);
    assert.equal((await chat(jid, 'OUT')).filter(row => row.body === 'Seu pedido saiu para entrega.').length, 1, 'one line in the conversation');
    const failed = await prisma.whatsappMessage.create({ data: { tenantId: tenant.id, toPhone: '5566222220009', template: 'free_text', payload: { text: 'de novo', jid }, status: 'FAILED', providerRef: 'OLD-ID', error: 'x' } });
    assert.equal((await call('POST', `/whatsapp/outbox/${failed.id}/retry`, admin)).status, 204);
    const again = await prisma.whatsappMessage.findUniqueOrThrow({ where: { id: failed.id } });
    assert.deepEqual([again.status, again.providerRef, again.attempts], ['QUEUED', null, 0]);
    await prisma.whatsappMessage.delete({ where: { id: failed.id } });
  });

  await t.test('a message that went out is never sent under a new id because recording it failed: it goes again with the same id and is recorded once', async () => {
    const jid = '5566222220010@s.whatsapp.net';
    const outbox = await prisma.whatsappMessage.create({ data: { tenantId: tenant.id, toPhone: '5566222220010', template: 'free_text', payload: { text: 'Sua mesa está pronta.', jid }, status: 'QUEUED' } });
    const original = prisma.$transaction.bind(prisma); let hiccups = 1;
    (prisma as unknown as Record<string, unknown>).$transaction = async (...args: unknown[]) => { if (hiccups > 0) { hiccups -= 1; throw new Error('database hiccup'); } return (original as (...inner: unknown[]) => unknown)(...args); };
    try { await manager.processOutbox(); } finally { delete (prisma as unknown as Record<string, unknown>).$transaction; }
    assert.equal((await prisma.whatsappMessage.findUniqueOrThrow({ where: { id: outbox.id } })).status, 'QUEUED', 'not recorded yet, so it is picked up again');
    assert.equal(fake.sent.filter(entry => entry.jid === jid).length, 1);
    await manager.processOutbox();
    const copies = fake.sent.filter(entry => entry.jid === jid);
    assert.equal(copies.length, 2); assert.equal(copies[0].messageId, copies[1].messageId, 'both carry the same id');
    assert.equal((await prisma.whatsappMessage.findUniqueOrThrow({ where: { id: outbox.id } })).status, 'SENT');
    assert.equal((await chat(jid, 'OUT')).length, 1, 'recorded once');
  });

  await t.test('a receipt that arrives while a message is still being recorded never creates a second line for it', async () => {
    const jid = '5566222220011@s.whatsapp.net';
    const conversation = await prisma.whatsappConversation.create({ data: { tenantId: tenant.id, jid, phone: '5566222220011', name: 'Cliente' } });
    const line = await prisma.whatsappChatMessage.create({ data: { tenantId: tenant.id, conversationId: conversation.id, direction: 'OUT', source: 'STAFF', body: 'Já estamos a caminho.', status: 'QUEUED' } });
    await prisma.whatsappMessage.create({ data: { tenantId: tenant.id, toPhone: '5566222220011', template: 'free_text', payload: { text: line.body, chatMessageId: line.id, jid }, status: 'QUEUED' } });
    const original = fake.sendText.bind(fake);
    fake.sendText = async (target: string, text: string, options?: { messageId?: string }) => {
      const sentId = await original(target, text, options);
      fake.handlers.onDelivery!({ id: options!.messageId!, status: 'DELIVERED' });
      await waitFor(async () => (await prisma.whatsappChatMessage.findUniqueOrThrow({ where: { id: line.id } })).status === 'DELIVERED');
      return sentId;
    };
    try { await manager.processOutbox(); } finally { fake.sendText = original; }
    const lines = await chat(jid, 'OUT');
    assert.equal(lines.length, 1, 'one line for one message');
    assert.equal(lines[0].status, 'DELIVERED');
  });

  await t.test('after a crash, a customer message nobody handled is answered; one already answered, or too old, is not', async () => {
    const jid = '5566222220003@s.whatsapp.net';
    const conversation = await prisma.whatsappConversation.create({ data: { tenantId: tenant.id, jid, phone: '5566222220003', name: 'Cliente' } });
    const ago = (ms: number) => new Date(Date.now() - ms);
    await prisma.whatsappChatMessage.create({ data: { tenantId: tenant.id, conversationId: conversation.id, direction: 'IN', source: 'CUSTOMER', body: 'olá, qual o horário?', externalId: 'CRASH-1', createdAt: ago(90_000) } });
    const answeredJid = '5566222220004@s.whatsapp.net';
    const answeredConversation = await prisma.whatsappConversation.create({ data: { tenantId: tenant.id, jid: answeredJid, phone: '5566222220004' } });
    await prisma.whatsappChatMessage.create({ data: { tenantId: tenant.id, conversationId: answeredConversation.id, direction: 'IN', source: 'CUSTOMER', body: 'oi', externalId: 'CRASH-2', createdAt: ago(80_000) } });
    await prisma.whatsappChatMessage.create({ data: { tenantId: tenant.id, conversationId: answeredConversation.id, direction: 'OUT', source: 'BOT', body: 'Olá!', createdAt: ago(70_000) } });
    const oldJid = '5566222220005@s.whatsapp.net';
    const oldConversation = await prisma.whatsappConversation.create({ data: { tenantId: tenant.id, jid: oldJid, phone: '5566222220005' } });
    await prisma.whatsappChatMessage.create({ data: { tenantId: tenant.id, conversationId: oldConversation.id, direction: 'IN', source: 'CUSTOMER', body: 'oi, alguém?', externalId: 'CRASH-3', createdAt: ago(3 * 3_600_000) } });
    const before = fake.sent.length;
    await manager.maintain(true);
    await waitFor(async () => (await chat(jid, 'OUT')).some(row => row.status === 'SENT'));
    assert.ok(fake.sent.slice(before).some(entry => entry.jid === jid), 'the forgotten customer gets an answer');
    assert.ok((await chat(jid, 'IN'))[0].processedAt);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(fake.sent.filter(entry => entry.jid === answeredJid || entry.jid === oldJid).length, 0, 'no second answer to an answered message, no answer hours later');
    assert.ok((await chat(answeredJid, 'IN'))[0].processedAt, 'an answered message is closed, not retried');
    await manager.maintain(true); await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal((await chat(jid, 'OUT')).length, 1, 'and recovery itself never answers twice');
  });

  await t.test('something typed on the restaurant\'s own phone joins the conversation and pauses the robot; the echo of the robot\'s own message and chats the system never saw are ignored', async () => {
    const jid = '5566222220001@s.whatsapp.net';
    const before = (await chat(jid)).length;
    fake.handlers.onOwnMessage!({ jid, phone: '5566222220001', name: null, text: 'Aqui é o João, já te ajudo!', id: 'PHONE-1', timestamp: seconds(1) });
    await waitFor(async () => (await chat(jid)).length === before + 1);
    const typed = (await chat(jid, 'OUT')).find(row => row.externalId === 'PHONE-1')!;
    assert.equal(typed.source, 'STAFF'); assert.equal(typed.status, 'SENT');
    const conversation = await prisma.whatsappConversation.findFirstOrThrow({ where: { tenantId: tenant.id, jid } });
    assert.equal(conversation.handoff, true); assert.ok(conversation.handoffUntil && conversation.handoffUntil.getTime() > Date.now());
    fake.handlers.onOwnMessage!({ jid, phone: null, name: null, text: 'eco do robô', id: 'FAKE1', timestamp: seconds(1) });
    fake.handlers.onOwnMessage!({ jid: '5566000000000@s.whatsapp.net', phone: null, name: null, text: 'conversa pessoal', id: 'PRIVATE-1', timestamp: seconds(1) });
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal((await chat(jid)).length, before + 1); assert.equal(await prisma.whatsappConversation.count({ where: { tenantId: tenant.id, jid: '5566000000000@s.whatsapp.net' } }), 0);
    const sentBefore = fake.sent.length;
    fake.handlers.onMessage(message(jid, { text: 'valeu João!' }));
    await waitFor(async () => (await chat(jid, 'IN')).length === 2);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(fake.sent.length, sentBefore, 'a person is talking: the robot stays quiet');
    await waitFor(async () => (manager.diagnostics().find(item => item.tenantId === tenant.id)?.inbound.silent?.handoff_active ?? 0) >= 1);
  });

  await t.test('a message typed in the panel is "sending" at once, retried with a pause after a hiccup, sent with its own id and answered at the private-number address too', async () => {
    const jid = '184467440737099@lid';
    const conversation = await prisma.whatsappConversation.create({ data: { tenantId: tenant.id, jid, phone: null, name: 'Cliente Privado' } });
    const posted = await call('POST', `/whatsapp/conversations/${conversation.id}/messages`, admin, { text: 'Seu pedido já saiu!' });
    assert.equal(posted.status, 202, 'a contact without a phone number can be answered');
    assert.equal(posted.body.message.status, 'QUEUED');
    fake.failures.push(new Error('Connection Closed'));
    await manager.processOutbox();
    const outbox = await prisma.whatsappMessage.findFirstOrThrow({ where: { tenantId: tenant.id, toPhone: '184467440737099' } });
    assert.equal(outbox.status, 'QUEUED'); assert.equal(outbox.attempts, 1); assert.ok(outbox.nextAttemptAt && outbox.nextAttemptAt.getTime() > Date.now(), 'waits before trying again');
    assert.equal((await prisma.whatsappChatMessage.findUniqueOrThrow({ where: { id: posted.body.message.id } })).status, 'QUEUED');
    await manager.processOutbox(); assert.equal(fake.sent.filter(entry => entry.jid === jid).length, 0, 'not before the pause is over');
    await prisma.whatsappMessage.update({ where: { id: outbox.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await manager.processOutbox();
    const row = await prisma.whatsappChatMessage.findUniqueOrThrow({ where: { id: posted.body.message.id } });
    assert.equal(row.status, 'SENT'); assert.equal(fake.sent.at(-1)!.jid, jid); assert.equal(fake.sent.at(-1)!.messageId, row.externalId);
    assert.equal((await prisma.whatsappMessage.findUniqueOrThrow({ where: { id: outbox.id } })).status, 'SENT');
    assert.equal(await prisma.whatsappChatMessage.count({ where: { conversationId: conversation.id } }), 1, 'the panel message is one bubble, not a copy per step');
    // A message that cannot be sent at all fails at once and the bubble says so.
    const second = await call('POST', `/whatsapp/conversations/${conversation.id}/messages`, admin, { text: 'sem número' });
    await prisma.whatsappMessage.updateMany({ where: { tenantId: tenant.id, status: 'QUEUED' }, data: { createdAt: new Date(Date.now() - 2 * 3_600_000) } });
    await manager.processOutbox();
    const expired = await prisma.whatsappChatMessage.findUniqueOrThrow({ where: { id: second.body.message.id } });
    assert.deepEqual([expired.status, expired.error], ['FAILED', 'EXPIRED']);
  });

  await t.test('the number proves it is alive: heartbeat, last customer message and last reply are saved by the manager', async () => {
    await prisma.whatsappSession.update({ where: { tenantId: tenant.id }, data: { heartbeatAt: null } });
    await manager.maintain(true);
    const row = await prisma.whatsappSession.findUniqueOrThrow({ where: { tenantId: tenant.id } });
    assert.ok(row.heartbeatAt && row.lastInboundAt && row.lastOutboundAt && row.status === 'CONNECTED');
    const view = (await call('GET', '/whatsapp/session', admin)).body;
    assert.ok(view.lastInboundAt && view.lastOutboundAt, 'and the panel can show them');
  });

  await t.test('a socket that never opens is dropped and opened again', async () => {
    const live = (manager as any).live.get(tenant.id);
    live.connected = false; live.progressAt = Date.now() - 5 * 60_000;
    const first = fake; const before = opened;
    await manager.maintain(true);
    assert.equal(first.stopped, true);
    (manager as any).retryAt.clear();
    await manager.tick();
    assert.equal(opened, before + 1, 'a fresh socket is opened');
  });
});

test('connection policy: a paired number is never given up, a lost pairing is reported, and numbers an earlier version abandoned are resumed', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'p'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64');
  setAiProvider(undefined);
  const id = suffix();
  const make = async (label: string) => prisma.tenant.create({ data: { name: `${label} ${id}`, slug: `${label}-${id}`, status: 'ACTIVE' } });
  const paired = await make('par-a'); const fresh = await make('par-b'); const lost = await make('par-c'); const abandoned = await make('par-d'); const stranger = await make('par-e'); const chosen = await make('par-f');
  // `linked`: the phone accepted the QR Code (the pairing was saved) but the first connection never completed and an earlier version gave up. `scanned`: a pairing in progress.
  const linked = await make('par-g'); const scanned = await make('par-h'); const invalid = await make('par-i');
  // `removed`: WhatsApp itself ended a connected, paired session (the linked device was removed).
  const removed = await make('par-j');
  const all = [paired, fresh, lost, abandoned, stranger, chosen, linked, scanned, invalid, removed];
  const lockId = `lock-policy-${id}`;
  const made = new Map<string, FakeTransport[]>(); const logs: string[] = [];
  const manager = new WhatsappSessionManager(prisma, { lockId, tenantIds: all.map(tenant => tenant.id), identity: { pid: 6001, host: 'test' }, factory: tenantId => { const fake = new FakeTransport(); made.set(tenantId, [...(made.get(tenantId) ?? []), fake]); return fake; }, sleep: async () => undefined, log: line => logs.push(line) });
  t.after(async () => {
    await manager.stop();
    await prisma.whatsappManager.deleteMany({ where: { id: lockId } });
    await prisma.tenant.deleteMany({ where: { id: { in: all.map(tenant => tenant.id) } } });
    await prisma.$disconnect();
  });
  const GAVE_UP = 'O QR Code expirou sem ser lido. Clique em Conectar para gerar outro.';
  const session = (tenantId: string) => prisma.whatsappSession.findUniqueOrThrow({ where: { tenantId } });
  const upsert = (tenantId: string, data: object) => prisma.whatsappSession.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });
  await upsert(paired.id, { desired: 'CONNECTED', status: 'CONNECTED', phone: '5566900004444' });
  await upsert(fresh.id, { desired: 'CONNECTED' });
  await upsert(lost.id, { desired: 'CONNECTED', status: 'CONNECTED', phone: '5566900005555' });
  await upsert(abandoned.id, { desired: 'DISCONNECTED', status: 'DISCONNECTED', phone: '5566900006666', lastError: GAVE_UP });
  await upsert(stranger.id, { desired: 'DISCONNECTED', status: 'DISCONNECTED', phone: null, lastError: GAVE_UP });
  await upsert(chosen.id, { desired: 'DISCONNECTED', status: 'DISCONNECTED', phone: '5566900007777', lastError: null });
  const saveCreds = (tenantId: string, creds: object) => prisma.whatsappAuthKey.upsert({ where: { tenantId_name: { tenantId, name: 'creds' } }, create: { tenantId, name: 'creds', value: encryptAuth(JSON.stringify(creds)) }, update: { value: encryptAuth(JSON.stringify(creds)) } });
  await saveCreds(linked.id, { me: { id: '5566900008888:7@s.whatsapp.net' } });
  await upsert(linked.id, { desired: 'DISCONNECTED', status: 'DISCONNECTED', phone: null, lastError: GAVE_UP });
  await upsert(scanned.id, { desired: 'CONNECTED' });
  await saveCreds(invalid.id, { me: { id: '5566900009999:7@s.whatsapp.net' } });
  await upsert(invalid.id, { desired: 'CONNECTED' });
  await saveCreds(removed.id, { me: { id: '5566900010000:7@s.whatsapp.net' } });
  await upsert(removed.id, { desired: 'CONNECTED', status: 'CONNECTED', phone: '5566900010000' });
  await manager.tick();

  await t.test('a number paired before keeps being retried after any number of failed attempts; one never paired stops generating codes nobody reads', async () => {
    for (let round = 0; round < 8; round += 1) {
      for (const tenant of [paired, fresh]) { const list = made.get(tenant.id); const live = list?.[list.length - 1]; if (live && !live.stopped) live.handlers.onClose({ loggedOut: false, error: 'Connection Failure', code: 428 }); }
      await new Promise(resolve => setTimeout(resolve, 60));
      (manager as any).retryAt.clear(); await manager.tick();
    }
    assert.deepEqual([(await session(paired.id)).desired, (await session(paired.id)).status], ['CONNECTED', 'CONNECTING'], 'still asked to be connected, never "expired"');
    assert.ok(made.get(paired.id)!.length >= 8, 'and a new connection was attempted every time');
    assert.equal((await session(fresh.id)).desired, 'DISCONNECTED', 'a number that never paired stops after a few cycles');
    assert.match((await session(fresh.id)).lastError ?? '', /QR Code expirou/);
  });

  await t.test('when WhatsApp asks a paired number for a QR Code the pairing is lost: the session says so and is ready to pair again', async () => {
    const live = made.get(lost.id)![0];
    live.handlers.onQr('2@a-code-for-a-pairing-that-is-gone');
    await waitFor(async () => (await session(lost.id)).status === 'LOGGED_OUT' && true);
    const row = await session(lost.id);
    assert.equal(row.desired, 'DISCONNECTED'); assert.equal(row.phone, null); assert.equal(row.qr, null); assert.match(row.lastError ?? '', /pareamento deste número se perdeu/); assert.equal(live.stopped, true);
    // The owner presses "Conectar": now it is a normal first pairing and the code is shown.
    await upsert(lost.id, { desired: 'CONNECTED', status: 'CONNECTING', lastError: null });
    await manager.tick();
    const again = made.get(lost.id)!.at(-1)!;
    again.handlers.onQr('2@a-fresh-code');
    assert.equal((await waitFor(async () => { const view = await session(lost.id); return view.status === 'QR_READY' ? view : null; })).qr, '2@a-fresh-code');
  });

  await t.test('a paired number that an earlier version gave up on is connected again once; a never-paired one and one the owner disconnected stay as they are', async () => {
    assert.equal(made.get(abandoned.id)?.length, 1, 'the abandoned pairing was resumed');
    assert.deepEqual([(await session(abandoned.id)).desired, (await session(abandoned.id)).lastError], ['CONNECTED', null]);
    assert.ok(logs.some(line => line.includes(`tenant ${abandoned.id} was given up by an earlier version`)));
    assert.equal(made.get(stranger.id), undefined); assert.equal((await session(stranger.id)).desired, 'DISCONNECTED');
    assert.equal(made.get(chosen.id), undefined); assert.equal((await session(chosen.id)).desired, 'DISCONNECTED', 'a deliberate disconnect is respected');
  });

  await t.test('a link the phone accepted but whose first connection never completed is resumed with the saved pairing; WhatsApp\'s "restart" right after a scan is not a failure', async () => {
    assert.equal(made.get(linked.id)?.length, 1, 'resumed although the number was never reported as open');
    assert.deepEqual([(await session(linked.id)).desired, (await session(linked.id)).lastError], ['CONNECTED', null]);
    // A fresh pairing: QR shown, scanned, and WhatsApp closes with 515 again and again (restart required). It must reconnect each time and never be given up.
    for (let round = 0; round < 8; round += 1) {
      const list = made.get(scanned.id)!; const live = list[list.length - 1];
      live.handlers.onQr('2@scan-me'); live.handlers.onClose({ loggedOut: false, error: 'Stream Errored (restart required)', code: 515 });
      await new Promise(resolve => setTimeout(resolve, 60));
      assert.ok(((manager as any).retryAt.get(scanned.id) ?? 0) - Date.now() <= 600, 'the next connection is due within a moment, not after a back-off');
      (manager as any).retryAt.clear(); await manager.tick();
    }
    assert.equal((await session(scanned.id)).desired, 'CONNECTED', 'never given up while the pairing completes');
    assert.ok(made.get(scanned.id)!.length >= 8, 'and reconnected every time');
  });

  await t.test('saved credentials that WhatsApp refuses (it asks for a QR Code) are removed so the next "Conectar" is a clean first pairing', async () => {
    const live = made.get(invalid.id)![0];
    assert.equal(await prisma.whatsappAuthKey.count({ where: { tenantId: invalid.id } }), 1);
    live.handlers.onQr('2@code');
    await waitFor(async () => (await session(invalid.id)).status === 'LOGGED_OUT' && true);
    assert.equal(await prisma.whatsappAuthKey.count({ where: { tenantId: invalid.id } }), 0, 'the useless pairing is gone');
    assert.equal(await hasPairing(prisma, invalid.id), false);
  });

  await t.test('WhatsApp itself ends a connected session (401, the linked device was removed): the saved pairing is discarded, nothing reconnects by itself, the history stays, and "Conectar" starts a clean first pairing', async () => {
    const live = made.get(removed.id)![0];
    live.handlers.onOpen({ phone: '5566900010000', name: 'Removida' });
    await waitFor(async () => (await session(removed.id)).status === 'CONNECTED' && true);
    const conversation = await prisma.whatsappConversation.create({ data: { tenantId: removed.id, jid: '5566111117777@s.whatsapp.net', phone: '5566111117777', name: 'Cliente' } });
    await prisma.whatsappChatMessage.create({ data: { tenantId: removed.id, conversationId: conversation.id, direction: 'IN', source: 'CUSTOMER', body: 'oi', processedAt: new Date() } });
    live.handlers.onClose({ loggedOut: true, code: 401, error: 'Stream Errored (conflict)' });
    const row = await waitFor(async () => { const view = await session(removed.id); return view.status === 'LOGGED_OUT' ? view : null; });
    assert.deepEqual([row.desired, row.phone, row.qr], ['DISCONNECTED', null, null]);
    assert.match(row.lastError ?? '', /O WhatsApp encerrou esta sessão/);
    assert.equal(live.stopped, true);
    assert.equal(await prisma.whatsappAuthKey.count({ where: { tenantId: removed.id } }), 0, 'the saved pairing is discarded');
    assert.equal(await prisma.whatsappChatMessage.count({ where: { tenantId: removed.id } }), 1, 'the conversation history stays');
    const attempts = made.get(removed.id)!.length;
    await manager.tick(); await manager.tick();
    assert.equal(made.get(removed.id)!.length, attempts, 'nothing reconnects by itself: it would only produce QR Codes nobody expects');
    // The owner presses "Conectar": a clean first pairing — the code is shown, and the new scan connects the number.
    await upsert(removed.id, { desired: 'CONNECTED', status: 'CONNECTING', lastError: null });
    await manager.tick();
    const again = made.get(removed.id)!.at(-1)!;
    assert.equal(made.get(removed.id)!.length, attempts + 1, 'one new socket');
    again.handlers.onQr('2@brand-new-code');
    assert.equal((await waitFor(async () => { const view = await session(removed.id); return view.status === 'QR_READY' ? view : null; })).qr, '2@brand-new-code');
    again.handlers.onOpen({ phone: '5566900010000', name: 'Removida' });
    const connected = await waitFor(async () => { const view = await session(removed.id); return view.status === 'CONNECTED' ? view : null; });
    assert.deepEqual([connected.phone, connected.qr], ['5566900010000', null]);
  });
});
