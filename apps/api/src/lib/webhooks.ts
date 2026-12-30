// Outbound webhooks for partners: HMAC-SHA256 signature (Stripe-style `t=...,v1=...`), idempotent event ids,
// exponential retry with backoff and delivery history. Emitting never breaks the business operation it reports.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';

export const WEBHOOK_EVENTS = [
  'order.created', 'order.status_changed', 'order.cancelled', 'payment.confirmed', 'payment.refunded',
  'product.updated', 'stock.changed', 'delivery.completed', 'fiscal.authorized', 'webhook.test',
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];
export const SIGNATURE_TOLERANCE_SECONDS = 300;
const DELIVERY_TIMEOUT_MS = 10_000;

export function generateWebhookSecret() { return `whsec_${randomBytes(24).toString('base64url')}`; }

function webhookKey() {
  const configured = process.env.WEBHOOK_ENCRYPTION_KEY || process.env.FISCAL_ENCRYPTION_KEY;
  if (configured) {
    const key = /^[0-9a-f]{64}$/i.test(configured) ? Buffer.from(configured, 'hex') : Buffer.from(configured, 'base64');
    if (key.length === 32) return key;
  }
  const fallback = process.env.JWT_SECRET;
  if (!fallback) throw new Error('Configure WEBHOOK_ENCRYPTION_KEY (or FISCAL_ENCRYPTION_KEY / JWT_SECRET) para guardar segredos de webhook.');
  return createHash('sha256').update(`rm-webhooks:${fallback}`).digest();
}
export function sealWebhookSecret(secret: string) {
  const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', webhookKey(), iv);
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${encrypted.toString('base64url')}`;
}
export function openWebhookSecret(sealed: string) {
  const [version, iv, tag, encrypted] = sealed.split(':');
  if (version !== 'v1' || !iv || !tag || !encrypted) throw new Error('Segredo de webhook corrompido; gere um novo.');
  const decipher = createDecipheriv('aes-256-gcm', webhookKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
}

export function signWebhook(secret: string, timestamp: number, body: string) {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}
export function webhookSignatureHeader(secret: string, timestamp: number, body: string) {
  return `t=${timestamp},v1=${signWebhook(secret, timestamp, body)}`;
}
// Receivers use this to authenticate and reject replays. Accepts several v1 signatures during secret rotation.
export function verifyWebhookSignature(secret: string, header: string, body: string, nowSeconds = Math.floor(Date.now() / 1000), toleranceSeconds = SIGNATURE_TOLERANCE_SECONDS): boolean {
  const parts = Object.fromEntries(header.split(',').map(part => part.split('=') as [string, string]));
  const timestamp = Number(parts.t);
  if (!Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const expected = Buffer.from(signWebhook(secret, timestamp, body), 'hex');
  const received = (header.match(/v1=[0-9a-f]{64}/gi) ?? []).map(item => Buffer.from(item.slice(3), 'hex'));
  return received.some(candidate => candidate.length === expected.length && timingSafeEqual(candidate, expected));
}

export function retryDelaySeconds(attempt: number) {
  return Math.min(3600, 10 * 2 ** Math.max(0, attempt - 1));
}

// Non-public destination ranges per IANA special-purpose registries (RFC 6890): loopback, private, link-local, CGNAT,
// documentation/benchmark/testing, multicast and reserved. A webhook must reach a public address only.
const BLOCKED_IPV4_RANGES: [string, number][] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];
const BLOCKED_IPV6_PREFIXES: [string, number][] = [
  ['::', 128], ['::1', 128], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
];
const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];
const blockedAddresses = new BlockList();
for (const [network, prefix] of BLOCKED_IPV4_RANGES) blockedAddresses.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of BLOCKED_IPV6_PREFIXES) blockedAddresses.addSubnet(network, prefix, 'ipv6');

export function isNonPublicHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!normalized || normalized === 'localhost' || BLOCKED_HOST_SUFFIXES.some(suffix => normalized === suffix.slice(1) || normalized.endsWith(suffix))) return true;
  const family = isIP(normalized);
  if (family === 0) return false;
  return blockedAddresses.check(normalized, family === 6 ? 'ipv6' : 'ipv4');
}
export function assertWebhookUrl(raw: string): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('URL de webhook inválida'); }
  if (url.username || url.password) throw new Error('A URL do webhook não pode conter usuário e senha');
  if (url.protocol !== 'https:') throw new Error('A URL do webhook deve usar HTTPS');
  if (isNonPublicHost(url.hostname)) throw new Error('Endereço de webhook não permitido');
  return url;
}

export type WebhookEnvelope = { id: string; type: WebhookEventType; createdAt: string; data: unknown };
export function buildEnvelope(type: WebhookEventType, data: unknown, eventId?: string, createdAt = new Date()): WebhookEnvelope {
  return { id: eventId ?? randomBytes(16).toString('hex'), type, createdAt: createdAt.toISOString(), data };
}
export function endpointAcceptsEvent(endpoint: { events: string[]; active: boolean }, type: WebhookEventType) {
  return endpoint.active && (endpoint.events.length === 0 || endpoint.events.includes(type) || endpoint.events.includes('*'));
}

type Db = typeof import('./prisma').prisma;

export async function emitWebhookEvent(db: Db, tenantId: string, type: WebhookEventType, data: unknown, options: { eventId?: string; envelope?: WebhookEnvelope } = {}): Promise<string[]> {
  try {
    const endpoints = await db.webhookEndpoint.findMany({ where: { tenantId, active: true }, select: { id: true, events: true, active: true } });
    const targets = endpoints.filter(endpoint => endpointAcceptsEvent(endpoint, type));
    if (targets.length === 0) return [];
    const envelope = options.envelope ?? buildEnvelope(type, data, options.eventId);
    const created = await db.webhookDelivery.createMany({
      data: targets.map(endpoint => ({ tenantId, endpointId: endpoint.id, eventType: envelope.type, eventId: envelope.id, payload: envelope as object })),
      skipDuplicates: true,
    });
    if (created.count === 0) return [];
    return targets.map(endpoint => endpoint.id);
  } catch (error) {
    console.error('[webhooks] emit failed:', error instanceof Error ? error.message : error);
    return [];
  }
}

export async function attemptWebhookDelivery(db: Db, delivery: { id: string; endpointId: string; eventId: string; eventType: string; payload: unknown; attempts: number; maxAttempts: number }): Promise<boolean> {
  const endpoint = await db.webhookEndpoint.findUnique({ where: { id: delivery.endpointId } });
  if (!endpoint) return false;
  const body = JSON.stringify(delivery.payload);
  const timestamp = Math.floor(Date.now() / 1000);
  let ok = false; let statusCode: number | null = null; let errorMessage: string | null = null;
  try {
    const secret = openWebhookSecret(endpoint.secretSealed);
    const response = await fetch(endpoint.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      headers: {
        'content-type': 'application/json', 'user-agent': 'RM-Restaurant-Webhooks/1.0',
        'x-rm-event': delivery.eventType, 'x-rm-event-id': delivery.eventId, 'x-rm-delivery-id': delivery.id,
        'x-rm-signature': webhookSignatureHeader(secret, timestamp, body),
      },
      body,
    });
    statusCode = response.status; ok = response.ok;
    if (!ok) errorMessage = `HTTP ${response.status}`;
  } catch (error) {
    errorMessage = error instanceof Error ? error.message.slice(0, 300) : 'Falha de rede';
  }
  const attempts = delivery.attempts + 1;
  const now = new Date();
  const exhausted = !ok && attempts >= delivery.maxAttempts;
  await db.webhookDelivery.update({
    where: { id: delivery.id },
    data: {
      attempts, lastAttemptAt: now, lastStatusCode: statusCode, lastError: errorMessage,
      status: ok ? 'DELIVERED' : exhausted ? 'FAILED' : 'RETRYING',
      deliveredAt: ok ? now : null,
      nextAttemptAt: ok || exhausted ? now : new Date(now.getTime() + retryDelaySeconds(attempts) * 1000),
    },
  });
  await db.webhookEndpoint.update({
    where: { id: endpoint.id },
    data: ok ? { failureCount: 0, lastDeliveryAt: now, lastStatusCode: statusCode } : { failureCount: { increment: 1 }, lastStatusCode: statusCode },
  });
  return ok;
}

// Claims due deliveries atomically (status -> PROCESSING) so two workers never send the same attempt. Returns how many were attempted.
export async function processDueWebhookDeliveries(db: Db, limit = 20): Promise<number> {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - 5 * 60 * 1000);
  const due = await db.webhookDelivery.findMany({
    where: { OR: [{ status: { in: ['PENDING', 'RETRYING'] }, nextAttemptAt: { lte: now } }, { status: 'PROCESSING', lastAttemptAt: { lt: staleBefore } }] },
    orderBy: { nextAttemptAt: 'asc' }, take: limit,
  });
  let attempted = 0;
  for (const delivery of due) {
    const claimed = await db.webhookDelivery.updateMany({
      where: { id: delivery.id, status: delivery.status, attempts: delivery.attempts },
      data: { status: 'PROCESSING', lastAttemptAt: now },
    });
    if (claimed.count === 0) continue;
    attempted += 1;
    await attemptWebhookDelivery(db, delivery);
  }
  return attempted;
}
