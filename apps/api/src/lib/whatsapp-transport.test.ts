import test from 'node:test';
import assert from 'node:assert/strict';
import { MEDIA_REPLY, interpretMessage, mediaOnlyKind, readContent, type WaMessage } from './whatsapp-message-parser';
import { createBaileysLogger, redact } from './whatsapp-log';
import { BaileysTransport, extractText, type DeliveryUpdate, type InboundMessage, type TransportHandlers } from './whatsapp-transport';

const PN = '5566999991111@s.whatsapp.net';
const LID = '184467440737095@lid';
const at = 1_790_000_000;
const text = (body: string, extra: Partial<WaMessage> = {}, key: Partial<WaMessage['key']> = {}): WaMessage => ({ key: { remoteJid: PN, fromMe: false, id: 'ABC', ...key }, pushName: 'Maria', messageTimestamp: at, message: { conversation: body, messageContextInfo: { deviceListMetadata: {} } }, ...extra });

test('a plain text message from a phone number becomes an inbound message with the number, name, id and time', () => {
  const result = interpretMessage(text('Oi, tem mesa?'));
  assert.equal(result.kind, 'inbound');
  if (result.kind !== 'inbound') return;
  assert.deepEqual(result.message, { jid: PN, phone: '5566999991111', name: 'Maria', text: 'Oi, tem mesa?', id: 'ABC', timestamp: at, media: null, offline: false });
});

test('a customer whose number is private (LID) is answered at the LID and keeps the phone when WhatsApp gives it', () => {
  const alt = interpretMessage(text('oi', {}, { remoteJid: LID, remoteJidAlt: PN }));
  const legacy = interpretMessage(text('oi', {}, { remoteJid: LID, senderPn: PN }));
  const hidden = interpretMessage(text('oi', {}, { remoteJid: LID }));
  for (const [result, phone] of [[alt, '5566999991111'], [legacy, '5566999991111'], [hidden, null]] as const) {
    assert.equal(result.kind, 'inbound');
    if (result.kind === 'inbound') { assert.equal(result.message.jid, LID, 'the reply goes to the address WhatsApp used'); assert.equal(result.message.phone, phone); }
  }
});

test('messages WhatsApp delivered from its offline queue ("append") are customer messages too, marked as such', () => {
  const result = interpretMessage(text('quero reservar'), true);
  assert.equal(result.kind, 'inbound');
  if (result.kind === 'inbound') assert.equal(result.message.offline, true);
});

test('what the customer wrote is found inside every wrapper WhatsApp uses', () => {
  const wrapped: Record<string, any>[] = [
    { ephemeralMessage: { message: { extendedTextMessage: { text: 'cardápio?' } } } },
    { viewOnceMessageV2: { message: { extendedTextMessage: { text: 'cardápio?' } } } },
    { deviceSentMessage: { message: { conversation: 'cardápio?' } } },
    { extendedTextMessage: { text: 'cardápio?', contextInfo: { quotedMessage: { conversation: 'x' } } } },
    { buttonsResponseMessage: { selectedDisplayText: 'cardápio?' } },
    { listResponseMessage: { title: 'cardápio?' } },
    { templateButtonReplyMessage: { selectedDisplayText: 'cardápio?' } },
    { interactiveResponseMessage: { body: { text: 'cardápio?' } } },
    { documentWithCaptionMessage: { message: { documentMessage: { caption: 'cardápio?' } } } },
  ];
  for (const message of wrapped) assert.equal(extractText(message), 'cardápio?', JSON.stringify(Object.keys(message)));
});

test('media without text is kept as a placeholder so the history is complete; a caption wins over the placeholder', () => {
  assert.deepEqual(readContent({ audioMessage: { ptt: true } }), { text: '[áudio]', media: 'audio' });
  assert.deepEqual(readContent({ imageMessage: { caption: 'meu pedido' } }), { text: 'meu pedido', media: 'image' });
  assert.deepEqual(readContent({ imageMessage: {} }), { text: '[imagem]', media: 'image' });
  assert.deepEqual(readContent({ locationMessage: { degreesLatitude: 1 } }), { text: '[localização]', media: 'location' });
  assert.deepEqual(readContent({ productMessage: { product: {} } }), { text: '[mensagem sem texto]', media: 'other' });
  const audio = interpretMessage({ key: { remoteJid: PN, id: 'A1' }, messageTimestamp: at, message: { audioMessage: { ptt: true } } });
  assert.equal(audio.kind === 'inbound' && audio.message.text, '[áudio]');
});

test('bookkeeping between devices, reactions, groups, status updates and channels never reach the robot', () => {
  const dropped = (item: WaMessage) => { const result = interpretMessage(item); return result.kind === 'dropped' ? result.reason : result.kind; };
  assert.equal(dropped({ key: { remoteJid: PN }, message: { reactionMessage: { text: '👍' } } }), 'reaction');
  assert.equal(dropped({ key: { remoteJid: PN }, message: { protocolMessage: { type: 0 } } }), 'protocol');
  assert.equal(dropped({ key: { remoteJid: PN }, message: { editedMessage: { message: { protocolMessage: { type: 14, editedMessage: { conversation: 'nova' } } } } } }), 'protocol', 'an edit is not a new question');
  assert.equal(dropped({ key: { remoteJid: PN }, message: { messageContextInfo: {}, senderKeyDistributionMessage: {} } }), 'protocol');
  assert.equal(dropped({ key: { remoteJid: PN }, message: { conversation: '   ' } }), 'empty');
  assert.equal(dropped({ key: { remoteJid: '1203630@g.us', id: 'G' }, message: { conversation: 'oi grupo' } }), 'group');
  assert.equal(dropped({ key: { remoteJid: 'status@broadcast' }, message: { conversation: 'status' } }), 'broadcast');
  assert.equal(dropped({ key: { remoteJid: '1@newsletter' }, message: { conversation: 'canal' } }), 'newsletter');
  assert.equal(dropped({ key: { remoteJid: '1@bot' }, message: { conversation: 'ia' } }), 'other_address');
  assert.equal(dropped({ key: {}, message: { conversation: 'x' } }), 'no_jid');
});

test('a message that arrived but could not be decrypted is told apart from an empty one', () => {
  const stub: WaMessage = { key: { remoteJid: PN, id: 'S1' }, messageStubType: 2, messageStubParameters: ['Message absent from node'], message: null };
  const result = interpretMessage(stub);
  assert.deepEqual(result, { kind: 'dropped', reason: 'undecryptable' });
});

test('what the restaurant typed on its own phone is reported separately from customer messages', () => {
  const result = interpretMessage(text('já te respondo', {}, { fromMe: true }));
  assert.equal(result.kind, 'own');
});

test('timestamps come as numbers, strings or 64-bit objects', () => {
  for (const value of [at, String(at), { toNumber: () => at }]) {
    const result = interpretMessage(text('oi', { messageTimestamp: value as any }));
    assert.equal(result.kind === 'inbound' && result.message.timestamp, at);
  }
  const none = interpretMessage(text('oi', { messageTimestamp: null }));
  assert.equal(none.kind === 'inbound' && none.message.timestamp, null);
});

test('a burst made only of media gets one note asking for text; real text next to media is answered normally', () => {
  assert.equal(mediaOnlyKind('[áudio]'), 'audio');
  assert.equal(mediaOnlyKind('[áudio]\n[áudio]'), 'audio');
  assert.equal(mediaOnlyKind('[figurinha]\n[imagem]'), 'image', 'a sticker alone needs no answer, but a photo next to it does');
  assert.equal(mediaOnlyKind('[figurinha]'), 'sticker');
  assert.equal(MEDIA_REPLY.sticker, null);
  assert.equal(mediaOnlyKind('quero um [áudio] de volta'), null);
  assert.equal(mediaOnlyKind('[áudio]\nquero 2 pizzas'), null);
  assert.equal(mediaOnlyKind(''), null);
});

test('log lines never carry phone numbers, LIDs or long tokens, and a repeated line is written once a minute', () => {
  assert.equal(redact('failed for 5566999991111@s.whatsapp.net and 184467440737095:12@lid'), 'failed for …1111@s.whatsapp.net and …7095@lid');
  assert.equal(redact('token ' + 'A'.repeat(60)), 'token …');
  const lines: string[] = []; let clock = 1_000;
  const logger = createBaileysLogger((level, line) => lines.push(`${level}:${line}`), 'warn', () => clock);
  logger.debug({ msg: 'ignored' }, 'debug is dropped'); logger.info('info is dropped');
  const decryptError = new Error('Bad MAC'); decryptError.stack = 'Error: Bad MAC\n    at SessionCipher.decryptWithSessions (/app/node_modules/libsignal/src/session_cipher.js:215:19)';
  logger.warn({ err: decryptError, type: 'pkmsg' }, 'failed to decrypt message from 5566999991111@s.whatsapp.net');
  logger.warn({ err: decryptError, type: 'pkmsg' }, 'failed to decrypt message from 5566999991111@s.whatsapp.net');
  clock += 61_000;
  logger.error({ error: { message: 'boom', output: { statusCode: 428 } } }, 'stream errored');
  logger.child({ class: 'x' }).warn('child works');
  const broken = new TypeError("Cannot read properties of null (reading 'toString')");
  broken.stack = "TypeError: Cannot read properties of null (reading 'toString')\n    at handleMessage (/opt/render/project/src/node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js:710:55)\n    at async processNode (/x/y.js:1:1)";
  clock += 61_000;
  logger.error({ error: broken }, 'error in handling message');
  clock += 61_000;
  logger.error({ node: { tag: 'stream:error', attrs: { code: '401', from: '5566999991111@s.whatsapp.net' }, content: [{ tag: 'conflict', attrs: { type: 'device_removed' } }] } }, 'stream errored out');
  assert.deepEqual(lines, ['warn:failed to decrypt message from …1111@s.whatsapp.net reason="Bad MAC" at=SessionCipher.decryptWithSessions(session_cipher.js:215) type=pkmsg', 'error:stream errored reason="boom (428)"', 'warn:child works', "error:error in handling message reason=\"Cannot read properties of null (reading 'toString')\" at=handleMessage(messages-recv.js:710)", 'error:stream errored out node="stream:error code=401 > conflict type=device_removed"']);
});

// ---- The transport itself, against a stand-in for the library: the same events, in the shape the real library emits them. ----
function fakeBaileys() {
  const listeners = new Map<string, ((payload: any) => void)[]>();
  const calls: { sendMessage: any[]; config: any } = { sendMessage: [], config: null };
  const sock: any = {
    user: { id: '5566900001111:7@s.whatsapp.net', name: 'Cantina' },
    ev: { on: (name: string, listener: (payload: any) => void) => { listeners.set(name, [...(listeners.get(name) ?? []), listener]); } },
    sendMessage: async (jid: string, content: unknown, options?: { messageId?: string }) => { calls.sendMessage.push({ jid, content, options }); return { key: { id: options?.messageId ?? 'LIB-ID' } }; },
    presenceSubscribe: async () => undefined, sendPresenceUpdate: async () => undefined, end: () => undefined,
    onWhatsApp: async (digits: string) => [{ jid: `${digits}@s.whatsapp.net`, exists: true }],
    signalRepository: { lidMapping: { getPNForLID: async (lid: string) => (lid === LID ? PN : null) } },
  };
  let counter = 0;
  const module = { default: (config: unknown) => { calls.config = config; return sock; }, DisconnectReason: { loggedOut: 401 }, fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 1] }), generateMessageIDV2: () => `ID${++counter}` };
  const emit = async (name: string, payload: unknown) => { for (const listener of listeners.get(name) ?? []) listener(payload); await new Promise(resolve => setTimeout(resolve, 5)); };
  return { module, sock, calls, emit };
}
async function startTransport(options: { lookupSent?: (id: string) => Promise<string | null>; unreadableGraceMs?: number } = {}) {
  const fake = fakeBaileys();
  const logs: string[] = [];
  const events = { messages: [] as InboundMessage[], own: [] as InboundMessage[], deliveries: [] as DeliveryUpdate[], closes: [] as any[], opens: [] as any[] };
  const handlers: TransportHandlers = { onQr: () => undefined, onOpen: info => events.opens.push(info), onClose: info => events.closes.push(info), onMessage: message => events.messages.push(message), onOwnMessage: message => events.own.push(message), onDelivery: update => events.deliveries.push(update) };
  const auth = { load: async () => ({ state: { creds: {}, keys: {} }, saveCreds: async () => undefined }), wipe: async () => undefined };
  const transport = new BaileysTransport(auth, { load: async () => fake.module, log: (level, line) => logs.push(`${level}:${line}`), ...options });
  await transport.start(handlers);
  return { fake, transport, events, logs };
}

test('the transport hands the robot both live ("notify") and queued ("append") customer messages, and counts what it saw', async () => {
  const { fake, transport, events } = await startTransport();
  await fake.emit('messages.upsert', { type: 'notify', messages: [text('oi', {}, { id: 'N1' })] });
  await fake.emit('messages.upsert', { type: 'append', messages: [text('estava na fila', {}, { id: 'Q1' }), { key: { remoteJid: '1@g.us', id: 'G' }, message: { conversation: 'grupo' } }, text('', {}, { id: 'E1' })] });
  assert.deepEqual(events.messages.map(message => [message.id, message.offline]), [['N1', false], ['Q1', true]]);
  const stats = transport.stats();
  assert.deepEqual([stats.upserts.notify, stats.upserts.append, stats.accepted, stats.offline], [1, 1, 2, 1]);
  assert.deepEqual(stats.dropped, { group: 1, empty: 1 });
  assert.ok(stats.lastInboundAt && stats.lastEventAt);
});

test('a private-number customer gets the phone number from the library mapping when the message itself has none', async () => {
  const { fake, events } = await startTransport();
  await fake.emit('messages.upsert', { type: 'notify', messages: [text('oi', {}, { remoteJid: LID, id: 'L1' })] });
  assert.equal(events.messages[0].jid, LID); assert.equal(events.messages[0].phone, '5566999991111');
});

test('a message that cannot be decrypted is counted and written to the log without the number in clear', async () => {
  const { fake, transport, events, logs } = await startTransport();
  await fake.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: PN, id: 'U1' }, messageStubType: 2, message: null }] });
  assert.equal(events.messages.length, 0); assert.equal(transport.stats().undecryptable, 1);
  await fake.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: PN, id: 'U2' }, messageStubType: 2, messageStubParameters: ['Bad MAC'], message: null }] });
  assert.deepEqual(transport.stats().dropped, { undecryptable: 2, undecryptable_other: 1, undecryptable_live: 2, undecryptable_bad_mac: 1 }, 'the health view says why');
  // The re-delivery of the same message (what the retry asks for) is a normal message: it is answered.
  await fake.emit('messages.upsert', { type: 'notify', messages: [text('oi', {}, { id: 'U2' })] });
  assert.deepEqual(events.messages.map(message => message.id), ['U2']);
  const warnings = logs.filter(line => line.startsWith('warn:'));
  assert.equal(warnings.length, 1); assert.match(warnings[0], /could not be decrypted/); assert.ok(!logs.join('\n').includes('5566999991111'));
});

test('a message that stays unreadable is handed over as such; one that is delivered again, a second copy or the restaurant\'s own is not', async () => {
  const { fake, transport, events } = await startTransport({ unreadableGraceMs: 30 });
  const stub = (id: string, reason: string, key: Partial<WaMessage['key']> = {}): WaMessage => ({ key: { remoteJid: PN, id, ...key }, messageTimestamp: at, messageStubType: 2, messageStubParameters: [reason], message: null });
  await fake.emit('messages.upsert', { type: 'append', messages: [stub('LOST', 'No session record'), stub('AGAIN', 'No session record'), stub('COPY', 'Key used already or never filled'), stub('OWN', 'No session record', { fromMe: true })] });
  await fake.emit('messages.upsert', { type: 'notify', messages: [text('oi', {}, { id: 'AGAIN' })] });
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.deepEqual(events.messages.map(message => [message.id, message.media, message.timestamp]), [['AGAIN', null, at], ['LOST', 'unreadable', at]]);
  const { dropped } = transport.stats(); assert.deepEqual([dropped.undecryptable_queued, dropped.undecryptable_live, dropped.undecryptable_own, dropped.undecryptable_recorded], [4, undefined, 1, 1]);
  await fake.emit('messages.upsert', { type: 'notify', messages: [stub('LATE', 'No session record')] });
  await transport.stop(); await new Promise(resolve => setTimeout(resolve, 60));
  assert.deepEqual(events.messages.map(message => message.id), ['AGAIN', 'LOST', 'LATE'], 'a connection that ends during the wait records the message once instead of forgetting it');
});

test('the robot never mistakes its own replies (echoed back by WhatsApp) for staff typing on the phone, but sees the phone itself', async () => {
  const { fake, transport, events } = await startTransport();
  const id = await transport.sendText(PN, 'Olá! Em que posso ajudar?');
  assert.equal(id, 'ID1'); assert.deepEqual(fake.calls.sendMessage[0], { jid: PN, content: { text: 'Olá! Em que posso ajudar?' }, options: { messageId: 'ID1' } });
  await fake.emit('messages.upsert', { type: 'append', messages: [text('Olá! Em que posso ajudar?', {}, { fromMe: true, id: 'ID1' })] });
  assert.equal(events.own.length, 0, 'the echo of the robot\'s own message is ignored'); assert.equal(transport.stats().dropped.echo, 1);
  await fake.emit('messages.upsert', { type: 'notify', messages: [text('Oi, aqui é o João da cozinha', {}, { fromMe: true, id: 'PHONE1' })] });
  assert.deepEqual(events.own.map(message => message.id), ['PHONE1']);
  assert.equal(events.messages.length, 0);
});

test('the library can re-send a reply when the customer\'s phone asks, because it can look the text up (memory first, then the database)', async () => {
  const { fake, transport } = await startTransport({ lookupSent: async id => (id === 'OLD-ID' ? 'resposta de ontem' : null) });
  await transport.sendText(PN, 'resposta de agora');
  const { getMessage } = fake.calls.config;
  assert.deepEqual(await getMessage({ id: 'ID1' }), { conversation: 'resposta de agora' });
  assert.deepEqual(await getMessage({ id: 'OLD-ID' }), { conversation: 'resposta de ontem' });
  assert.equal(await getMessage({ id: 'UNKNOWN' }), undefined);
});

test('groups, status updates and channels are skipped by the library itself; the connection does not announce the number as online', async () => {
  const { fake } = await startTransport();
  const { shouldIgnoreJid, markOnlineOnConnect, version } = fake.calls.config;
  assert.deepEqual(['1@g.us', 'status@broadcast', '1@newsletter', PN, LID].map(shouldIgnoreJid), [true, true, true, false, false]);
  assert.equal(markOnlineOnConnect, false); assert.deepEqual(version, [2, 3000, 1]);
});

test('delivery receipts become message statuses; closes carry the reason code and a logout is recognised', async () => {
  const { fake, transport, events } = await startTransport();
  await fake.emit('messages.update', [{ key: { id: 'ID1', fromMe: true }, update: { status: 2 } }, { key: { id: 'ID1', fromMe: true }, update: { status: 3 } }, { key: { id: 'ID2', fromMe: true }, update: { status: 4 } }, { key: { id: 'ID3', fromMe: true }, update: { status: 0 } }, { key: { id: 'ID4', fromMe: true }, update: { status: 0, messageStubParameters: ['463'] } }, { key: { id: 'CUSTOMER', fromMe: false }, update: { status: 3 } }]);
  assert.deepEqual(events.deliveries, [{ id: 'ID1', status: 'DELIVERED' }, { id: 'ID2', status: 'READ' }, { id: 'ID3', status: 'FAILED' }, { id: 'ID4', status: 'FAILED', error: '463' }], 'a refusal by WhatsApp carries its code');
  await fake.emit('connection.update', { connection: 'open' });
  assert.deepEqual(events.opens[0], { phone: '5566900001111', name: 'Cantina' });
  await fake.emit('connection.update', { connection: 'close', lastDisconnect: { error: { message: 'Connection Failure', output: { statusCode: 440 } } } });
  await fake.emit('connection.update', { connection: 'close', lastDisconnect: { error: { message: 'Logged Out', output: { statusCode: 401 } } } });
  assert.deepEqual(events.closes.map(close => [close.code, close.loggedOut]), [[440, false], [401, true]]);
  assert.equal(transport.stats().closes, 2); assert.equal(transport.stats().lastClose?.code, 401);
});
