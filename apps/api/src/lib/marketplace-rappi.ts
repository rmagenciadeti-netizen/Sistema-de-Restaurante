import { createHmac } from 'node:crypto';
import { MarketplaceProvider } from './providers';
import { loadMarketplaceProviderCredentials } from './marketplace-provider-config';

// ---- Rappi Restaurants Public API (dev-portal.rappi.com/pt) ----
// Endpoints verified in the official developer portal on 21/12/2026 (archived at
// docs/RM-INTEGRACOES/vendor/rappi-orders-reference.md). Nothing is invented:
// - Auth:    POST {domain}/restaurants/auth/v1/token/login/integrations/ {client_id, client_secret} → access_token
//            valid for one week. Requests authenticate with the custom header `x-authorization: Bearer {token}`.
// - Orders:  GET  {domain}/api/v2/restaurants-integrations-public-api/orders              (new orders)
//            GET  …/orders/status/sent                                                     (sent orders)
//            PUT  …/orders/{orderId}/take/{cookingTime}                                    (accept + cooking time)
//            PUT  …/orders/{orderId}/reject      {reason, cancel_type?, items_skus?}       (reject)
//            POST …/orders/{orderId}/ready-for-pickup                                      (max 3 calls per order)
//            GET  …/orders/{orderId}/events                                                (order event history)
// - Webhooks: NEW_ORDER (same payload as GET orders), NEW_ORDER_SCHEDULED(+CANCELLED), ORDER_EVENT_CANCEL,
//            ORDER_OTHER_EVENT, MENU_*, PING, STORE_CONNECTIVITY, ORDER_RT_TRACKING, STORE_PROVISIONING_STATUS.
//            Registered per integration with POST /clients/{clientId}/webhooks. Signature: the header carries
//            `t=<timestamp>,sign=<hmac>`; the expected signature is HMAC-SHA256("{t}.{rawBody}", webhookSecret).
// Prices come in the smallest currency unit (example: 28900 = 289.00) and are NOT used to bill — the inbound order
// is priced by OUR catalog, matching items by `sku`.
export const RAPPI_ORDERS_PATH = '/api/v2/restaurants-integrations-public-api';

export type RappiCredentials = { apiUrl: string; clientId: string; clientSecret: string; webhookSecret?: string };

export function rappiCredentialsOf(values: Record<string, string> | null): RappiCredentials | null {
  if (!values?.clientId || !values?.clientSecret || !values?.apiUrl) return null;
  return { apiUrl: values.apiUrl.replace(/\/$/, ''), clientId: values.clientId, clientSecret: values.clientSecret, webhookSecret: values.webhookSecret || undefined };
}

// Verifies a Rappi webhook signature per the official rule: the header lists `t=<ts>,sign=<hmac>` (comma-separated
// pairs) and the expected value is HMAC-SHA256("<ts>.<rawBody>", webhookSecret). Header name to be confirmed at
// accreditation (the portal's homologation module tests it) — the three names used in practice are accepted here.
export function rappiWebhookTimestampAndSignature(headers: Record<string, string | undefined>): { t: string; sign: string } | null {
  const candidates = [headers['rappi-signature'], headers['x-rappi-signature'], headers['signature']].filter(Boolean) as string[];
  for (const raw of candidates) {
    const parts = Object.fromEntries(raw.split(',').map(piece => piece.split('=').map(side => side.trim()) as [string, string]));
    if (parts.t && parts.sign) return { t: parts.t, sign: parts.sign };
  }
  return null;
}

export const rappiSignature = (timestamp: string, rawBody: string, webhookSecret: string): string =>
  createHmac('sha256', webhookSecret).update(`${timestamp}.${rawBody}`).digest('hex');

export function verifyRappiWebhook(rawBody: string, headers: Record<string, string | undefined>, webhookSecret: string): boolean {
  const extracted = rappiWebhookTimestampAndSignature(headers);
  if (!extracted) return false;
  const expected = rappiSignature(extracted.t, rawBody, webhookSecret);
  const a = Buffer.from(expected);
  const b = Buffer.from(extracted.sign);
  return a.length === b.length && a.equals(b);
}

type CachedToken = { token: string; expiresAt: number };
type Loader = (tenantId: string) => Promise<Record<string, string> | null>;

export class RappiProvider implements MarketplaceProvider {
  readonly name = 'rappi';
  private readonly tokens = new Map<string, CachedToken>();

  constructor(private readonly http: typeof fetch = fetch, private readonly loadCredentials: Loader = (tenantId: string) => loadMarketplaceProviderCredentials(tenantId, 'rappi')) {}

  private async accessToken(tenantId: string, credentials: RappiCredentials, forceRefresh = false): Promise<string> {
    const cached = this.tokens.get(tenantId);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.token;
    const response = await this.http(`${credentials.apiUrl}/restaurants/auth/v1/token/login/integrations/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: credentials.clientId, client_secret: credentials.clientSecret }),
    });
    if (!response.ok) throw new Error(`Rappi auth falhou (${response.status}); confira clientId/clientSecret e o credenciamento junto ao Rappi.`);
    const payload = await response.json() as { access_token?: string; token?: string };
    const token = payload.access_token ?? payload.token;
    if (!token) throw new Error('Rappi auth não devolveu access_token.');
    // Official token lifetime: one week; refresh with a one-day margin.
    this.tokens.set(tenantId, { token, expiresAt: Date.now() + 6 * 86_400_000 });
    return token;
  }

  private async call(tenantId: string, credentials: RappiCredentials, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<{ status: number; ok: boolean; body: string }> {
    // The token is resolved per attempt so a 401 retry uses the refreshed value.
    const request = (): Promise<Response> => this.accessToken(tenantId, credentials).then(token => this.http(`${credentials.apiUrl}${RAPPI_ORDERS_PATH}${path}`, {
      method,
      headers: { 'x-authorization': `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    let response = await request();
    if (response.status === 401) {
      await this.accessToken(tenantId, credentials, true);
      response = await request();
    }
    return { status: response.status, ok: response.ok, body: await safeText(response) };
  }

  // Official polling of new orders. The NEW_ORDER webhook carries the same payload; both paths share the mapping.
  async newOrders(tenantId: string, credentials: RappiCredentials): Promise<Array<Record<string, any>>> {
    const result = await this.call(tenantId, credentials, 'GET', '/orders');
    if (result.status === 204 || result.body.trim() === '') return [];
    if (!result.ok) throw new Error(`Rappi polling falhou (${result.status}).`);
    let payload: unknown;
    try { payload = JSON.parse(result.body); } catch { throw new Error('Rappi polling devolveu um formato ilegível.'); }
    if (!Array.isArray(payload)) throw new Error('Rappi polling devolveu um formato inesperado.');
    return payload as Array<Record<string, any>>;
  }

  async takeOrder(tenantId: string, credentials: RappiCredentials, orderId: string, cookingTime: number): Promise<{ status: number }> {
    const result = await this.call(tenantId, credentials, 'PUT', `/orders/${encodeURIComponent(orderId)}/take/${Math.max(0, Math.round(cookingTime))}`);
    this.logOutcome('take', orderId, result, [200, 204]);
    return { status: result.status };
  }

  async markReadyForPickup(tenantId: string, credentials: RappiCredentials, orderId: string): Promise<void> {
    // Official note: at most 3 calls per order (further calls are ignored and may be flagged as misuse).
    const result = await this.call(tenantId, credentials, 'POST', `/orders/${encodeURIComponent(orderId)}/ready-for-pickup`);
    this.logOutcome('ready-for-pickup', orderId, result, [200, 204]);
  }

  async sendStatusUpdate(externalId: string, status: string, context: { tenantId: string; unitId?: string | null; payload?: any }): Promise<void> {
    const credentials = rappiCredentialsOf(await this.loadCredentials(context.tenantId));
    if (!credentials) {
      console.warn(`[Rappi] Pedido ${externalId}: integração aguardando credenciais; status ${status} NÃO foi enviado ao Rappi.`);
      return;
    }
    try {
      if (status === 'READY') {
        await this.markReadyForPickup(context.tenantId, credentials, externalId);
      } else if (status === 'CANCELLED') {
        // The published restaurant API has no cancel-after-accept endpoint (reject covers only the intake flow);
        // cancelling an accepted order goes through the integration manager (TAM).
        console.error(`[Rappi] Pedido ${externalId}: cancelamento pós-aceite não tem endpoint público documentado — acione o TAM no portal de integradores; o pedido segue no Rappi.`);
      } else {
        console.log(`[Rappi] Pedido ${externalId}: status interno ${status} não corresponde a nenhuma ação da API oficial (as transições chegam pelos eventos da plataforma).`);
      }
    } catch (error) {
      // Contract of MarketplaceProvider: log, never block the sales transaction.
      console.error(`[Rappi] Falha ao notificar status ${status} do pedido ${externalId}:`, error instanceof Error ? error.message : error);
    }
  }

  async syncProduct(product: { code: string; price: string; active: boolean }, context: { tenantId: string; unitId?: string | null }): Promise<void> {
    // Menu sync lives in the partner flow (menus are uploaded/approved in the partner portal — MENU_* webhooks).
    console.log(`[Rappi] Catálogo: o cardápio é gerenciado no portal do parceiro (eventos MENU_APPROVED/REJECTED); nada foi enviado agora para ${product.code}.`);
  }

  private logOutcome(action: string, orderId: string, result: { status: number; body: string }, expected: number[]): void {
    const acceptable = expected.includes(result.status) || result.status === 409 || result.status === 400;
    if (acceptable) {
      console.log(`[Rappi] ${action} do pedido ${orderId}: HTTP ${result.status}${result.body ? ` (${result.body.slice(0, 200)})` : ''}${result.status === 409 || result.status === 400 ? ' — provavelmente já processado; verificar no portal de integradores.' : ''}`);
    } else {
      console.error(`[Rappi] ${action} do pedido ${orderId} falhou: HTTP ${result.status} ${result.body.slice(0, 300)}`);
    }
  }
}

async function safeText(response: Response): Promise<string> {
  try { return await response.text(); } catch { return ''; }
}

export const rappiProvider = new RappiProvider();

// Maps a Rappi order (GET orders / NEW_ORDER webhook payload) into the shared inbound shape: items are matched by
// `sku` (the code we register), prices come from OUR catalog, and toppings/comments are kept as item notes.
export function mapRappiOrderPayload(payload: Record<string, any>): unknown {
  const detail = payload.order_detail ?? payload;
  const address = detail.delivery_information;
  const addressText = detail.delivery_method === 'delivery' && address
    ? address.complete_address || [address.street_name, address.street_number, address.neighborhood, address.city, address.postal_code].filter(Boolean).join(', ')
    : 'Retirada no Balcão';
  return {
    externalId: String(detail.order_id),
    customer: { name: detail.customer?.name ?? detail.billing_information?.name ?? 'Cliente Rappi', phone: detail.customer?.phone ?? detail.billing_information?.phone },
    address: addressText,
    deliveryFee: detail.delivery_method === 'delivery' && detail.totals?.charges?.shipping != null ? Number(detail.totals.charges.shipping) / 100 : 0,
    items: (detail.items ?? []).map((item: any) => ({
      code: item.sku ?? item.id ?? item.name,
      quantity: item.quantity,
      notes: [item.comments, ...(item.subitems ?? []).map((sub: any) => `${sub.name}${sub.quantity && sub.quantity !== 1 ? ` x${sub.quantity}` : ''}`)].filter(Boolean).join(' | ') || undefined,
    })),
  };
}