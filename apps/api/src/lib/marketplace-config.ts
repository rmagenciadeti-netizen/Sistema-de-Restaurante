import { timingSafeEqual } from 'node:crypto';
import { prisma } from './prisma';

export type MarketplaceConfig = {
  url: string | null;
  token: string | null;
  webhookToken: string | null;
  enabled: boolean;
};

let cachedConfig: MarketplaceConfig | null = null;

export async function loadMarketplaceConfig(): Promise<MarketplaceConfig> {
  if (cachedConfig && process.env.NODE_ENV === 'production') return cachedConfig;

  // Prioridade: Variáveis de Ambiente
  const config: MarketplaceConfig = {
    url: process.env.RM_CONNECT_API_URL || null,
    token: process.env.RM_CONNECT_API_TOKEN || null,
    webhookToken: process.env.RM_CONNECT_WEBHOOK_TOKEN || null,
    enabled: process.env.RM_CONNECT_ENABLED === 'true'
  };

  cachedConfig = config;
  return config;
}

export function clearMarketplaceConfigCache() {
  cachedConfig = null;
}

// Guard of the RM Connect bridge webhook (POST /inbound/:source/webhook), fail-closed on purpose: without
// RM_CONNECT_WEBHOOK_TOKEN configured the bridge refuses EVERY event (the header alone never opens it) —
// `undefined !== undefined` was a fail-open hole and is exactly what this comparison prevents. The comparison is
// timing-safe and never leaks which side mismatched.
export function webhookTokenOk(provided: unknown): boolean {
  const expected = process.env.RM_CONNECT_WEBHOOK_TOKEN;
  if (!expected || typeof provided !== 'string') return false;
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  if (providedBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(providedBuffer, expectedBuffer);
}
