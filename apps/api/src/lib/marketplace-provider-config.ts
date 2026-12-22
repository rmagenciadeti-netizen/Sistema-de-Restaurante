import { prisma } from './prisma';
import { openProviderCredentials, sealProviderCredentials } from './secret-box';

// RM Connect — partners that can hold per-company credentials (sealed with AES-256-GCM). A provider without a
// registered adapter must never pretend to be integrated: the catalog records HOW it can be used today.
export const SUPPORTED_MARKETPLACE_PROVIDERS = [
  'ifood', '99food', 'rappi', 'delivery-much', 'keeta', 'aiqfome', 'delivery-direto', 'anota-ai',
  'delivery-manager', 'helpness', 'primavera', 'mt-entregas', 'nova', 'happy',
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

// The real steps to request the integration/homologation to the partner: only officially documented requirements,
// never invented portals or emails. `portal` is the page where the request starts when one is publicly reachable.
export type PartnerRequestChannel = { portal: string | null; requirements: string[] };

export type PartnerCatalogEntry = {
  label: string;
  category: PartnerCategory;
  mode: PartnerIntegrationMode;
  site: string | null;
  docs: string | null;
  note: string;
  capabilities: PartnerCapability[];
  requestChannel: PartnerRequestChannel;
};

// The catalog itself. Site/doc links only when the official address is known; `note` says exactly what is pending.
export const RM_CONNECT_PARTNERS: Record<SupportedMarketplaceProvider, PartnerCatalogEntry> = {
  ifood: { label: 'iFood', category: 'MARKETPLACE', mode: 'DIRECT', site: 'https://portal.ifood.com.br', docs: 'https://developer.ifood.com.br', note: 'Adaptador completo: polling de eventos, criação de pedidos, confirmação e cancelamento.', capabilities: ['receive-orders', 'send-status', 'sync-menu'], requestChannel: { portal: 'https://developer.ifood.com.br', requirements: ['Conta no Portal do Desenvolvedor iFood', 'Aplicativo com clientId/clientSecret aprovado', 'merchantId da loja (Portal do Parceiro)', 'Aprovação do acesso da loja no Portal do Parceiro'] } },
  '99food': { label: '99Food', category: 'MARKETPLACE', mode: 'BRIDGE', site: null, docs: 'https://developer-food.99app.com/pt-BR/home', note: 'Plataforma aberta do 99Food/DiDi documentada e aderente ao padrão Open Delivery (integração concluída segundo o Open Delivery, 10/11/2025); pedidos entram pelo RM Connect Bridge até o credenciamento liberar a API direta.', capabilities: ['receive-orders'], requestChannel: { portal: 'https://developer-food.99app.com/pt-BR/home', requirements: ['Credenciamento do estabelecimento/ERP junto ao 99Food (DiDi Food)', 'Diretório Open Delivery: aderência do canal confirmada', 'Credenciais da plataforma aberta fornecidas pelo parceiro'] } },
  rappi: { label: 'Rappi', category: 'MARKETPLACE', mode: 'DIRECT', site: null, docs: 'https://dev-portal.rappi.com/pt/', note: 'Adaptador completo da API oficial de restaurantes: polling de pedidos novos com aceite (take), pronto para retirada, webhooks assinados (NEW_ORDER, cancelamento) e histórico de eventos. Requer ser parceiro Rappi (contato comercial + sandbox) e o domínio do país.', capabilities: ['receive-orders', 'send-status'], requestChannel: { portal: 'https://dev-portal.rappi.com/pt/', requirements: ['Contato/sponsor comercial Rappi (programa de partners)', 'Self-onboarding no portal de desenvolvedores', 'Credenciais client_id/client_secret e ambiente sandbox liberados pelo parceiro'] } },
  'delivery-much': { label: 'Delivery Much', category: 'MARKETPLACE', mode: 'BRIDGE', site: null, docs: 'https://developer.deliverymuch.com.br/', note: 'Portal de desenvolvedores oficial acessível; pedidos entram pelo RM Connect Bridge e o envio de status aguarda o contrato de API do parceiro.', capabilities: ['receive-orders'], requestChannel: { portal: 'https://developer.deliverymuch.com.br/', requirements: ['Solicitação de integração pelo portal do desenvolvedor Delivery Much', 'Token de integração fornecido pelo parceiro', 'Merchant ID da loja no canal'] } },
  keeta: { label: 'KEETA', category: 'MARKETPLACE', mode: 'DIRECT', site: 'https://www.mykeeta.com/', docs: 'https://api-docs.mykeeta.com/apis/opendelivery', note: 'Adaptador completo da API oficial Open Delivery (spec v1.0.7): polling de eventos com acknowledgment, webhook oficial de eventos e autorização, confirmação/pronto/cancelamento e entrega própria (merchant fulfill). Requer credenciamento Keeta (signup → NDA → loja de teste → SIT → UAT).', capabilities: ['receive-orders', 'send-status'], requestChannel: { portal: 'https://developers.mykeeta.com/', requirements: ['Developer Signup no portal oficial da Keeta (retorno em até 5 dias úteis)', 'Assinatura de NDA com a Keeta', 'Materiais liberados pelo parceiro: conta de desenvolvedor e loja de teste', 'Escopo confirmado com a equipe de integração (Basic/Order/Product/Store APIs)', 'SIT (testes internos) e UAT conduzidos pela Keeta antes do lançamento'] } },
  aiqfome: { label: 'Aiqfome', category: 'MARKETPLACE', mode: 'BRIDGE', site: null, docs: null, note: 'Pedidos entram pelo RM Connect Bridge; integração direta depende do credenciamento Aiqfome (portal de desenvolvedores inacessível na verificação de 21/12/2026).', capabilities: ['receive-orders'], requestChannel: { portal: null, requirements: ['Credenciamento junto ao Aiqfome (canal comercial/parcerias)', 'API Key e ID do restaurante fornecidos pelo parceiro'] } },
  'delivery-direto': { label: 'Delivery Direto', category: 'MARKETPLACE', mode: 'BRIDGE', site: 'https://deliverydireto.com.br/', docs: null, note: 'Plataforma própria (LWSA) que oferece conexão com sistemas de caixa por módulo contratado; API direta pendente de credenciamento.', capabilities: ['receive-orders'], requestChannel: { portal: 'https://deliverydireto.com.br/', requirements: ['Contratação do módulo de conexão com sistema de caixa', 'Token da loja fornecido pelo parceiro'] } },
  'anota-ai': { label: 'Anota AI', category: 'MARKETPLACE', mode: 'BRIDGE', site: 'https://anota.ai/', docs: null, note: 'Sistema de pedidos por WhatsApp/cardápio digital; API pública de integração não localizada na verificação de 21/12/2026 — pedidos entram pelo RM Connect Bridge.', capabilities: ['receive-orders'], requestChannel: { portal: 'https://anota.ai/', requirements: ['Contato comercial Anota AI para credenciamento', 'Token da loja fornecido pelo parceiro'] } },
  'delivery-manager': { label: 'Delivery Manager', category: 'DELIVERY_HUB', mode: 'BRIDGE', site: null, docs: null, note: 'Central de gerenciamento de entregas — despacho pelo hub quando o contrato de API do estabelecimento estiver ativo.', capabilities: ['request-delivery', 'track-delivery'], requestChannel: { portal: null, requirements: ['Contrato de API junto ao Delivery Manager', 'API Key da central fornecida pelo parceiro'] } },
  helpness: { label: 'Helpness Entregas', category: 'DELIVERY_HUB', mode: 'PENDING_PARTNER', site: null, docs: null, note: 'Cadastro e identidade próprios; a homologação técnica depende do fornecedor (não confundir com "Help Entregas").', capabilities: [], requestChannel: { portal: null, requirements: ['Contato comercial/comunidade do fornecedor', 'Documentação oficial de API ainda não localizada publicamente'] } },
  primavera: { label: 'Primavera Delivery', category: 'DELIVERY_HUB', mode: 'PENDING_PARTNER', site: null, docs: null, note: 'Cadastro e identidade próprios; a homologação técnica depende do fornecedor.', capabilities: [], requestChannel: { portal: null, requirements: ['Contato comercial do fornecedor', 'Documentação oficial de API ainda não localizada publicamente'] } },
  'mt-entregas': { label: 'MT Entregas', category: 'DELIVERY_HUB', mode: 'PENDING_PARTNER', site: null, docs: null, note: 'Cadastro e identidade próprios; a homologação técnica depende do fornecedor.', capabilities: [], requestChannel: { portal: null, requirements: ['Contato comercial do fornecedor', 'Documentação oficial de API ainda não localizada publicamente'] } },
  nova: { label: 'Nova Entregas', category: 'DELIVERY_HUB', mode: 'PENDING_PARTNER', site: null, docs: null, note: 'Cadastro e identidade próprios; produto/fornecedor oficial a confirmar junto ao parceiro.', capabilities: [], requestChannel: { portal: null, requirements: ['Contato comercial do fornecedor', 'Confirmação do produto/fornecedor oficial e da documentação de API'] } },
  happy: { label: 'Happy Entregas', category: 'DELIVERY_HUB', mode: 'PENDING_PARTNER', site: null, docs: null, note: 'Cadastro e identidade próprios; produto/fornecedor oficial a confirmar junto ao parceiro.', capabilities: [], requestChannel: { portal: null, requirements: ['Contato comercial do fornecedor', 'Confirmação do produto/fornecedor oficial e da documentação de API'] } },
};

// Fields the RM Restaurant asks for per provider — each partner has its own authentication model, never a copy of
// the iFood form. `secret` values are sealed at rest and never returned by the API.
export type MarketplaceCredentialField = { key: string; label: string; secret?: boolean; required?: boolean; hint?: string };
const API_BASE: MarketplaceCredentialField = { key: 'apiUrl', label: 'URL base da API do parceiro', hint: 'https://…' };
// The KEETA production server is published in the official Open Delivery API docs; the hint carries it verbatim.
const API_BASE_KEETA: MarketplaceCredentialField = { key: 'apiUrl', label: 'URL base da API do parceiro', hint: 'https://open.mykeeta.com/api/open/opendelivery' };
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
  rappi: { label: 'Rappi', fields: [{ key: 'apiUrl', label: 'Domínio do país no Rappi (ex.: https://api.microservices.prod.rappi.com)', required: true, hint: 'https://…' }, { key: 'clientId', label: 'Client ID (credencial Rappi)', required: true }, { key: 'clientSecret', label: 'Client Secret (credencial Rappi)', secret: true, required: true }, { key: 'storeIds', label: 'Store IDs das lojas (separados por vírgula)', required: true }, { key: 'webhookSecret', label: 'Secret do webhook (assinatura HMAC t=…,sign=…)', secret: true }] },
  'delivery-much': { label: 'Delivery Much', fields: [API_BASE, { key: 'token', label: 'Token de integração', secret: true, required: true }, { key: 'merchantId', label: 'Merchant ID da loja', required: true }, WEBHOOK_SECRET] },
  aiqfome: { label: 'Aiqfome', fields: [API_BASE, { key: 'apiKey', label: 'API Key', secret: true, required: true }, { key: 'restaurantId', label: 'ID do restaurante no Aiqfome', required: true }, WEBHOOK_SECRET] },
  'delivery-direto': { label: 'Delivery Direto', fields: [API_BASE, { key: 'token', label: 'Token da loja', secret: true, required: true }, STORE_CODE, WEBHOOK_SECRET] },
  'anota-ai': { label: 'Anota AI', fields: [API_BASE, { key: 'token', label: 'Token da loja', secret: true, required: true }, { key: 'storeSlug', label: 'Identificador da loja', required: true }, WEBHOOK_SECRET] },
  keeta: { label: 'KEETA', fields: [API_BASE_KEETA, { key: 'clientId', label: 'Client ID do aplicativo (portal de desenvolvedores Keeta)', required: true }, { key: 'clientSecret', label: 'Client Secret do aplicativo (também assina os webhooks da Keeta)', secret: true, required: true }, { key: 'merchantId', label: 'Merchant ID do Software Service (identificador único da loja; mínimo 36 caracteres)', required: true }, { key: 'cancellationCode', label: 'Código de cancelamento oficial (padrão do exemplo da spec: UNAVAILABLE_ITEM)' }] },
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