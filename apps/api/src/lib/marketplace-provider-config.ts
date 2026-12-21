import { prisma } from './prisma';
import { openProviderCredentials, sealProviderCredentials } from './secret-box';

// Outbound marketplace provider adapters that can hold per-company credentials. A provider without a
// registered adapter must never accept credentials (there is no code that would use them for anything real).
export const SUPPORTED_MARKETPLACE_PROVIDERS = ['ifood'] as const;
export type SupportedMarketplaceProvider = (typeof SUPPORTED_MARKETPLACE_PROVIDERS)[number];

// Fields the RM Restaurant asks for per provider. `secret` values are sealed at rest and never returned by the API.
export type MarketplaceCredentialField = { key: string; label: string; secret?: boolean; required?: boolean; hint?: string };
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
  const rows = await prisma.marketplaceProviderConfig.findMany({ where: { tenantId }, select: { provider: true, active: true, credentialsUpdatedAt: true, updatedAt: true } });
  return rows;
}