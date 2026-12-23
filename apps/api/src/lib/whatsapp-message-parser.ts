// Pure reading of what WhatsApp Web (Baileys) delivers: which events are customer messages, what they say and who sent them. No sockets, no database.
// Everything here is covered by unit tests with payloads shaped like the real ones, because a silent mistake in this file means "the robot never saw the message".

export type MediaKind = 'audio' | 'image' | 'video' | 'document' | 'sticker' | 'location' | 'contact' | 'poll' | 'unreadable' | 'other';
export type InboundMessage = {
  // Where to answer: exactly the address WhatsApp used (a phone number JID, or a LID when the customer's number is private).
  jid: string;
  // Digits of the customer's phone number when WhatsApp told us (never guessed from a LID).
  phone: string | null;
  name: string | null;
  // The text, the caption of a photo/document, or a short placeholder such as "[áudio]" so the conversation history is complete.
  text: string;
  id: string | null;
  // Seconds since the epoch, as stamped by WhatsApp when the customer sent it.
  timestamp: number | null;
  // Set when the message carries media/other content; `text` is then the caption or a placeholder.
  media?: MediaKind | null;
  // Delivered from WhatsApp's offline queue (after a reconnection), not live.
  offline?: boolean;
};

export type DropReason = 'no_jid' | 'group' | 'broadcast' | 'newsletter' | 'other_address' | 'empty' | 'protocol' | 'reaction' | 'undecryptable' | 'echo';
export type Interpreted =
  | { kind: 'inbound'; message: InboundMessage }
  // Typed by the restaurant on its phone (or another linked device), not by this system.
  | { kind: 'own'; message: InboundMessage }
  | { kind: 'dropped'; reason: DropReason };

export type WaKey = { remoteJid?: string | null; remoteJidAlt?: string | null; senderPn?: string | null; participantPn?: string | null; fromMe?: boolean | null; id?: string | null };
export type WaMessage = {
  key: WaKey; pushName?: string | null; messageTimestamp?: number | string | { toNumber(): number } | null;
  message?: Record<string, any> | null; messageStubType?: number | null; messageStubParameters?: unknown[] | null;
};

// proto.WebMessageInfo.StubType.CIPHERTEXT: WhatsApp delivered the message but it could not be decrypted (yet).
export const STUB_CIPHERTEXT = 2;

export const digitsOfJid = (jid: string | null | undefined): string | null => {
  if (!jid || !jid.endsWith('@s.whatsapp.net')) return null;
  const digits = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
  return digits.length >= 8 ? digits : null;
};
export const isReplyableJid = (jid: string) => jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');

// Wrappers WhatsApp puts around the real content (disappearing chats, view once, captions, edits, other devices).
const WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage', 'deviceSentMessage', 'editedMessage', 'botInvokeMessage', 'associatedChildMessage', 'groupMentionedMessage'];
export function unwrap(message: Record<string, any> | null | undefined): Record<string, any> | null {
  let current: Record<string, any> | null | undefined = message;
  for (let depth = 0; current && depth < 6; depth += 1) {
    const wrapper = WRAPPERS.find(name => current![name]?.message);
    if (!wrapper) break;
    current = current[wrapper].message;
  }
  return current ?? null;
}

const MEDIA_FIELDS: [string, MediaKind][] = [
  ['audioMessage', 'audio'], ['imageMessage', 'image'], ['videoMessage', 'video'], ['ptvMessage', 'video'], ['documentMessage', 'document'], ['stickerMessage', 'sticker'],
  ['locationMessage', 'location'], ['liveLocationMessage', 'location'], ['contactMessage', 'contact'], ['contactsArrayMessage', 'contact'],
  ['pollCreationMessage', 'poll'], ['pollCreationMessageV2', 'poll'], ['pollCreationMessageV3', 'poll'],
];
export const MEDIA_PLACEHOLDER: Record<MediaKind, string> = {
  audio: '[áudio]', image: '[imagem]', video: '[vídeo]', document: '[documento]', sticker: '[figurinha]', location: '[localização]', contact: '[contato]', poll: '[enquete]', unreadable: '[mensagem não lida: o WhatsApp não entregou o conteúdo]', other: '[mensagem sem texto]',
};
// Content that is bookkeeping between devices, never something the customer wrote.
const NOT_A_MESSAGE = ['protocolMessage', 'senderKeyDistributionMessage', 'messageContextInfo', 'pollUpdateMessage', 'keepInChatMessage', 'encReactionMessage', 'encEventResponseMessage', 'requestPhoneNumberMessage', 'peerDataOperationRequestResponseMessage', 'appStateSyncKeyShare', 'fastRatchetKeySenderKeyDistributionMessage'];

// What the customer wrote (or sent), or null when the event carries no customer content at all.
export function readContent(message: Record<string, any> | null | undefined): { text: string; media: MediaKind | null } | { ignore: 'protocol' | 'reaction' } | null {
  const inner = unwrap(message);
  if (!inner) return null;
  const text = inner.conversation
    ?? inner.extendedTextMessage?.text
    ?? inner.buttonsResponseMessage?.selectedDisplayText ?? inner.buttonsResponseMessage?.selectedButtonId
    ?? inner.listResponseMessage?.title ?? inner.listResponseMessage?.singleSelectReply?.selectedRowId
    ?? inner.templateButtonReplyMessage?.selectedDisplayText ?? inner.templateButtonReplyMessage?.selectedId
    ?? inner.interactiveResponseMessage?.body?.text
    ?? '';
  const found = MEDIA_FIELDS.find(([field]) => inner[field]);
  if (typeof text === 'string' && text.trim()) return { text: text.trim(), media: found?.[1] ?? null };
  if (found) {
    const caption = inner[found[0]]?.caption;
    return { text: typeof caption === 'string' && caption.trim() ? caption.trim() : MEDIA_PLACEHOLDER[found[1]], media: found[1] };
  }
  if (inner.reactionMessage) return { ignore: 'reaction' };
  const keys = Object.keys(inner).filter(key => inner[key] != null);
  if (keys.length === 0) return null;
  if (keys.every(key => NOT_A_MESSAGE.includes(key))) return { ignore: 'protocol' };
  // A text message whose text is blank says nothing.
  if (keys.every(key => NOT_A_MESSAGE.includes(key) || key === 'conversation' || key === 'extendedTextMessage')) return null;
  // Some content type this system does not read (a payment, a product, an order card…): keep a trace instead of losing the customer's attempt.
  return { text: MEDIA_PLACEHOLDER.other, media: 'other' };
}

export const epochSeconds = (value: WaMessage['messageTimestamp']): number | null => {
  if (value == null) return null;
  const seconds = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : value.toNumber();
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
};

// Decides what one WhatsApp event is. `offline` marks events delivered from the offline queue (type "append"): they are real customer messages, not noise.
export function interpretMessage(item: WaMessage, offline = false): Interpreted {
  const jid = item.key?.remoteJid;
  if (!jid) return { kind: 'dropped', reason: 'no_jid' };
  if (jid.endsWith('@g.us')) return { kind: 'dropped', reason: 'group' };
  if (jid.endsWith('@broadcast')) return { kind: 'dropped', reason: 'broadcast' };
  if (jid.endsWith('@newsletter')) return { kind: 'dropped', reason: 'newsletter' };
  if (!isReplyableJid(jid)) return { kind: 'dropped', reason: 'other_address' };
  const content = readContent(item.message);
  if (content === null) return { kind: 'dropped', reason: item.messageStubType === STUB_CIPHERTEXT ? 'undecryptable' : 'empty' };
  if ('ignore' in content) return { kind: 'dropped', reason: content.ignore };
  const message: InboundMessage = {
    jid, phone: digitsOfJid(jid) ?? digitsOfJid(item.key.remoteJidAlt) ?? digitsOfJid(item.key.senderPn) ?? digitsOfJid(item.key.participantPn),
    name: item.pushName?.trim() || null, text: content.text, id: item.key.id ?? null, timestamp: epochSeconds(item.messageTimestamp), media: content.media, offline,
  };
  return { kind: item.key.fromMe ? 'own' : 'inbound', message };
}

// What to tell a customer whose messages were only media: this system reads text. Stickers are conversation, not requests, so they get no reply.
export const MEDIA_REPLY: Record<MediaKind, string | null> = {
  audio: 'Recebi seu áudio, mas por aqui ainda não consigo ouvir áudios. 😊 Pode escrever sua mensagem?',
  image: 'Recebi sua imagem, mas por aqui só consigo ler mensagens de texto. Pode escrever o que você precisa?',
  video: 'Recebi seu vídeo, mas por aqui só consigo ler mensagens de texto. Pode escrever o que você precisa?',
  document: 'Recebi seu arquivo, mas por aqui só consigo ler mensagens de texto. Pode escrever o que você precisa?',
  sticker: null,
  location: 'Recebi sua localização, mas preciso do endereço por escrito (rua, número e bairro). Pode me enviar?',
  contact: 'Recebi o contato, mas por aqui só consigo ler mensagens de texto. Pode escrever o que você precisa?',
  poll: 'Recebi sua enquete, mas por aqui só consigo ler mensagens de texto. Pode escrever o que você precisa?',
  unreadable: 'Sua mensagem chegou, mas não consegui abrir o conteúdo. 😕 Pode enviar de novo, por favor?',
  other: 'Recebi sua mensagem, mas não consegui ler esse tipo de conteúdo. Pode escrever o que você precisa?',
};
const PLACEHOLDER_KIND = new Map<string, MediaKind>((Object.entries(MEDIA_PLACEHOLDER) as [MediaKind, string][]).map(([kind, text]) => [text, kind]));
// The kind of media when everything the customer sent (in a burst) was media without any text of its own; null as soon as there is real text.
export function mediaOnlyKind(text: string): MediaKind | null {
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  const kinds = lines.map(line => PLACEHOLDER_KIND.get(line));
  if (kinds.some(kind => !kind)) return null;
  return kinds.find(kind => MEDIA_REPLY[kind!] !== null) ?? kinds[0]!;
}
