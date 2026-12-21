import { Prisma } from '@prisma/client';
import { MarketplaceProvider } from './providers';
import { loadMarketplaceProviderCredentials } from './marketplace-provider-config';

// ---- Official iFood Merchant API (developer.ifood.com.br) ----
// Endpoints verified in the official documentation (developer.ifood.com.br, módulo Order):
// - Token:    POST https://merchant-api.ifood.com.br/authentication/v1.0/oauth/token
//             Content-Type: application/x-www-form-urlencoded; fields per official docs: grantType=client_credentials, clientId, clientSecret.
// - Status:   POST /order/v1.0/orders/{id}/confirm            (official SLA: confirm within 8 minutes after PLACED)
//             POST /order/v1.0/orders/{id}/startPreparation
//             POST /order/v1.0/orders/{id}/readyToPickup      (mandatory for TAKEOUT, DINE_IN and DELIVERY)
//             POST /order/v1.0/orders/{id}/dispatch           body { "deliveredBy": "MERCHANT" } — own delivery only
// - Cancel:   GET  /order/v1.0/orders/{id}/cancellationReasons → POST /order/v1.0/orders/{id}/requestCancellation { "reason": "<code>" }
//             202 = accepted for processing; the final outcome arrives as a CANCELLED or CANCELLATION_REQUEST_FAILED polling event.
//             Official codes include 501 (PROBLEMAS DE SISTEMA), 503 (ITEM INDISPONÍVEL); treat `reason` as a string.
// - Events:   GET  /order/v1.0/orders:polling (+ acknowledgment of processed events)
// CONCLUDED (code CON) is emitted by iFood itself (delivery confirmed/timeout) — the official pages list no integrator conclude endpoint.
export const IFOOD_API_BASE = 'https://merchant-api.ifood.com.br';
const TOKEN_MARGIN_MS = 60_000;
const DEFAULT_CANCELLATION_REASON = '501';

export type IfoodCredentials = { clientId: string; clientSecret: string; merchantId?: string; cancellationReason?: string };

export function ifoodCredentialsOf(values: Record<string, string> | null): IfoodCredentials | null {
  if (!values?.clientId || !values?.clientSecret) return null;
  return { clientId: values.clientId, clientSecret: values.clientSecret, merchantId: values.merchantId || undefined, cancellationReason: values.cancellationReason || undefined };
}

type CachedToken = { token: string; expiresAt: number };
type Loader = (tenantId: string) => Promise<Record<string, string> | null>;

export class IfoodProvider implements MarketplaceProvider {
  readonly name = 'ifood';
  private readonly tokens = new Map<string, CachedToken>();

  // `http` and `loadCredentials` are injectable so tests exercise the real request logic without network or database.
  constructor(private readonly http: typeof fetch = fetch, private readonly loadCredentials: Loader = (tenantId: string) => loadMarketplaceProviderCredentials(tenantId, 'ifood')) {}

  private async accessToken(tenantId: string, credentials: IfoodCredentials, forceRefresh = false): Promise<string> {
    const cached = this.tokens.get(tenantId);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.token;
    const response = await this.http(`${IFOOD_API_BASE}/authentication/v1.0/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grantType: 'client_credentials', clientId: credentials.clientId, clientSecret: credentials.clientSecret }).toString(),
    });
    if (!response.ok) throw new Error(`iFood auth falhou (${response.status}); confira clientId/clientSecret e o credenciamento do aplicativo.`);
    const payload = await response.json() as { accessToken?: string; expiresInSeconds?: number; expiresIn?: number };
    if (!payload.accessToken) throw new Error('iFood auth não devolveu accessToken.');
    const ttl = Number(payload.expiresInSeconds ?? payload.expiresIn ?? 3600);
    const token = { token: payload.accessToken, expiresAt: Date.now() + Math.max(60, ttl * 1000 - TOKEN_MARGIN_MS) };
    this.tokens.set(tenantId, token);
    return token.token;
  }

  private async call(tenantId: string, credentials: IfoodCredentials, path: string, init: { method: 'POST' | 'GET' | 'PATCH'; body?: Record<string, unknown> | Array<Record<string, unknown>> }): Promise<{ status: number; ok: boolean; body: string }> {
    const token = await this.accessToken(tenantId, credentials);
    const response = await this.http(`${IFOOD_API_BASE}${path}`, {
      method: init.method,
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    if (response.status === 401) {
      // Token expired or revoked: refresh once and retry once; a second 401 is a real credential problem.
      const refreshed = await this.accessToken(tenantId, credentials, true);
      const retry = await this.http(`${IFOOD_API_BASE}${path}`, {
        method: init.method,
        headers: { Authorization: `Bearer ${refreshed}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
      });
      return { status: retry.status, ok: retry.ok, body: await safeText(retry) };
    }
    return { status: response.status, ok: response.ok, body: await safeText(response) };
  }

  async sendStatusUpdate(externalId: string, status: string, context: { tenantId: string; unitId?: string | null; payload?: any }): Promise<void> {
    const credentials = ifoodCredentialsOf(await this.loadCredentials(context.tenantId));
    if (!credentials) {
      console.warn(`[iFood] Pedido ${externalId}: integração aguardando credenciais (Portal do Desenvolvedor › Meus apps); status ${status} NÃO foi enviado ao iFood.`);
      return;
    }
    try {
      if (status === 'PREPARING') {
        await this.confirmAndPrepare(context.tenantId, credentials, externalId);
      } else if (status === 'READY') {
        const result = await this.call(context.tenantId, credentials, `/order/v1.0/orders/${externalId}/readyToPickup`, { method: 'POST' });
        this.logOutcome('readyToPickup', externalId, result, [202]);
      } else if (status === 'DISPATCHED') {
        // Official doc: dispatch is only for own delivery (deliveredBy: MERCHANT) and requires readyToPickup first.
        const result = await this.call(context.tenantId, credentials, `/order/v1.0/orders/${externalId}/dispatch`, { method: 'POST', body: { deliveredBy: 'MERCHANT' } });
        this.logOutcome('dispatch', externalId, result, [202]);
      } else if (status === 'COMPLETED') {
        // The official event catalog has CONCLUDED emitted by iFood itself (delivery confirmed/timeout); the integrator has no conclude endpoint.
        console.log(`[iFood] Pedido ${externalId}: conclusão registrada internamente (o iFood gera o evento CONCLUDED).`);
      } else if (status === 'CANCELLED') {
        await this.requestCancellation(context.tenantId, credentials, externalId);
      } else {
        console.log(`[iFood] Pedido ${externalId}: status interno ${status} não corresponde a nenhuma ação da API oficial.`);
      }
    } catch (error) {
      // Contract of MarketplaceProvider: log, never block the sales transaction.
      console.error(`[iFood] Falha ao notificar status ${status} do pedido ${externalId}:`, error instanceof Error ? error.message : error);
    }
  }

  // Official polling: GET /order/v1.0/orders:polling returns the pending events (PLC/PLACED, CFM/CONFIRMED, CAN/CANCELLED…).
  // Per the official docs, only events successfully processed may be acknowledged — failures come back on the next poll.
  async pollEvents(tenantId: string, credentials: IfoodCredentials): Promise<Array<{ id: string; code: string; orderId: string; fullCode: string; merchantId?: string }>> {
    const token = await this.accessToken(tenantId, credentials);
    const response = await this.http(`${IFOOD_API_BASE}/order/v1.0/orders:polling`, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
    if (response.status === 204) return [];
    if (!response.ok) throw new Error(`iFood polling falhou (${response.status}).`);
    const payload = await response.json() as unknown;
    if (!Array.isArray(payload)) throw new Error('iFood polling devolveu um formato inesperado.');
    return (payload as Array<Record<string, unknown>>)
      .filter(event => typeof event.id === 'string' && typeof event.orderId === 'string')
      .map(event => ({ id: String(event.id), code: String(event.code ?? ''), orderId: String(event.orderId), fullCode: String(event.fullCode ?? event.code ?? ''), merchantId: typeof event.merchantId === 'string' ? event.merchantId : undefined }));
  }

  async acknowledgeEvents(tenantId: string, credentials: IfoodCredentials, eventIds: string[]): Promise<void> {
    if (eventIds.length === 0) return;
    await this.call(tenantId, credentials, '/order/v1.0/events/acknowledgment', { method: 'POST', body: { eventIds } });
  }

  async orderDetails(tenantId: string, credentials: IfoodCredentials, orderId: string): Promise<Record<string, unknown>> {
    const result = await this.call(tenantId, credentials, `/order/v1.0/orders/${encodeURIComponent(orderId)}`, { method: 'GET' });
    if (!result.ok) throw new Error(`Detalhes do pedido iFood ${orderId} falharam (${result.status}).`);
    try { return JSON.parse(result.body) as Record<string, unknown>; }
    catch { throw new Error(`Detalhes do pedido iFood ${orderId} vieram ilegíveis.`); }
  }

  private async confirmAndPrepare(tenantId: string, credentials: IfoodCredentials, externalId: string): Promise<void> {
    // Official flow: confirm first (8-minute SLA from PLACED), then startPreparation. A 409/400 here usually means
    // the order was already confirmed (or is past the confirm window): logged, never retried blindly.
    const confirm = await this.call(tenantId, credentials, `/order/v1.0/orders/${externalId}/confirm`, { method: 'POST' });
    this.logOutcome('confirm', externalId, confirm, [202]);
    if (confirm.status === 202) {
      const prepare = await this.call(tenantId, credentials, `/order/v1.0/orders/${externalId}/startPreparation`, { method: 'POST' });
      this.logOutcome('startPreparation', externalId, prepare, [202]);
    }
  }

  private async requestCancellation(tenantId: string, credentials: IfoodCredentials, externalId: string): Promise<void> {
    // Official flow: the reason code must come from the per-order list returned by cancellationReasons.
    const reasons = await this.call(tenantId, credentials, `/order/v1.0/orders/${externalId}/cancellationReasons`, { method: 'GET' });
    if (!reasons.ok) { this.logOutcome('cancellationReasons', externalId, reasons, [200]); return; }
    let codes: string[] = [];
    try {
      const parsed = JSON.parse(reasons.body) as { reasons?: Array<{ code?: string }> };
      codes = (parsed.reasons ?? []).map(item => String(item.code ?? '')).filter(Boolean);
    } catch { codes = []; }
    if (codes.length === 0) {
      console.error(`[iFood] Pedido ${externalId}: cancelamento NÃO solicitado — a lista oficial de motivos veio vazia/ilegível.`);
      return;
    }
    const wanted = credentials.cancellationReason && codes.includes(credentials.cancellationReason) ? credentials.cancellationReason : (codes.includes(DEFAULT_CANCELLATION_REASON) ? DEFAULT_CANCELLATION_REASON : codes[0]);
    const result = await this.call(tenantId, credentials, `/order/v1.0/orders/${externalId}/requestCancellation`, { method: 'POST', body: { reason: wanted } });
    this.logOutcome(`requestCancellation(reason=${wanted})`, externalId, result, [202]);
    if (result.status === 202) {
      console.log(`[iFood] Pedido ${externalId}: cancelamento aceito para processamento; o desfecho oficial chega como evento CANCELLED ou CANCELLATION_REQUEST_FAILED.`);
    }
  }

  private logOutcome(action: string, externalId: string, result: { status: number; body: string }, expected: number[]): void {
    const acceptable = expected.includes(result.status) || result.status === 409 || result.status === 400;
    if (acceptable) {
      console.log(`[iFood] ${action} do pedido ${externalId}: HTTP ${result.status}${result.body ? ` (${result.body.slice(0, 200)})` : ''}${result.status === 409 || result.status === 400 ? ' — provavelmente já processado; verificar no Portal do Parceiro.' : ''}`);
    } else {
      console.error(`[iFood] ${action} do pedido ${externalId} falhou: HTTP ${result.status} ${result.body.slice(0, 300)}`);
    }
  }

  async syncProduct(product: { code: string; price: string; active: boolean }, context: { tenantId: string; unitId?: string | null }): Promise<void> {
    // Official iFood Catalog API v2.0 (developer.ifood.com.br, módulo Catalog): batch price and status updates are
    // PATCH /catalog/v2.0/merchants/{merchantId}/products/price and .../products/status, addressing the product by
    // `externalCode` (the RM Product.code, the same key the inbound order mapping uses) with resources ['ITEM'].
    const credentials = ifoodCredentialsOf(await this.loadCredentials(context.tenantId));
    if (!credentials) {
      console.warn(`[iFood] Produto ${product.code}: integração aguardando credenciais; nada foi enviado ao catálogo do iFood.`);
      return;
    }
    if (!credentials.merchantId) {
      console.warn(`[iFood] Produto ${product.code}: sincronização de catálogo requer o merchantId da loja cadastrado nas credenciais; nada foi enviado.`);
      return;
    }
    const base = `/catalog/v2.0/merchants/${credentials.merchantId}`;
    try {
      const price = await this.call(context.tenantId, credentials, `${base}/products/price`, { method: 'PATCH', body: [{ externalCode: product.code, price: { value: Number(product.price) }, resources: ['ITEM'] }] });
      this.logCatalogOutcome('preço', product.code, price);
      const availability = await this.call(context.tenantId, credentials, `${base}/products/status`, { method: 'PATCH', body: [{ externalCode: product.code, status: product.active ? 'AVAILABLE' : 'UNAVAILABLE', resources: ['ITEM'] }] });
      this.logCatalogOutcome('disponibilidade', product.code, availability);
    } catch (error) {
      // Contract of MarketplaceProvider: log, never block the product save.
      console.error(`[iFood] Falha ao sincronizar o produto ${product.code} no catálogo:`, error instanceof Error ? error.message : error);
    }
  }

  private logCatalogOutcome(operation: string, code: string, result: { status: number; body: string }): void {
    if (result.status === 200 || result.status === 202) {
      console.log(`[iFood] Catálogo — ${operation} do produto ${code}: HTTP ${result.status}${result.body ? ` (${result.body.slice(0, 200)})` : ''}`);
    } else {
      console.error(`[iFood] Catálogo — ${operation} do produto ${code} falhou: HTTP ${result.status} ${result.body.slice(0, 300)}`);
    }
  }
}

async function safeText(response: Response): Promise<string> {
  try { return await response.text(); } catch { return ''; }
}

export const ifoodProvider = new IfoodProvider();

export async function notifyIfoodStatus(tx: Prisma.TransactionClient, orderId: string, status: string) {
  const externalOrder = await tx.externalOrder.findUnique({
    where: { orderId },
    select: { source: true, externalId: true, payload: true, tenantId: true },
  });

  if (!externalOrder || externalOrder.source !== 'ifood') return;

  await ifoodProvider.sendStatusUpdate(externalOrder.externalId, status, {
    tenantId: externalOrder.tenantId,
    payload: externalOrder.payload,
  });
}

export async function syncProductToIfood(tx: Prisma.TransactionClient, productId: string) {
  const product = await tx.product.findUnique({ where: { id: productId } });
  if (!product || !product.code) return;

  await ifoodProvider.syncProduct(
    { code: product.code, price: product.price.toString(), active: product.active },
    { tenantId: product.tenantId, unitId: product.unitId }
  );
}
