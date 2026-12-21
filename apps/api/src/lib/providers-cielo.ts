import type { PaymentMethod } from '@prisma/client';
import type { IncomingHttpHeaders } from 'node:http';
import type { ChargeRequest, ChargeResult, PaymentProvider, WebhookEvent } from './providers';

// ---- Official Cielo E-commerce API 3.0 (docs.cielo.com.br/ecommerce-cielo) ----
// Endpoints verified in the official documentation:
// - Create sale:   POST {saleBase}/1/sales          (sandbox: apisandbox.cieloecommerce.cielo.com.br / production: api.cieloecommerce.cielo.com.br)
// - Consult sale:  GET  {queryBase}/1/sales/{PaymentId} (sandbox: apiquerysandbox... / production: apiquery...) — note the DIFFERENT host for queries.
// - Headers: MerchantId (GUID, required), MerchantKey (40 chars, required), RequestId (optional).
// - PIX (provider "Cielo2", the integration required for new Pix integrations since 2025-09-01):
//     Payment { Type: 'Pix', Provider: 'Cielo2', Amount: cents, QrCode: { Expiration: seconds } } (default expiry 24h when omitted).
//     Response: Payment.PaymentId (query key), Payment.QrCodeString (copy-and-paste code), Payment.SentOrderId (txid).
// - Status semantics (official): 2 = paid (query returns EndToEndId once paid), 12 = pending (stays 12 even after the QR expires —
//   cancellation is a separate endpoint). Unknown values are never mapped: the adapter reports "pending" instead of inventing outcomes.
// - Notifications/webhooks from Cielo carry NO verifiable signature: per the PaymentProvider contract, parseWebhook returns null and the
//   payment state is only accepted through the authenticated GET consultation (the same source-of-truth rule Cielo itself recommends).
// - The official warning stands: the Cielo2 Pix integration has NO sandbox environment yet.
const SALE_BASE = { SANDBOX: 'https://apisandbox.cieloecommerce.cielo.com.br', PRODUCTION: 'https://api.cieloecommerce.cielo.com.br' } as const;
const QUERY_BASE = { SANDBOX: 'https://apiquerysandbox.cieloecommerce.cielo.com.br', PRODUCTION: 'https://apiquery.cieloecommerce.cielo.com.br' } as const;
const PIX_QR_EXPIRATION_SECONDS = 3600;

export type CieloConfig = { merchantId: string; merchantKey: string; environment: 'SANDBOX' | 'PRODUCTION' };

export class CieloEcommerceProvider implements PaymentProvider {
  readonly name = 'cielo';

  // `http` is injectable so tests exercise the real request logic without network.
  constructor(private readonly http: typeof fetch = fetch, private readonly config: CieloConfig) {}

  private headers(contentType = false): Record<string, string> {
    return { MerchantId: this.config.merchantId, MerchantKey: this.config.merchantKey, ...(contentType ? { 'Content-Type': 'application/json' } : {}) };
  }

  async createCharge(request: ChargeRequest): Promise<ChargeResult> {
    // Only PIX here: card sales need card data/tokenization, which the charge flow does not carry.
    if (request.method !== ('PIX' as PaymentMethod)) throw new Error('O adaptador Cielo E-commerce gera apenas cobranças PIX (QR Code); cartão exige dados de cartão/tokenização e homologação própria.');
    // MerchantOrderId: official limit of 25 characters, no special characters — sanitize the charge id (a UUID) to alphanumerics.
    const merchantOrderId = request.chargeId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 25);
    const cents = Math.round(Number(request.amount) * 100);
    if (!Number.isFinite(cents) || cents <= 0) throw new Error('Valor da cobrança inválido para a Cielo (Amount é inteiro em centavos).');
    const response = await this.http(`${SALE_BASE[this.config.environment]}/1/sales`, {
      method: 'POST',
      headers: this.headers(true),
      body: JSON.stringify({
        MerchantOrderId: merchantOrderId,
        // The charge flow carries no customer identity; the order description is sent as the dashboard label only.
        Customer: { Name: request.description },
        Payment: { Type: 'Pix', Provider: 'Cielo2', Amount: cents, QrCode: { Expiration: PIX_QR_EXPIRATION_SECONDS } },
      }),
    });
    if (!response.ok) throw new Error(`Cielo recusou a criação da cobrança (${response.status}): ${(await response.text()).slice(0, 300)}`);
    const payload = await response.json() as { Payment?: { PaymentId?: string; QrCodeString?: string } };
    if (!payload.Payment?.PaymentId) throw new Error('Cielo não devolveu PaymentId para a cobrança PIX.');
    return { externalRef: payload.Payment.PaymentId, qrPayload: payload.Payment.QrCodeString };
  }
  parseWebhook(_headers: IncomingHttpHeaders, _rawBody: Buffer): WebhookEvent | null {
    // Cielo E-commerce notifications are unsigned HTTP POSTs: accepting their body would be unauthenticated money input.
    // The charge state is only accepted from the authenticated GET consultation (query below / POST /payments/charges/:id/sync).
    return null;
  }

  async query(externalRef: string): Promise<WebhookEvent | null> {
    const response = await this.http(`${QUERY_BASE[this.config.environment]}/1/sales/${encodeURIComponent(externalRef)}`, { method: 'GET', headers: this.headers() });
    if (response.status === 404) { console.warn(`[Cielo] Consulta da cobrança ${externalRef}: não encontrada na Cielo; mantendo pendente.`); return null; }
    if (!response.ok) throw new Error(`Consulta Cielo falhou (${response.status}).`);
    const payload = await response.json() as { Payment?: { Status?: number } };
    const status = payload.Payment?.Status;
    if (status === 2) return { externalRef, status: 'PAID' };
    if (status === 12) return null; // officially still pending (even after QR expiry)
    console.warn(`[Cielo] Cobrança ${externalRef}: status oficial ${status} não mapeado; mantendo pendente para revisão.`);
    return null;
  }
}

export function createCieloProviderFromEnv(http: typeof fetch = fetch): CieloEcommerceProvider | null {
  const merchantId = process.env.CIELO_MERCHANT_ID?.trim();
  const merchantKey = process.env.CIELO_MERCHANT_KEY?.trim();
  if (!merchantId || !merchantKey) return null;
  const environment = (process.env.CIELO_ENVIRONMENT ?? '').trim().toUpperCase() === 'PRODUCTION' ? 'PRODUCTION' as const : 'SANDBOX' as const;
  return new CieloEcommerceProvider(http, { merchantId, merchantKey, environment });
}