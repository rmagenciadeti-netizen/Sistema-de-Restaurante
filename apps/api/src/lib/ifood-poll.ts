import { PrismaClient } from '@prisma/client';
import { createInboundMarketplaceOrder, mapIfoodOrderPayload } from './inbound-orders';
import { ifoodCredentialsOf, ifoodProvider } from './marketplace-ifood';
import { loadMarketplaceProviderCredentials } from './marketplace-provider-config';

// One scheduled/manual iFood polling cycle for a company+unit. The IfoodSyncRun row is BOTH the lease (a single
// active run per tenant+unit: `running` with a `runningUntil` deadline, claimed atomically) and the history
// (outcome, counters, consecutive failures, backoff `nextAttemptAt`). Nothing is called without valid credentials,
// and failed events are never acknowledged (they come back on the next poll, per the official rule).
export type IfoodPollProvider = Pick<typeof ifoodProvider, 'pollEvents' | 'orderDetails' | 'acknowledgeEvents'>;
export type IfoodPollSource = 'worker' | 'manual';

export type IfoodPollResult =
  | { kind: 'skipped-lease'; message: string }
  | { kind: 'skipped-backoff'; message: string }
  | { kind: 'skipped-merchant'; message: string }
  | { kind: 'ran'; status: 'SUCCESS' | 'PARTIAL' | 'FAILED'; received: number; created: string[]; duplicates: string[]; failed: { orderId: string; error: string }[]; ignored: string[]; acknowledged: number; error?: string };

const DEFAULT_LEASE_MS = 90_000;
const DEFAULT_BACKOFF_BASE_MS = 30_000;
const DEFAULT_BACKOFF_MAX_MS = 10 * 60_000;

export const ifoodPollLeaseMs = (env: NodeJS.ProcessEnv = process.env): number => Math.max(10_000, Number(env.IFOOD_POLL_LEASE_MS) || DEFAULT_LEASE_MS);
export const ifoodPollBackoffBaseMs = (env: NodeJS.ProcessEnv = process.env): number => Math.max(1_000, Number(env.IFOOD_POLL_BACKOFF_BASE_MS) || DEFAULT_BACKOFF_BASE_MS);
export const ifoodPollBackoffMaxMs = (env: NodeJS.ProcessEnv = process.env): number => Math.max(ifoodPollBackoffBaseMs(env), Number(env.IFOOD_POLL_BACKOFF_MAX_MS) || DEFAULT_BACKOFF_MAX_MS);

// Tenants eligible for the scheduled pass: active iFood credentials, an active inbound integration (which carries
// the receiving unit) and a merchantId — without the merchantId nothing may be ingested, so the tenant is skipped.
export async function ifoodPollTargets(prisma: PrismaClient) {
  const configs = await prisma.marketplaceProviderConfig.findMany({ where: { provider: 'ifood', active: true, credentialsEnc: { not: null } }, select: { tenantId: true } });
  const targets: { tenantId: string; unitId: string; integrationId: string; credentials: Record<string, string> }[] = [];
  for (const config of configs) {
    const credentials = await loadMarketplaceProviderCredentials(config.tenantId, 'ifood');
    if (!credentials?.clientId || !credentials?.clientSecret || !credentials.merchantId) continue;
    const integration = await prisma.integration.findFirst({ where: { tenantId: config.tenantId, provider: 'ifood', active: true, unitId: { not: null } }, select: { id: true, unitId: true }, orderBy: { createdAt: 'desc' } });
    if (!integration?.unitId) continue;
    targets.push({ tenantId: config.tenantId, unitId: integration.unitId, integrationId: integration.id, credentials });
  }
  return targets;
}
export async function runIfoodPollCycle(prisma: PrismaClient, options: { tenantId: string; unitId: string; integrationId: string; storedCredentials: Record<string, string>; source: IfoodPollSource; actorUserId?: string | null; provider?: IfoodPollProvider; env?: NodeJS.ProcessEnv }): Promise<IfoodPollResult> {
  const provider: IfoodPollProvider = options.provider ?? ifoodProvider;
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + ifoodPollLeaseMs(options.env));
  // Ensure the history row exists, then claim the lease atomically: exactly one run per tenant+unit.
  const row = await prisma.ifoodSyncRun.upsert({
    where: { tenantId_unitId: { tenantId: options.tenantId, unitId: options.unitId } },
    create: { tenantId: options.tenantId, unitId: options.unitId },
    update: {},
  });
  // Backoff first: a tenant whose last attempts failed waits (nextAttemptAt) before the provider is contacted again.
  if (row.nextAttemptAt && row.nextAttemptAt.getTime() > now.getTime()) return { kind: 'skipped-backoff', message: `Aguardo por falhas anteriores até ${row.nextAttemptAt.toISOString()}.` };
  const claimed = await prisma.ifoodSyncRun.updateMany({
    where: { id: row.id, OR: [{ running: false }, { runningUntil: { lt: now } }] },
    data: { running: true, runningUntil: leaseUntil, lastStartedAt: now },
  });
  if (claimed.count !== 1) return { kind: 'skipped-lease', message: 'Já existe uma execução ativa desta empresa e loja.' };

  const credentials = ifoodCredentialsOf(options.storedCredentials);
  if (!credentials) {
    await prisma.ifoodSyncRun.update({ where: { id: row.id }, data: { running: false, runningUntil: null } });
    return { kind: 'skipped-merchant', message: 'Credenciais ausentes: nada foi chamado.' };
  }
  const configuredMerchant = options.storedCredentials.merchantId?.trim() || null;
  if (!configuredMerchant) {
    await prisma.ifoodSyncRun.update({ where: { id: row.id }, data: { running: false, runningUntil: null } });
    return { kind: 'skipped-merchant', message: 'merchantId não configurado: nenhum pedido seria criado; nada foi chamado.' };
  }

  const summary = { received: 0, created: [] as string[], duplicates: [] as string[], failed: [] as { orderId: string; error: string }[], ignored: [] as string[], acknowledged: 0, error: undefined as string | undefined };
  let status: 'SUCCESS' | 'PARTIAL' | 'FAILED' = 'SUCCESS';
  try {
    const events = await provider.pollEvents(options.tenantId, credentials);
    summary.received = events.length;
    const processed: string[] = [];
    for (const event of events) {
      if (event.fullCode !== 'PLACED' && event.code !== 'PLC') { summary.ignored.push(`${event.id}:${event.fullCode || event.code}`); continue; }
      if (!event.merchantId || event.merchantId !== configuredMerchant) { summary.ignored.push(`${event.id}:merchant`); continue; }
      try {
        const details = await provider.orderDetails(options.tenantId, credentials, event.orderId);
        const outcome = await createInboundMarketplaceOrder(prisma, { integrationId: options.integrationId, tenantId: options.tenantId, unitId: options.unitId, source: 'ifood', payload: mapIfoodOrderPayload(details as Record<string, any>), rawPayload: details, startedAt: Date.now() });
        if (outcome.kind === 'created') summary.created.push(outcome.body.orderId);
        else if (outcome.kind === 'duplicate') summary.duplicates.push(outcome.body.orderId);
        else summary.ignored.push(`${event.id}:${outcome.kind}`);
        processed.push(event.id);
      } catch (error) {
        summary.failed.push({ orderId: event.orderId, error: error instanceof Error ? error.message : String(error) });
      }
    }
    await provider.acknowledgeEvents(options.tenantId, credentials, processed);
    summary.acknowledged = processed.length;
    if (summary.failed.length > 0) status = summary.created.length > 0 || summary.duplicates.length > 0 ? 'PARTIAL' : 'FAILED';
  } catch (error) {
    status = 'FAILED';
    summary.error = error instanceof Error ? error.message : String(error);
  }
  // History + backoff + lease release. A full failure doubles the wait (capped); success clears the backoff.
  const previous = await prisma.ifoodSyncRun.findUniqueOrThrow({ where: { id: row.id }, select: { consecutiveFailures: true } });
  const consecutiveFailures = status === 'FAILED' ? previous.consecutiveFailures + 1 : 0;
  const nextAttemptAt = status === 'FAILED'
    ? new Date(Date.now() + Math.min(ifoodPollBackoffMaxMs(options.env), ifoodPollBackoffBaseMs(options.env) * 2 ** Math.min(10, consecutiveFailures)))
    : null;
  await prisma.ifoodSyncRun.update({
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