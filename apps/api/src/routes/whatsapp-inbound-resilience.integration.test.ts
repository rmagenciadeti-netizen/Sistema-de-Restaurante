import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { saveSettingsSection } from '../lib/settings';
import { setAiProvider } from '../lib/ai-provider';
import { WhatsappSessionManager } from '../lib/whatsapp-sessions';
import { summarizeSessions } from '../lib/worker-health';
import type { InboundMessage, TransportHandlers, TransportStats, WaTransport } from '../lib/whatsapp-transport';
import { emptyStats } from '../lib/whatsapp-transport';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Kept apart from the other WhatsApp suites: its own process, its own rate limiter.
const enabled = process.env.RUN_DB_TESTS === '1';
const suffix = () => randomBytes(4).toString('hex');

class FakeTransport implements WaTransport {
  handlers!: TransportHandlers; sent: { jid: string; text: string }[] = []; counters: TransportStats = emptyStats();
  async start(handlers: TransportHandlers) { this.handlers = handlers; }
  async sendText(jid: string, text: string) { this.sent.push({ jid, text }); return `out-${this.sent.length}`; }
  async resolveJid(digits: string) { return `${digits}@s.whatsapp.net`; }
  async stop() { return undefined; }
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
  for (const tenant of [A, B]) await saveSettingsSection(prisma, tenant.id, 'whatsapp', { botEnabled: true, replyDelaySeconds: 0, humanizeTyping: false });
  const transports = new Map<string, FakeTransport>();
  const lockId = `lock-resilience-${id}`;
  const manager = new WhatsappSessionManager(prisma, { lockId, tenantIds: [A.id, B.id], identity: { pid: 4001, host: 'test' }, factory: tenantId => { const fake = new FakeTransport(); transports.set(tenantId, fake); return fake; }, sleep: async () => undefined, log: () => undefined });
  t.after(async () => {
    await manager.stop();
    await prisma.whatsappManager.deleteMany({ where: { id: lockId } });
    await prisma.tenant.deleteMany({ where: { id: { in: [A.id, B.id] } } });
    await prisma.$disconnect();
  });
  for (const tenant of [A, B]) await prisma.whatsappSession.upsert({ where: { tenantId: tenant.id }, create: { tenantId: tenant.id, desired: 'CONNECTED' }, update: { desired: 'CONNECTED' } });
  await manager.tick();
  const fakeA = transports.get(A.id)!; const fakeB = transports.get(B.id)!;
  assert.ok(fakeA && fakeB, 'one socket per restaurant');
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
});
