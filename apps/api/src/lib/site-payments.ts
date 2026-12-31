import crypto from 'node:crypto';
import { prisma } from './prisma';
import { sealWith, openWith } from './secret-box';
import { PAYMENT_PROVIDERS, type ProviderDefinition } from './site-defaults';

const SECRET_ENV = ['PAYMENT_ENCRYPTION_KEY', 'INTEGRATION_ENCRYPTION_KEY', 'MFA_ENCRYPTION_KEY'];
const purpose = (provider: string, environment: string) => `site-payment-provider:${provider}:${environment}`;

export class PaymentProviderError extends Error {
  constructor(message: string, readonly status = 400, readonly code = 'PAYMENT_PROVIDER_ERROR') { super(message); }
}

export const providerDefinition = (key: string) => PAYMENT_PROVIDERS.find(item => item.key === key) ?? null;

export const environmentOf = (config: { environment: string }) => config.environment.toUpperCase() === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';

export function sealCredentials(provider: string, environment: string, credentials: Record<string, string>) {
  return { sealed: sealWith(purpose(provider, environment), SECRET_ENV, JSON.stringify(credentials)) };
}

export function openCredentials(config: { provider: string; environment: string; credentials: unknown }): Record<string, string> {
  const stored = config.credentials as { sealed?: string } | null;
  if (!stored?.sealed) return {};
  try { return JSON.parse(openWith(purpose(config.provider, environmentOf(config)), SECRET_ENV, stored.sealed)) as Record<string, string>; }
  catch { throw new PaymentProviderError('Credenciais do provedor ilegíveis; cadastre novamente.', 500, 'CREDENTIALS_UNREADABLE'); }
}

export function maskSecret(value: unknown) {
  if (typeof value !== 'string' || !value) return null;
  return value.length <= 4 ? '••••' : `••••${value.slice(-4)}`;
}

export function publicProviderConfig(config: { provider: string; environment: string; enabled: boolean; methods: string[]; status: string; publicKey: string | null; credentials: unknown; webhookSecretHint: string | null; lastTestAt: Date | null; lastTestOk: boolean | null; lastTestMessage: string | null; updatedAt: Date }) {
  const def = providerDefinition(config.provider);
  let configured: Record<string, boolean> = {};
  try { const creds = openCredentials(config); configured = Object.fromEntries((def?.requiredFields ?? []).map(field => [field.key, Boolean(creds[field.key])])); } catch { configured = {}; }
  return {
    provider: config.provider, name: def?.name ?? config.provider, environment: config.environment, enabled: config.enabled, methods: config.methods, status: config.status,
    publicKey: config.publicKey, hasCredentials: Object.values(configured).some(Boolean), configuredFields: configured, webhookSecretHint: config.webhookSecretHint,
    lastTestAt: config.lastTestAt, lastTestOk: config.lastTestOk, lastTestMessage: config.lastTestMessage, updatedAt: config.updatedAt,
    implemented: def?.implemented ?? false, description: def?.description ?? '', docsUrl: def?.docsUrl ?? '', capabilities: def?.capabilities ?? [], requiredFields: def?.requiredFields ?? [], webhookHint: def?.webhookHint ?? '',
  };
}

// All providers x environments, creating placeholder rows so the admin screen and webhook lookups always find a definition.
export async function listProviderConfigs() {
  for (const def of PAYMENT_PROVIDERS) {
    for (const environment of ['SANDBOX', 'PRODUCTION']) {
      const existing = await prisma.paymentProviderConfig.findUnique({ where: { provider_environment: { provider: def.key, environment } }, select: { id: true } });
      if (!existing) {
        await prisma.paymentProviderConfig.create({ data: {
          provider: def.key, environment, status: def.implemented ? 'NOT_CONFIGURED' : 'PENDING_HOMOLOGATION', methods: def.methods, capabilities: { items: def.capabilities },
        } }).catch(() => undefined);
      }
    }
  }
  const rows = await prisma.paymentProviderConfig.findMany({ orderBy: [{ provider: 'asc' }, { environment: 'asc' }] });
  return rows.map(publicProviderConfig);
}

export async function activeProviderConfigs() {
  await listProviderConfigs();
  return prisma.paymentProviderConfig.findMany({ where: { enabled: true }, orderBy: [{ provider: 'asc' }, { environment: 'asc' }] });
}

export async function saveProviderConfig(input: { provider: string; environment: string; enabled?: boolean; methods?: string[]; credentials?: Record<string, string | null | undefined>; publicKey?: string | null; webhookToken?: string | null }) {
  const def = providerDefinition(input.provider);
  if (!def) throw new PaymentProviderError('Provedor desconhecido.', 404, 'PROVIDER_NOT_FOUND');
  const environment = input.environment === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';
  const row = await prisma.paymentProviderConfig.findUnique({ where: { provider_environment: { provider: def.key, environment } } });
  const current = row ? openCredentials(row) : {};
  const next = { ...current };
  for (const field of def.requiredFields) {
    const value = input.credentials?.[field.key];
    if (typeof value === 'string' && value.trim()) next[field.key] = value.trim();
    else if (value === null) delete next[field.key];
  }
  if (input.webhookToken?.trim()) next.webhookToken = input.webhookToken.trim();
  const complete = def.requiredFields.every(field => Boolean(next[field.key]));
  const methods = (input.methods ?? row?.methods ?? def.methods).filter(method => def.methods.includes(method));
  const enabled = Boolean(input.enabled ?? row?.enabled ?? false);
  if (enabled && !complete) throw new PaymentProviderError('Preencha todas as credenciais obrigatórias antes de ativar este provedor.', 422, 'CREDENTIALS_REQUIRED');
  if (enabled && !def.implemented) throw new PaymentProviderError('Este provedor ainda não possui adaptador homologado; mantenha-o desativado até a homologação.', 422, 'PROVIDER_NOT_IMPLEMENTED');
  const status = !complete ? (def.implemented ? 'NOT_CONFIGURED' : 'PENDING_CREDENTIALS') : def.implemented ? (enabled ? 'CONFIGURED' : row?.status === 'CONNECTED' ? 'CONNECTED' : 'CONFIGURED') : 'PENDING_HOMOLOGATION';
  const data = {
    enabled, methods: methods.length ? methods : def.methods, status, publicKey: input.publicKey !== undefined ? (input.publicKey?.trim() || null) : row?.publicKey ?? null,
    credentials: Object.keys(next).length ? sealCredentials(def.key, environment, next) : undefined,
    webhookSecretHint: maskSecret(next.webhookToken), capabilities: { items: def.capabilities }, updatedAt: new Date(),
  };
  const saved = await prisma.paymentProviderConfig.upsert({ where: { provider_environment: { provider: def.key, environment } }, create: { provider: def.key, environment, ...data, credentials: data.credentials }, update: data });
  return publicProviderConfig(saved);
}

async function logAction(config: { id?: string; provider: string; environment: string }, action: string, outcome: string, started: number, summary?: string, httpStatus?: number, error?: string) {
  await prisma.paymentProviderLog.create({ data: { provider: config.provider, environment: config.environment, action, outcome, httpStatus: httpStatus ?? null, summary: summary?.slice(0, 500) ?? null, error: error?.slice(0, 500) ?? null, durationMs: Date.now() - started, configId: null } }).catch(() => undefined);
}

async function asaasFetch(config: { provider: string; environment: string }, path: string, init: { method?: string; body?: unknown } = {}, timeoutMs = 20_000) {
  const credentials = openCredentials(config as never);
  if (!credentials.apiKey) throw new PaymentProviderError('Provedor Asaas sem API Key configurada.', 409, 'PROVIDER_NOT_CONFIGURED');
  const base = environmentOf(config) === 'PRODUCTION' ? 'https://api.asaas.com/v3' : 'https://sandbox.asaas.com/api/v3';
  const started = Date.now();
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, { method: init.method ?? 'GET', headers: { access_token: credentials.apiKey, 'Content-Type': 'application/json', 'User-Agent': 'RM-Restaurant-Evolution/1.0' }, body: init.body === undefined ? undefined : JSON.stringify(init.body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    await logAction(config, `HTTP ${init.method ?? 'GET'} ${path}`, 'NETWORK_ERROR', started, undefined, undefined, error instanceof Error ? error.message : String(error));
    throw new PaymentProviderError(`Falha de rede ao falar com o Asaas: ${error instanceof Error ? error.message : 'erro desconhecido'}`, 502, 'PROVIDER_NETWORK');
  }
  const text = await response.text();
  let payload: Record<string, unknown> = {};
  try { payload = text ? JSON.parse(text) as Record<string, unknown> : {}; } catch { payload = { raw: text.slice(0, 500) }; }
  await logAction(config, `HTTP ${init.method ?? 'GET'} ${path}`, response.ok ? 'OK' : 'HTTP_ERROR', started, summarize(payload), response.status, response.ok ? undefined : errorTextOf(payload, response.status));
  if (!response.ok) throw new PaymentProviderError(errorTextOf(payload, response.status), response.status === 401 || response.status === 403 ? 502 : 502, 'PROVIDER_REJECTED');
  return payload;
}

const errorTextOf = (payload: Record<string, unknown>, status: number) => {
  const errors = Array.isArray(payload.errors) ? payload.errors as { description?: string }[] : [];
  return errors.map(item => item.description).filter(Boolean).join('; ') || `Asaas respondeu HTTP ${status}`;
};
const summarize = (payload: Record<string, unknown>) => JSON.stringify({ id: payload.id, status: payload.status, object: payload.object, errors: payload.errors }).slice(0, 400);

export async function testProviderConnection(provider: string, environment: string) {
  const config = await prisma.paymentProviderConfig.findUnique({ where: { provider_environment: { provider, environment } } });
  if (!config) throw new PaymentProviderError('Configuração não encontrada.', 404, 'PROVIDER_NOT_FOUND');
  const def = providerDefinition(provider);
  if (!def?.implemented) {
    const message = 'Adaptador ainda não homologado: aguardando credenciais/documentação do provedor.';
    await prisma.paymentProviderConfig.update({ where: { id: config.id }, data: { lastTestAt: new Date(), lastTestOk: false, lastTestMessage: message } });
    return { ok: false, message };
  }
  const started = Date.now();
  try {
    const me = await asaasFetch(config, '/finance/balance', {}, 15_000);
    const message = `Conexão validada com o Asaas (${environment}).`;
    await prisma.paymentProviderConfig.update({ where: { id: config.id }, data: { lastTestAt: new Date(), lastTestOk: true, lastTestMessage: message, status: config.enabled ? 'CONNECTED' : 'CONFIGURED' } });
    return { ok: true, message, balance: (me as { balance?: number }).balance ?? null };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha ao consultar o provedor.';
    await prisma.paymentProviderConfig.update({ where: { id: config.id }, data: { lastTestAt: new Date(), lastTestOk: false, lastTestMessage: message.slice(0, 500), status: 'ERROR' } });
    await logAction(config, 'TEST_CONNECTION', 'ERROR', started, undefined, undefined, message);
    return { ok: false, message };
  }
}

export type ChargeRequest = {
  checkoutId: string; amount: number; method: string; dueDate: Date; description: string; externalReference: string;
  customer: { name: string; email: string; phone: string; document: string };
};

export async function createProviderCharge(config: { provider: string; environment: string }, request: ChargeRequest) {
  const def = providerDefinition(config.provider);
  if (!def?.implemented) throw new PaymentProviderError(`${def?.name ?? config.provider} ainda aguarda credenciais/homologação. Escolha outro método ou aguarde a configuração pelo administrador.`, 503, 'PROVIDER_PENDING_HOMOLOGATION');
  if (config.provider !== 'ASAAS') throw new PaymentProviderError('Provedor sem adaptador implementado.', 503, 'PROVIDER_NOT_IMPLEMENTED');
  const billingType = request.method === 'CREDIT_CARD' ? 'CREDIT_CARD' : request.method === 'BOLETO' ? 'BOLETO' : 'PIX';
  const document = request.customer.document.replace(/\D/g, '');
  const customerPayload = await asaasFetch(config, '/customers', { method: 'POST', body: { name: request.customer.name, email: request.customer.email, mobilePhone: request.customer.phone.replace(/\D/g, ''), cpfCnpj: document, externalReference: request.externalReference } });
  const customerId = String(customerPayload.id ?? '');
  if (!customerId) throw new PaymentProviderError('Asaas não retornou o cliente da cobrança.', 502, 'PROVIDER_INVALID_RESPONSE');
  const due = request.dueDate.toISOString().slice(0, 10);
  const payment = await asaasFetch(config, '/payments', { method: 'POST', body: { customer: customerId, billingType, value: Math.round(request.amount * 100) / 100, dueDate: due, description: request.description, externalReference: request.externalReference } });
  const externalId = String(payment.id ?? '');
  if (!externalId) throw new PaymentProviderError('Asaas não retornou o identificador da cobrança.', 502, 'PROVIDER_INVALID_RESPONSE');
  let pixPayload: string | null = null; let pixQrCode: string | null = null; let boletoUrl: string | null = null; let invoiceUrl: string | null = payment.invoiceUrl ? String(payment.invoiceUrl) : null;
  if (billingType === 'PIX') {
    const qr = await asaasFetch(config, `/payments/${encodeURIComponent(externalId)}/pixQrCode`, {});
    pixPayload = qr.payload ? String(qr.payload) : null; pixQrCode = qr.encodedImage ? `data:image/png;base64,${String(qr.encodedImage)}` : null;
  }
  if (billingType === 'BOLETO') {
    const ticket = await asaasFetch(config, `/payments/${encodeURIComponent(externalId)}/identificationField`, {});
    if (ticket.identificationField) pixPayload = String(ticket.identificationField);
  }
  return { externalId, status: String(payment.status ?? 'PENDING'), pixPayload, pixQrCode, boletoUrl, invoiceUrl, raw: { customerId, payment } };
}

// Fetches the current charge status from the provider (reconciliation button / polling fallback).
export async function fetchProviderCharge(config: { provider: string; environment: string }, externalId: string) {
  if (config.provider !== 'ASAAS') throw new PaymentProviderError('Provedor sem adaptador implementado.', 503, 'PROVIDER_NOT_IMPLEMENTED');
  const payment = await asaasFetch(config, `/payments/${encodeURIComponent(externalId)}`, {});
  return { externalId, status: String(payment.status ?? ''), paidAt: payment.paymentDate ? new Date(String(payment.paymentDate)) : null, raw: payment };
}

export function verifyWebhookSignature(provider: string, config: { credentials: unknown } | null, headers: Record<string, string | string[] | undefined>, rawBody?: string) {
  if (provider.toUpperCase() === 'ASAAS') {
    if (!config) return { ok: false, reason: 'Provedor sem configuração para webhook.' };
    const expected = openCredentials(config as never).webhookToken;
    if (!expected) return { ok: false, reason: 'Token de webhook não configurado no provedor.' };
    const header = headers['asaas-access-token'];
    const received = Array.isArray(header) ? header[0] : header;
    if (!received) return { ok: false, reason: 'Cabeçalho asaas-access-token ausente.' };
    const a = Buffer.from(expected); const b = Buffer.from(received);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'Token do webhook inválido.' };
    return { ok: true, reason: null };
  }
  return { ok: false, reason: `Webhook de ${provider} ainda não homologado.` };
}

export async function listProviderLogs(provider?: string, limit = 80) {
  return prisma.paymentProviderLog.findMany({ where: provider ? { provider } : undefined, orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(limit, 1), 200) });
}
