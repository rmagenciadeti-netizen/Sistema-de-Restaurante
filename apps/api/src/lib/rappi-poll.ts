import { PrismaClient } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { createInboundMarketplaceOrder } from './inbound-orders';
import { rappiCredentialsOf, rappiProvider, mapRappiOrderPayload, type RappiCredentials } from './marketplace-rappi';
import { loadMarketplaceProviderCredentials } from './marketplace-provider-config';

// One scheduled/manual RAPPI polling cycle for a company+unit, per the official restaurant API
// (GET /orders → create → PUT /orders/{id}/take/{cookingTime}). The PartnerSyncRun row is BOTH the lease (a single
// active run per tenant+provider+unit) and the history (outcome, counters, consecutive failures, backoff). Nothing
// is called without valid credentials; an order that fails to ingest is NOT accepted at Rappi (it stays there for
// the next poll / manual handling), which is the honest failure path.
export type RappiPollSource = 'worker' | 'manual';
export type RappiPollResult =
  | { kind: 'skipped-lease'; message: string }
  | { kind: 'skipped-backoff'; message: string }
  | { kind: 'skipped-merchant'; message: string }
  | { kind: 'ran'; status: 'SUCCESS' | 'PARTIAL' | 'FAILED'; received: number; created: string[]; duplicates: string[]; failed: { orderId: string; error: string }[]; ignored: string[]; accepted: number; error?: string };

const DEFAULT_LEASE_MS = 90_000;
const DEFAULT_BACKOFF_BASE_MS = 30_000;
const DEFAULT_BACKOFF_MAX_MS = 10 * 60_000;

export const rappiPollLeaseMs = (env: NodeJS.ProcessEnv = process.env): number => Math.max(10_000, Number(env.RAPPI_POLL_LEASE_MS) || DEFAULT_LEASE_MS);
export const rappiPollBackoffBaseMs = (env: NodeJS.ProcessEnv = process.env): number => Math.max(1_000, Number(env.RAPPI_POLL_BACKOFF_BASE_MS) || DEFAULT_BACKOFF_BASE_MS);
export const rappiPollBackoffMaxMs = (env: NodeJS.ProcessEnv = process.env): number => Math.max(rappiPollBackoffBaseMs(env), Number(env.RAPPI_POLL_BACKOFF_MAX_MS) || DEFAULT_BACKOFF_MAX_MS);

// Tenants eligible for the scheduled pass: active Rappi credentials (with the country domain) and an active inbound
// integration carrying the receiving unit — without them nothing may be ingested.
export async function rappiPollTargets(prisma: PrismaClient) {
  const configs = await prisma.marketplaceProviderConfig.findMany({ where: { provider: 'rappi', active: true, credentialsEnc: { not: null } }, select: { tenantId: true } });
  const targets: { tenantId: string; unitId: string; integrationId: string; credentials: Record<string, string> }[] = [];
  for (const config of configs) {
    const credentials = await loadMarketplaceProviderCredentials(config.tenantId, 'rappi');
    if (!rappiCredentialsOf(credentials)) continue;
    const integration = await prisma.integration.findFirst({ where: { tenantId: config.tenantId, provider: 'rappi', active: true, unitId: { not: null } }, select: { id: true, unitId: true }, orderBy: { createdAt: 'desc' } });
    if (!integration?.unitId) continue;
    targets.push({ tenantId: config.tenantId, unitId: integration.unitId, integrationId: integration.id, credentials: credentials! });
  }
  return targets;
}

export async function runRappiPollCycle(prisma: PrismaClient, options: { tenantId: string; unitId: string; integrationId: string; storedCredentials: Record<string, string>; source: RappiPollSource; actorUserId?: string | null; env?: NodeJS.ProcessEnv }): Promise<RappiPollResult> {
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + rappiPollLeaseMs(options.env));
  const row = await prisma.partnerSyncRun.upsert({
    where: { tenantId_provider_unitId: { tenantId: options.tenantId, provider: 'rappi', unitId: options.unitId } },
    create: { tenantId: options.tenantId, provider: 'rappi', unitId: options.unitId },
    update: {},
  });
  if (row.nextAttemptAt && row.nextAttemptAt.getTime() > now.getTime()) return { kind: 'skipped-backoff', message: `Aguardo por falhas anteriores até ${row.nextAttemptAt.toISOString()}.` };
  const claimed = await prisma.partnerSyncRun.updateMany({
    where: { id: row.id, OR: [{ running: false }, { runningUntil: { lt: now } }] },
    data: { running: true, runningUntil: leaseUntil, lastStartedAt: now },
  });
  if (claimed.count !== 1) return { kind: 'skipped-lease', message: 'Já existe uma execução ativa desta empresa e loja.' };

  const credentials = rappiCredentialsOf(options.storedCredentials);
  if (!credentials) {
    await prisma.partnerSyncRun.update({ where: { id: row.id }, data: { running: false, runningUntil: null } });
    return { kind: 'skipped-merchant', message: 'Credenciais ausentes ou incompletas (clientId/clientSecret/domínio do país): nada foi chamado.' };
  }

  const summary = { received: 0, created: [] as string[], duplicates: [] as string[], failed: [] as { orderId: string; error: string }[], ignored: [] as string[], accepted: 0, error: undefined as string | undefined };
  let status: 'SUCCESS' | 'PARTIAL' | 'FAILED' = 'SUCCESS';
  try {
    const orders = await rappiProvider.newOrders(options.tenantId, credentials);
    summary.received = orders.length;
    for (const payload of orders) {
      const detail = payload.order_detail ?? payload;
      const orderId = String(detail.order_id ?? '');
      if (!orderId) { summary.ignored.push('sem order_id'); continue; }
      try {
        const outcome = await createInboundMarketplaceOrder(prisma, { integrationId: options.integrationId, tenantId: options.tenantId, unitId: options.unitId, source: 'rappi', payload: mapRappiOrderPayload(payload), rawPayload: payload, startedAt: Date.now() });
        if (outcome.kind === 'created') {
          summary.created.push(outcome.body.orderId);
          await prisma.externalOrder.update({ where: { tenantId_source_externalId: { tenantId: options.tenantId, source: 'rappi', externalId: orderId } }, data: { payload: { ...payload, rmOrderCode: outcome.body.code } as Prisma.InputJsonValue } }).catch(() => {});
          // Official acceptance: PUT take with the cooking time the platform suggested for this order.
          const cookingTime = Number(detail.cooking_time ?? detail.min_cooking_time ?? 20);
          const take = await rappiProvider.takeOrder(options.tenantId, credentials, orderId, Number.isFinite(cookingTime) ? cookingTime : 20);
          if ([200, 204].includes(take.status)) summary.accepted += 1;
        }
        else if (outcome.kind === 'duplicate') summary.duplicates.push(outcome.body.orderId);
        else summary.ignored.push(`${orderId}:${outcome.kind}`);
      } catch (error) {
        summary.failed.push({ orderId, error: error instanceof Error ? error.message : String(error) });
      }
    }
    if (summary.failed.length > 0) status = summary.created.length > 0 || summary.duplicates.length > 0 ? 'PARTIAL' : 'FAILED';
  } catch (error) {
    status = 'FAILED';
    summary.error = error instanceof Error ? error.message : String(error);
  }
  const previous = await prisma.partnerSyncRun.findUniqueOrThrow({ where: { id: row.id }, select: { consecutiveFailures: true } });
  const consecutiveFailures = status === 'FAILED' ? previous.consecutiveFailures + 1 : 0;
  const nextAttemptAt = status === 'FAILED'
    ? new Date(Date.now() + Math.min(rappiPollBackoffMaxMs(options.env), rappiPollBackoffBaseMs(options.env) * 2 ** Math.min(10, consecutiveFailures)))
    : null;
  await prisma.partnerSyncRun.update({
    where: { id: row.id },
    data: {
      running: false, runningUntil: null, lastFinishedAt: new Date(), lastStatus: status,
      lastError: summary.error ?? (summary.failed.length > 0 ? `${summary.failed.length} pedido(s) falharam; seguem pendentes no Rappi` : null),
      eventsReceived: summary.received, ordersCreated: summary.created.length, duplicates: summary.duplicates.length, failed: summary.failed.length,
      ignored: summary.ignored.length, acknowledged: summary.accepted, runs: { increment: 1 }, totalCreated: { increment: summary.created.length },
      consecutiveFailures, nextAttemptAt,
    },
  });
  return { kind: 'ran', status, received: summary.received, created: summary.created, duplicates: summary.duplicates, failed: summary.failed, ignored: summary.ignored, accepted: summary.accepted, error: summary.error };
}