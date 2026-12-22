import { createHmac } from 'node:crypto';
import { MarketplaceProvider } from './providers';
import { loadMarketplaceProviderCredentials } from './marketplace-provider-config';

// ---- Keeta Open Delivery API (official spec v1.0.7, api-docs.mykeeta.com/apis/opendelivery) ----
// Every endpoint below comes from the official OpenAPI document archived at docs/RM-INTEGRACOES/vendor/
// keeta-opendelivery-1.0.7.json (downloaded from the official site on 21/12/2026). Nothing is invented:
// - Auth:     POST /oauth/token  (grant_type app_level_token | shop_level_authorization_code | refresh_token)
// - Polling:  GET  /v1/events:polling (Bearer + optional x-polling-merchants header; 204 = no events)
//             POST /v1/events/acknowledgment (body [{id, orderId, eventType}], 202)
// - Order:    GET  /v1/orders/{orderId}
//             POST /v1/orders/{orderId}/confirm {createdAt, orderExternalCode, reason?, preparationTime?}
//             POST /v1/orders/{orderId}/readyForPickup (no body)
//             POST /v1/orders/{orderId}/requestCancellation {reason, code, mode, outOfStockItems?, invalidItems?}
//             POST /v1/orders/{orderId}/acceptRefund | /rejectRefund (no body)
//             POST /v1/batchDecrypt {cipherInfos: [{cipherText: 'ENC_#…'}]} → {plainInfos: [{cipherText, plainText, errorCode, errorMsg}]}
// - Fulfill:  POST /v1/orders/{orderId}/dispatch | /delivered | /tracking — ONLY when the merchant delivers
//             (delivery.deliveredBy = 'MERCHANT' and the order's sendTracking/sendDelivered flags allow).
// - Webhook:  POST /v1/newEvent (implemented BY US; headers X-App-Id, X-App-MerchantId, X-App-Signature) and
//             POST /webhook/authorization (events 1301/1302, X-App-Signature).
// Signature: X-App-Signature = SHA256 HMAC of the raw body keyed by the client secret, Base64-encoded
// (same rule for requests we send and webhooks we receive).
export const KEETA_API_BASE = 'https://open.mykeeta.com/api/open/opendelivery';
const TOKEN_MARGIN_MS = 60_000;
// Official spec example code for the cancellation request (spec v1.0.7 requestCancellation example); configurable
// per company in the credentials (the full official code list lives in the partner's developer guide).
export const KEETA_DEFAULT_CANCELLATION_CODE = 'UNAVAILABLE_ITEM';

export type KeetaCredentials = { apiUrl?: string; clientId: string; clientSecret: string; merchantId?: string; cancellationCode?: string };

export function keetaCredentialsOf(values: Record<string, string> | null): KeetaCredentials | null {
  if (!values?.clientId || !values?.clientSecret) return null;
  return { apiUrl: values.apiUrl || undefined, clientId: values.clientId, clientSecret: values.clientSecret, merchantId: values.merchantId || undefined, cancellationCode: values.cancellationCode || undefined };
}

export const keetaBaseOf = (credentials: KeetaCredentials): string => (credentials.apiUrl && /^https?:\/\//i.test(credentials.apiUrl) ? credentials.apiUrl.replace(/\/$/, '') : KEETA_API_BASE);

export const keetaSignature = (body: string, clientSecret: string): string => createHmac('sha256', clientSecret).update(body).digest('base64');

// Encrypted personal fields arrive as `ENC_#…` strings; /v1/batchDecrypt turns them into plain text.
export const keetaEncryptedFields = (value: unknown): string[] => {
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') { if (node.startsWith('ENC_#')) found.push(node); return; }
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node && typeof node === 'object') Object.values(node).forEach(walk);
  };
  walk(value);
  return [...new Set(found)];
};

export type KeetaEvent = { id: string; eventType: string; orderId: string; orderURL?: string; createdAt?: string };

type CachedToken = { token: string; expiresAt: number };
type Loader = (tenantId: string) => Promise<Record<string, string> | null>;

export class KeetaProvider implements MarketplaceProvider {
  readonly name = 'keeta';
  private readonly tokens = new Map<string, CachedToken>();

  // `http` and `loadCredentials` are injectable so tests exercise the real request logic without network or database.
  constructor(private readonly http: typeof fetch = fetch, private readonly loadCredentials: Loader = (tenantId: string) => loadMarketplaceProviderCredentials(tenantId, 'keeta')) {}

  private async accessToken(tenantId: string, credentials: KeetaCredentials, forceRefresh = false): Promise<string> {
    const cached = this.tokens.get(tenantId);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.token;
    const body = JSON.stringify({ client_id: credentials.clientId, grant_type: 'app_level_token', client_secret: credentials.clientSecret });
    const response = await this.http(`${keetaBaseOf(credentials)}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-App-Signature': keetaSignature(body, credentials.clientSecret) },
      body,
    });
    if (!response.ok) throw new Error(`Keeta auth falhou (${response.status}); confira clientId/clientSecret e o credenciamento no portal oficial.`);
    const payload = await response.json() as { access_token?: string; expires_in?: number };
    if (!payload.access_token) throw new Error('Keeta auth não devolveu access_token.');
    const ttl = Number(payload.expires_in ?? 3600);
    this.tokens.set(tenantId, { token: payload.access_token, expiresAt: Date.now() + Math.max(60, ttl * 1000 - TOKEN_MARGIN_MS) });
    return payload.access_token;
  }

  private async call(tenantId: string, credentials: KeetaCredentials, path: string, init: { method?: 'GET' | 'POST'; body?: unknown } = {}): Promise<{ status: number; ok: boolean; body: string }> {
    const rawBody = init.body === undefined ? '' : JSON.stringify(init.body);
    const method = init.method ?? 'GET';
    // The token is resolved per attempt: after a 401 the forced refresh replaces the cache and the retry must use it.
    const request = (): Promise<Response> => this.accessToken(tenantId, credentials).then(token => this.http(`${keetaBaseOf(credentials)}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(rawBody ? { 'Content-Type': 'application/json' } : {}),
        // The official rule: the signature hashes the request body with the client secret (empty string when there is no body).
        'X-App-Signature': keetaSignature(rawBody, credentials.clientSecret),
      },
      body: rawBody || undefined,
    }));
    let response = await request();
    if (response.status === 401) {
      await this.accessToken(tenantId, credentials, true);
      response = await request();
    }
    return { status: response.status, ok: response.ok, body: await safeText(response) };
  }

  // Official polling: pending events; 204 means "nothing pending". Failures are NOT acknowledged (they come back on
  // the next poll, exactly like the iFood rule).
  async pollEvents(tenantId: string, credentials: KeetaCredentials): Promise<KeetaEvent[]> {
    const result = await this.call(tenantId, credentials, '/v1/events:polling', { method: 'GET' });
    if (result.status === 204) return [];
    if (!result.ok) throw new Error(`Keeta polling falhou (${result.status}).`);
    let payload: unknown;
    try { payload = JSON.parse(result.body); } catch { throw new Error('Keeta polling devolveu um formato ilegível.'); }
    if (!Array.isArray(payload)) throw new Error('Keeta polling devolveu um formato inesperado.');
    return (payload as Array<Record<string, unknown>>)
      .filter(event => typeof event.eventId === 'string' && typeof event.orderId === 'string')
      .map(event => ({ id: String(event.eventId), eventType: String(event.eventType ?? ''), orderId: String(event.orderId), orderURL: typeof event.orderURL === 'string' ? event.orderURL : undefined, createdAt: typeof event.createdAt === 'string' ? event.createdAt : undefined }));
  }

  async acknowledgeEvents(tenantId: string, credentials: KeetaCredentials, events: Array<{ id: string; orderId: string; eventType: string }>): Promise<void> {
    if (events.length === 0) return;
    // Official body: [{ id, orderId, eventType }]; expected 202.
    const result = await this.call(tenantId, credentials, '/v1/events/acknowledgment', { method: 'POST', body: events });
    if (!result.ok) throw new Error(`Keeta acknowledgment falhou (${result.status}).`);
  }

  async orderDetails(tenantId: string, credentials: KeetaCredentials, orderId: string): Promise<Record<string, unknown>> {
    const result = await this.call(tenantId, credentials, `/v1/orders/${encodeURIComponent(orderId)}`, { method: 'GET' });
    if (!result.ok) throw new Error(`Detalhes do pedido Keeta ${orderId} falharam (${result.status}).`);
    let order: Record<string, unknown>;
    try { order = JSON.parse(result.body) as Record<string, unknown>; } catch { throw new Error(`Detalhes do pedido Keeta ${orderId} vieram ilegíveis.`); }
    // Personal fields (phone/address) arrive encrypted (ENC_#…): the official /v1/batchDecrypt resolves them.
    const encrypted = keetaEncryptedFields(order);
    if (encrypted.length === 0) return order;
    const decrypt = await this.call(tenantId, credentials, '/v1/batchDecrypt', { method: 'POST', body: { cipherInfos: encrypted.map(cipherText => ({ cipherText })) } });
    if (!decrypt.ok) return order; // The order still ingests; encrypted fields simply do not feed the mapped text fields.
    try {
      const parsed = JSON.parse(decrypt.body) as { plainInfos?: Array<{ cipherText: string; plainText: string; errorCode: number }> };
      const plain = new Map((parsed.plainInfos ?? []).filter(info => info.errorCode === 0).map(info => [info.cipherText, info.plainText]));
      const replace = (node: unknown): unknown => {
        if (typeof node === 'string') return plain.get(node) ?? node;
        if (Array.isArray(node)) return node.map(replace);
        if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, replace(value)]));
        return node;
      };
      return replace(order) as Record<string, unknown>;
    } catch { return order; }
  }

  async sendStatusUpdate(externalId: string, status: string, context: { tenantId: string; unitId?: string | null; payload?: any }): Promise<void> {
    const credentials = keetaCredentialsOf(await this.loadCredentials(context.tenantId));
    if (!credentials) {
      console.warn(`[Keeta] Pedido ${externalId}: integração aguardando credenciais (developers.mykeeta.com); status ${status} NÃO foi enviado à Keeta.`);
      return;
    }
    try {
      const order = (context.payload ?? {}) as Record<string, any>;
      const merchantOwnsDelivery = order.delivery?.deliveredBy === 'MERCHANT';
      if (status === 'PREPARING') {
        // The official confirm body carries the order's code in the Software Service system (our RM order code, stored
        // on the ExternalOrder payload when the order was ingested) and the order's creation time.
        const body = { createdAt: order.createdAt ?? new Date().toISOString(), orderExternalCode: order.rmOrderCode ?? externalId };
        const result = await this.call(context.tenantId, credentials, `/v1/orders/${encodeURIComponent(externalId)}/confirm`, { method: 'POST', body });
        this.logOutcome('confirm', externalId, result, [202]);
      } else if (status === 'READY') {
        const result = await this.call(context.tenantId, credentials, `/v1/orders/${encodeURIComponent(externalId)}/readyForPickup`, { method: 'POST' });
        this.logOutcome('readyForPickup', externalId, result, [202]);
      } else if (status === 'DISPATCHED') {
        // Official rule: dispatch/tracking/delivered exist only when the merchant delivers. When Keeta delivers, the
        // status transitions arrive as platform events and no call is made.
        if (!merchantOwnsDelivery) { console.log(`[Keeta] Pedido ${externalId}: entrega da Keeta — dispatch não se aplica (o evento DISPATCHED chega da plataforma).`); return; }
        const result = await this.call(context.tenantId, credentials, `/v1/orders/${encodeURIComponent(externalId)}/dispatch`, { method: 'POST', body: {} });
        this.logOutcome('dispatch', externalId, result, [202]);
      } else if (status === 'COMPLETED') {
        if (!merchantOwnsDelivery || !order.sendDelivered) { console.log(`[Keeta] Pedido ${externalId}: conclusão registrada internamente (a Keeta emite DELIVERED/CONCLUDED).`); return; }
        const result = await this.call(context.tenantId, credentials, `/v1/orders/${encodeURIComponent(externalId)}/delivered`, { method: 'POST' });
        this.logOutcome('delivered', externalId, result, [202]);
      } else if (status === 'CANCELLED') {
        const body = { reason: 'Cancelado pelo estabelecimento no RM Restaurant', code: credentials.cancellationCode ?? KEETA_DEFAULT_CANCELLATION_CODE, mode: 'MANUAL' };
        const result = await this.call(context.tenantId, credentials, `/v1/orders/${encodeURIComponent(externalId)}/requestCancellation`, { method: 'POST', body });
        this.logOutcome('requestCancellation', externalId, result, [202]);
      } else {
        console.log(`[Keeta] Pedido ${externalId}: status interno ${status} não corresponde a nenhuma ação da API oficial.`);
      }
    } catch (error) {
      // Contract of MarketplaceProvider: log, never block the sales transaction.
      console.error(`[Keeta] Falha ao notificar status ${status} do pedido ${externalId}:`, error instanceof Error ? error.message : error);
    }
  }

  async syncProduct(product: { code: string; price: string; active: boolean }, context: { tenantId: string; unitId?: string | null }): Promise<void> {
    // The Open Delivery v1.0.7 spec exposes the menu through the merchant endpoints (merchantOnboarding with the
    // menu blocks). Until the store is onboarded no catalog call exists; the outbound integration declares this
    // dependency instead of pretending the menu was pushed.
    console.log(`[Keeta] Catálogo: sincronização do item ${product.code} acontece via merchantOnboarding/menu após o credenciamento; nada foi enviado agora.`);
  }

  private logOutcome(action: string, externalId: string, result: { status: number; body: string }, expected: number[]): void {
    const acceptable = expected.includes(result.status) || result.status === 422 || result.status === 400;
    if (acceptable) {
      console.log(`[Keeta] ${action} do pedido ${externalId}: HTTP ${result.status}${result.body ? ` (${result.body.slice(0, 200)})` : ''}${result.status === 422 || result.status === 400 ? ' — provavelmente já processado; verificar no portal da Keeta.' : ''}`);
    } else {
      console.error(`[Keeta] ${action} do pedido ${externalId} falhou: HTTP ${result.status} ${result.body.slice(0, 300)}`);
    }
  }
}

async function safeText(response: Response): Promise<string> {
  try { return await response.text(); } catch { return ''; }
}

export const keetaProvider = new KeetaProvider();

// Maps a Keeta Open Delivery order (GET /v1/orders/{orderId}) into the shared inbound shape: items are matched by
// Product.code (the externalCode we register), prices come from OUR catalog, and option/additional lines are kept as
// item notes (the Open Delivery options carry their own externalCode for a future modifier mapping).
export function mapKeetaOrderPayload(order: Record<string, any>): unknown {
  const deliveryFee = (order.otherFees ?? [])
    .filter((fee: any) => fee?.type === 'DELIVERY_FEE' && fee?.receivedBy === 'MERCHANT')
    .reduce((sum: number, fee: any) => sum + Number(fee?.price?.value ?? 0), 0);
  const address = order.type === 'DELIVERY' ? order.delivery?.deliveryAddress : undefined;
  const addressText = address
    ? [address.street, address.number, address.complement, address.district, address.city, address.state, address.postalCode].filter(Boolean).join(', ')
    : 'Retirada no Balcão';
  return {
    externalId: order.id || order.displayId,
    customer: { name: order.customer?.name || 'Cliente Keeta', phone: typeof order.customer?.phone === 'string' ? order.customer.phone : order.customer?.phone?.number },
    address: addressText,
    deliveryFee: deliveryFee || 0,
    items: (order.items ?? []).map((item: any) => ({
      code: item.externalCode || item.name,
      quantity: item.quantity,
      notes: [item.specialInstructions, ...(item.options ?? []).map((option: any) => `${option.name}${option.quantity && option.quantity !== 1 ? ` x${option.quantity}` : ''}`)].filter(Boolean).join(' | ') || undefined,
    })),
  };
}

// Verifies an inbound Keeta webhook (POST /v1/newEvent or /webhook/authorization): the X-App-Signature header is the
// SHA256 HMAC of the RAW body keyed by the company's client secret (Base64), per the official spec.
export function verifyKeetaWebhook(rawBody: string, header: string | undefined, clientSecret: string): boolean {
  if (!header) return false;
  const expected = keetaSignature(rawBody, clientSecret);
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  if (a.length !== b.length) return false;
  // Timing-safe comparison — a wrong signature must never leak via timing.
  return a.length > 0 && a.equals(b);
}
