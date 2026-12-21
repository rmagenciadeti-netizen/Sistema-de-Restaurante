import { prisma } from './prisma';
import { openProviderCredentials, sealProviderCredentials } from './secret-box';

// RM Connect — partners that can hold per-company credentials (sealed with AES-256-GCM). A provider without a
// registered adapter must never pretend to be integrated: the catalog records HOW it can be used today.
export const SUPPORTED_MARKETPLACE_PROVIDERS = [
  'ifood', '99food', 'rappi', 'delivery-much', 'aiqfome', 'delivery-direto', 'anota-ai',
  'qita', 'delivery-manager', 'helpness', 'primavera', 'mt-entregas', 'nova', 'happy',
] as const;
export type SupportedMarketplaceProvider = (typeof SUPPORTED_MARKETPLACE_PROVIDERS)[number];

// How each partner can be integrated today, stated honestly:
//  DIRECT          — the RM Restaurant talks to the partner's own API (polling/webhooks implemented here).
//  BRIDGE          — orders arrive through the RM Connect bridge (POST /inbound/:source/orders|webhook) and the
//                    outbound credentials here serve the bridge/parceiro; the partner's own API contract is pending.
//  PENDING_PARTNER — no public API/contract reachable during implementation: the partner is registered, visible and
//                    commercially settable, and the technical homologation depends on the provider.
export type PartnerIntegrationMode = 'DIRECT' | 'BRIDGE' | 'PENDING_PARTNER';
export type PartnerCategory = 'MARKETPLACE' | 'DELIVERY_HUB' | 'ADQUIRER' | 'BANK' | 'PAYMENT';

export type PartnerCapability = 'receive-orders' | 'send-status' | 'sync-menu' | 'sync-availability' | 'quote-delivery' | 'request-delivery' | 'track-delivery';

export type PartnerCatalogEntry = {
  label: string;
  category: PartnerCategory;
  mode: PartnerIntegrationMode;
  site: string | null;
  docs: string | null;
  note: string;
  capabilities: PartnerCapability[];
};

// The catalog itself. Site/doc links only when the official address is known; `note` says exactly what is pending.
export const RM_CONNECT_PARTNERS: Record<SupportedMarketplaceProvider, PartnerCatalogEntry> = {
  ifood: { label: 'iFood', category: 'MARKETPLACE', mode: 'DIRECT', site: 'https://portal.ifood.com.br', docs: 'https://developer.ifood.com.br', note: 'Adaptador completo: polling de eventos, criação de pedidos, confirmação e cancelamento.', capabilities: ['receive-orders', 'send-status', 'sync-menu'] },
  '99food': { label: '99Food', category: 'MARKETPLACE', mode: 'BRIDGE', site: null, docs: null, note: 'Pedidos entram pelo RM Connect Bridge; a API própria do canal exige credenciamento junto ao parceiro.', capabilities: ['receive-orders'] },
  rappi: { label: 'Rappi', category: 'MARKETPLACE', mode: 'BRIDGE', site: null, docs: null, note: 'Pedidos entram pelo RM Connect Bridge; o client secret Rappi fica cadastrado para o envio de status quando o ambiente do parceiro for liberado.', capabilities: ['receive-orders'] },
  'delivery-much': { label: 'Delivery Much', category: 'MARKETPLACE', mode: 'BRIDGE', site: null, docs: null, note: 'Pedidos entram pelo RM Connect Bridge; o envio de status aguarda o contrato de API do parceiro.', capabilities: ['receive-orders'] },
  aiqfome: { label: 'Aiqfome', category: 'MARKETPLACE', mode: 'BRIDGE', site: null, docs: null, note: 'Pedidos entram pelo RM Connect Bridge; integração direta depende do credenciamento Aiqfome.', capabilities: ['receive-orders'] },
  'delivery-direto': { label: 'Delivery Direto', category: 'MARKETPLACE', mode: 'BRIDGE', site: null, docs: null, note: 'Pedidos entram pelo RM Connect Bridge; API direta pendente de credenciamento.', capabilities: ['receive-orders'] },
  'anota-ai': { label: 'Anota AI', category: 'MARKETPLACE', mode: 'BRIDGE', site: null, docs: null, note: 'Pedidos entram pelo RM Connect Bridge; API direta pendente de credenciamento.', capabilities: ['receive-orders'] },
  qita: { label: 'QITA', category: 'DELIVERY_HUB', mode: 'BRIDGE', site: null, docs: null, note: 'Hub de entregas — cadastro e credenciais próprios; cotação e despacho ocorrem quando o hub liberar a API ao estabelecimento.', capabilities: ['request-delivery'] },
  'delivery-manager': { label: 'Delivery Manager', category: 'DELIVERY_HUB', mode: 'BRIDGE', site: null, docs: null, note: 'Central de gerenciamento de entregas — despacho pelo hub quando o contrato de API do estabelecimento estiver ativo.', capabilities: ['request-delivery', 'track-delivery'] },
  helpness: { label: 'Helpness Entregas', category: 'DELIVERY_HUB', mode: 'PENDING_PARTNER', site: null, docs: null, note: 'Cadastro e identidade próprios; a homologação técnica depende do fornecedor (não confundir com "Help Entregas").', capabilities: [] },
  primavera: { label: 'Primavera Delivery', category: 'DELIVERY_HUB', mode: 'PENDING_PARTNER', site: null, docs: null, note: 'Cadastro e identidade próprios; a homologação técnica depende do fornecedor.', capabilities: [] },
  'mt-entregas': { label: 'MT Entregas', category: 'DELIVERY_HUB', mode: 'PENDING_PARTNER', site: null, docs: null, note: 'Cadastro e identidade próprios; a homologação técnica depende do fornecedor.', capabilities: [] },
  nova: { label: 'Nova Entregas', category: 'DELIVERY_HUB', mode: 'PENDING_PARTNER', site: null, docs: null, note: 'Cadastro e identidade próprios; produto/fornecedor oficial a confirmar junto ao parceiro.', capabilities: [] },
  happy: { label: 'Happy Entregas', category: 'DELIVERY_HUB', mode: 'PENDING_PARTNER', site: null, docs: null, note: 'Cadastro e identidade próprios; produto/fornecedor oficial a confirmar junto ao parceiro.', capabilities: [] },
};

// Fields the RM Restaurant asks for per provider — each partner has its own authentication model, never a copy of
// the iFood form. `secret` values are sealed at rest and never returned by the API.
export type MarketplaceCredentialField = { key: string; label: string; secret?: boolean; required?: boolean; hint?: string };
const API_BASE: MarketplaceCredentialField = { key: 'apiUrl', label: 'URL base da API do parceiro', hint: 'https://…' };
const WEBHOOK_SECRET: MarketplaceCredentialField = { key: 'webhookSecret', label: 'Segredo do webhook do parceiro', secret: true };
const STORE_CODE: MarketplaceCredentialField = { key: 'storeId', label: 'Código do estabelecimento no parceiro', required: true };
const API_KEY_PENDING: MarketplaceCredentialField = { key: 'apiKey', label: 'API Key (quando o fornecedor liberar)', secret: true };

export const MARKETPLACE_PROVIDER_FIELDS: Record<SupportedMarketplaceProvider, { label: string; fields: MarketplaceCredentialField[] }> = {
  ifood: {
    label: 'iFood',
    fields: [
      { key: 'clientId', label: 'Client ID do aplicativo (Portal do Desenvolvedor › Meus apps)', required: true },
      { key: 'clientSecret', label: 'Client Secret do aplicativo', secret: true, required: true },
      { key: 'merchantId', label: 'Merchant ID da loja (opcional; conferência nos logs do evento)' },
      { key: 'cancellationReason', label: 'Código de motivo de cancelamento (padrão 501 — Problemas de sistema)' },
    ],
  },
  '99food': { label: '99Food', fields: [API_BASE, { key: 'apiKey', label: 'API Key fornecida pelo canal', secret: true, required: true }, { key: 'merchantId', label: 'Código da loja no canal', required: true }, WEBHOOK_SECRET] },
  rappi: { label: 'Rappi', fields: [API_BASE, { key: 'clientSecret', label: 'Client Secret (autenticação Rappi)', secret: true, required: true }, { key: 'storeIds', label: 'Store IDs das lojas (separados por vírgula)', required: true }, WEBHOOK_SECRET] },
  'delivery-much': { label: 'Delivery Much', fields: [API_BASE, { key: 'token', label: 'Token de integração', secret: true, required: true }, { key: 'merchantId', label: 'Merchant ID da loja', required: true }, WEBHOOK_SECRET] },
  aiqfome: { label: 'Aiqfome', fields: [API_BASE, { key: 'apiKey', label: 'API Key', secret: true, required: true }, { key: 'restaurantId', label: 'ID do restaurante no Aiqfome', required: true }, WEBHOOK_SECRET] },
  'delivery-direto': { label: 'Delivery Direto', fields: [API_BASE, { key: 'token', label: 'Token da loja', secret: true, required: true }, STORE_CODE, WEBHOOK_SECRET] },
  'anota-ai': { label: 'Anota AI', fields: [API_BASE, { key: 'token', label: 'Token da loja', secret: true, required: true }, { key: 'storeSlug', label: 'Identificador da loja', required: true }, WEBHOOK_SECRET] },
  qita: { label: 'QITA', fields: [API_BASE, { key: 'apiKey', label: 'API Key do hub', secret: true, required: true }, STORE_CODE, WEBHOOK_SECRET] },
  'delivery-manager': { label: 'Delivery Manager', fields: [API_BASE, { key: 'apiKey', label: 'API Key da central', secret: true, required: true }, STORE_CODE, WEBHOOK_SECRET] },
  helpness: { label: 'Helpness Entregas', fields: [API_BASE, API_KEY_PENDING, STORE_CODE, WEBHOOK_SECRET] },
  primavera: { label: 'Primavera Delivery', fields: [API_BASE, API_KEY_PENDING, STORE_CODE, WEBHOOK_SECRET] },
  'mt-entregas': { label: 'MT Entregas', fields: [API_BASE, API_KEY_PENDING, STORE_CODE, WEBHOOK_SECRET] },
  nova: { label: 'Nova Entregas', fields: [API_BASE, API_KEY_PENDING, STORE_CODE, WEBHOOK_SECRET] },
  happy: { label: 'Happy Entregas', fields: [API_BASE, API_KEY_PENDING, STORE_CODE, WEBHOOK_SECRET] },
};

export const marketplaceFieldKeys = (provider: string): string[] =>
  (MARKETPLACE_PROVIDER_FIELDS[provider as SupportedMarketplaceProvider]?.fields ?? []).map(field => field.key);

// Reads the sealed credentials of one provider for a company. Returns null when absent, inactive or illegible
// (never throws): the adapters treat null as "aguardando credenciais" and must not call the provider.
export async function loadMarketplaceProviderCredentials(tenantId: string, provider: string): Promise<Record<string, string> | null> {
  const row = await prisma.marketplaceProviderConfig.findUnique({ where: { tenantId_provider: { tenantId, provider } } });
  if (!row?.active || !row.credentialsEnc) return null;
  try {
    const credentials = openProviderCredentials(provider, row.credentialsEnc);
    return Object.keys(credentials).length > 0 ? credentials : null;
  } catch (error) {
    console.error(`[Marketplace] Credenciais de ${provider} ilegíveis para o tenant ${tenantId}; recadastre-as.`, error instanceof Error ? error.message : error);
    return null;
  }
}

// Merges, clears and re-seals the credentials of one provider row. Returns the sealed payload and which keys are configured.
export async function upsertMarketplaceProviderCredentials(tenantId: string, provider: string, credentials: Record<string, string>, clear: string[]): Promise<Record<string, string>> {
  const row = await prisma.marketplaceProviderConfig.findUnique({ where: { tenantId_provider: { tenantId, provider } } });
  let stored: Record<string, string> = {};
  if (row?.credentialsEnc) {
    try { stored = openProviderCredentials(provider, row.credentialsEnc); }
    catch { stored = {}; }
  }
  for (const key of clear) delete stored[key];
  for (const [key, value] of Object.entries(credentials)) if (typeof value === 'string' && value.trim() !== '') stored[key] = value.trim();
  const hasCredentials = Object.keys(stored).length > 0;
  await prisma.marketplaceProviderConfig.upsert({
    where: { tenantId_provider: { tenantId, provider } },
    create: { tenantId, provider, credentialsEnc: hasCredentials ? sealProviderCredentials(provider, stored) : null, credentialsUpdatedAt: hasCredentials ? new Date() : null },
    update: { credentialsEnc: hasCredentials ? sealProviderCredentials(provider, stored) : null, credentialsUpdatedAt: hasCredentials ? new Date() : null },
  });
  return stored;
}

export async function listMarketplaceProviderConfigs(tenantId: string) {
  const rows = await prisma.marketplaceProviderConfig.findMany({ where: { tenantId }, select: { provider: true, active: true, credentialsUpdatedAt: true, lastTestAt: true, lastTestOk: true, lastTestMessage: true, updatedAt: true } });
  return rows;
}