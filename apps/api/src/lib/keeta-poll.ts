import { PrismaClient } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { createInboundMarketplaceOrder } from './inbound-orders';
import { keetaCredentialsOf, keetaProvider, mapKeetaOrderPayload, type KeetaCredentials, type KeetaEvent } from './marketplace-keeta';
import { loadMarketplaceProviderCredentials } from './marketplace-provider-config';

// One scheduled/manual KEETA polling cycle for a company+unit, per the official Open Delivery spec
// (GET /v1/events:polling + acknowledgment of the processed events only). The PartnerSyncRun row is BOTH the lease
// (a single active run per tenant+provider+unit) and the history (outcome, counters, consecutive failures, backoff).
// Nothing is called without valid credentials, and failed events are never acknowledged — they come back on the
// next poll, per the official rule.
export type KeetaPollSource = 'worker' | 'manual';
export type KeetaPollResult =
  | { kind: 'skipped-lease'; message: string }
  | { kind: 'skipped-backoff'; message: string }
  | { kind: 'skipped-merchant'; message: string }
  | { kind: 'ran'; status: 'SUCCESS' | 'PARTIAL' | 'FAILED'; received: number; created: string[]; duplicates: string[]; failed: { orderId: string; error: string }[]; ignored: string[]; acknowledged: number; error?: string };

const DEFAULT_LEASE_MS = 90_000;
const DEFAULT_BACKOFF_BASE_MS = 30_000;
const DEFAULT_BACKOFF_MAX_MS = 10 * 60_000;

export const keetaPollLeaseMs = (env: NodeJS.ProcessEnv = process.env): number => Math.max(10_000, Number(env.KEETA_POLL_LEASE_MS) || DEFAULT_LEASE_MS);
export const keetaPollBackoffBaseMs = (env: NodeJS.ProcessEnv = process.env): number => Math.max(1_000, Number(env.KEETA_POLL_BACKOFF_BASE_MS) || DEFAULT_BACKOFF_BASE_MS);
export const keetaPollBackoffMaxMs = (env: NodeJS.ProcessEnv = process.env): number => Math.max(keetaPollBackoffBaseMs(env), Number(env.KEETA_POLL_BACKOFF_MAX_MS) || DEFAULT_BACKOFF_MAX_MS);

export type KeetaPollProvider = Pick<typeof keetaProvider, 'pollEvents' | 'orderDetails' | 'acknowledgeEvents'>;

// Tenants eligible for the scheduled pass: active KEETA credentials, an active inbound integration (which carries
// the receiving unit) and a merchantId (the Software Service's own merchant identifier required by the polling
// header and the order mapping) — without them nothing may be ingested, so the tenant is skipped.
export async function keetaPollTargets(prisma: PrismaClient) {
  const configs = await prisma.marketplaceProviderConfig.findMany({ where: { provider: 'keeta', active: true, credentialsEnc: { not: null } }, select: { tenantId: true } });
  const targets: { tenantId: string; unitId: string; integrationId: string; credentials: Record<string, string> }[] = [];
  for (const config of configs) {
    const credentials = await loadMarketplaceProviderCredentials(config.tenantId, 'keeta');
    if (!credentials?.clientId || !credentials?.clientSecret || !credentials.merchantId) continue;
    const integration = await prisma.integration.findFirst({ where: { tenantId: config.tenantId, provider: 'keeta', active: true, unitId: { not: null } }, select: { id: true, unitId: true }, orderBy: { createdAt: 'desc' } });
    if (!integration?.unitId) continue;
    targets.push({ tenantId: config.tenantId, unitId: integration.unitId, integrationId: integration.id, credentials });
  }
  return targets;
}

export async function runKeetaPollCycle(prisma: PrismaClient, options: { tenantId: string; unitId: string; integrationId: string; storedCredentials: Record<string, string>; source: KeetaPollSource; actorUserId?: string | null; provider?: KeetaPollProvider; env?: NodeJS.ProcessEnv }): Promise<KeetaPollResult> {
  const provider: KeetaPollProvider = options.provider ?? keetaProvider;
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + keetaPollLeaseMs(options.env));
  const row = await prisma.partnerSyncRun.upsert({
    where: { tenantId_provider_unitId: { tenantId: options.tenantId, provider: 'keeta', unitId: options.unitId } },
    create: { tenantId: options.tenantId, provider: 'keeta', unitId: options.unitId },
    update: {},
  });
  if (row.nextAttemptAt && row.nextAttemptAt.getTime() > now.getTime()) return { kind: 'skipped-backoff', message: `Aguardo por falhas anteriores até ${row.nextAttemptAt.toISOString()}.` };
  const claimed = await prisma.partnerSyncRun.updateMany({
    where: { id: row.id, OR: [{ running: false }, { runningUntil: { lt: now } }] },
    data: { running: true, runningUntil: leaseUntil, lastStartedAt: now },
  });
  if (claimed.count !== 1) return { kind: 'skipped-lease', message: 'Já existe uma execução ativa desta empresa e loja.' };

  const credentials = keetaCredentialsOf(options.storedCredentials);
  if (!credentials) {
    await prisma.partnerSyncRun.update({ where: { id: row.id }, data: { running: false, runningUntil: null } });
    return { kind: 'skipped-merchant', message: 'Credenciais ausentes: nada foi chamado.' };
  }
  const configuredMerchant = options.storedCredentials.merchantId?.trim() || null;
  if (!configuredMerchant) {
    await prisma.partnerSyncRun.update({ where: { id: row.id }, data: { running: false, runningUntil: null } });
    return { kind: 'skipped-merchant', message: 'merchantId não configurado: o polling exige o identificador do merchant gerado pelo Software Service; nada foi chamado.' };
  }

  const summary = { received: 0, created: [] as string[], duplicates: [] as string[], failed: [] as { orderId: string; error: string }[], ignored: [] as string[], acknowledged: 0, error: undefined as string | undefined };
  let status: 'SUCCESS' | 'PARTIAL' | 'FAILED' = 'SUCCESS';
  try {
    const events = await provider.pollEvents(options.tenantId, credentials);
    summary.received = events.length;
    const processed: Array<{ id: string; orderId: string; eventType: string }> = [];
    for (const event of events as KeetaEvent[]) {
      // Only CREATED ingests orders; the other event types reflect the platform's own transitions and are
      // acknowledged straight away (they arrive per the official polling contract).
      if (event.eventType !== 'CREATED') { summary.ignored.push(`${event.id}:${event.eventType}`); processed.push({ id: event.id, orderId: event.orderId, eventType: event.eventType }); continue; }
      try {
        const details = await provider.orderDetails(options.tenantId, credentials, event.orderId);
        const outcome = await createInboundMarketplaceOrder(prisma, { integrationId: options.integrationId, tenantId: options.tenantId, unitId: options.unitId, source: 'keeta', payload: mapKeetaOrderPayload(details as Record<string, any>), rawPayload: details, startedAt: Date.now() });
        if (outcome.kind === 'created') {
          summary.created.push(outcome.body.orderId);
          // The official confirm body needs the order code in OUR system: enrich the stored payload with the real
          // RM order code (the same raw payload stays complete for audit).
          await prisma.externalOrder.update({ where: { tenantId_source_externalId: { tenantId: options.tenantId, source: 'keeta', externalId: event.orderId } }, data: { payload: { ...(details as Record<string, unknown>), rmOrderCode: outcome.body.code } as Prisma.InputJsonValue } }).catch(() => {});
        }
        else if (outcome.kind === 'duplicate') summary.duplicates.push(outcome.body.orderId);
        else summary.ignored.push(`${event.id}:${outcome.kind}`);
        processed.push({ id: event.id, orderId: event.orderId, eventType: event.eventType });
      } catch (error) {
        summary.failed.push({ orderId: event.orderId, error: error instanceof Error ? error.message : String(error) });
      }
    }
    // Only successfully processed events are acknowledged; failures come back on the next poll.
    const acknowledged = processed.filter(entry => !summary.failed.some(failure => failure.orderId === entry.orderId));
    await provider.acknowledgeEvents(options.tenantId, credentials, acknowledged);
    summary.acknowledged = acknowledged.length;
    if (summary.failed.length > 0) status = summary.created.length > 0 || summary.duplicates.length > 0 ? 'PARTIAL' : 'FAILED';
  } catch (error) {
    status = 'FAILED';
    summary.error = error instanceof Error ? error.message : String(error);
  }
  const previous = await prisma.partnerSyncRun.findUniqueOrThrow({ where: { id: row.id }, select: { consecutiveFailures: true } });
  const consecutiveFailures = status === 'FAILED' ? previous.consecutiveFailures + 1 : 0;
  const nextAttemptAt = status === 'FAILED'
    ? new Date(Date.now() + Math.min(keetaPollBackoffMaxMs(options.env), keetaPollBackoffBaseMs(options.env) * 2 ** Math.min(10, consecutiveFailures)))
    : null;
  await prisma.partnerSyncRun.update({
    where: { id: row.id },
    data: {
      running: false, runningUntil: null, lastFinishedAt: new Date(), lastStatus: status,
      lastError: summary.error ?? (summary.failed.length > 0 ? `${summary.failed.length} evento(s) falharam; eventos não processados voltam no próximo polling` : null),
      eventsReceived: summary.received, ordersCreated: summary.created.length, duplicates: summary.duplicates.length, failed: summary.failed.length,
      ignored: summary.ignored.length, acknowledged: summary.acknowledged, runs: { increment: 1 }, totalCreated: { increment: summary.created.length },
      consecutiveFailures, nextAttemptAt,
    },
  });
  return { kind: 'ran', status, received: summary.received, created: summary.created, duplicates: summary.duplicates, failed: summary.failed, ignored: summary.ignored, acknowledged: summary.acknowledged, error: summary.error };
}