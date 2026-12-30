import os from 'node:os';
import type { PrismaClient } from '@prisma/client';
import { runAutomationsForAllTenants } from './automations';
import { runComunicacaoForAllTenants } from './wa-comunicacao';
import { ifoodPollTargets, runIfoodPollCycle } from './ifood-poll';
import { keetaPollTargets, runKeetaPollCycle } from './keeta-poll';
import { rappiPollTargets, runRappiPollCycle } from './rappi-poll';
import { releaseDueOrders } from './scheduling';
import { processDueWebhookDeliveries } from './webhooks';
import { whatsappProviderFromEnv } from './whatsapp-cloud';
import { whatsappSessionsMode } from './whatsapp-sessions';
import { processWhatsappOutbox } from './whatsapp-worker';
import { claimWorkerRow, describeError, summarizeSessions, WorkerMonitor, writeHeartbeat, writeStopped, type TaskName } from './worker-health';
import type { SessionDiagnostics } from './whatsapp-sessions';

// The work of the "worker" — release scheduled orders, run the automations, send the WhatsApp Cloud outbox, and say so in a heartbeat — as a runtime that can live in
// its own service (apps/api/src/worker.ts) or, when the host has no separate worker (a free plan), inside the API process ("embedded"). Both modes record the same
// proof in the same heartbeat row, served at GET /api/v1/health/worker.
export type SessionManagerView = { isLeader(): boolean; loopAlive?(): boolean; diagnostics?(): SessionDiagnostics[] };
export type WorkerRuntimeOptions = {
  prisma: PrismaClient; monitor: WorkerMonitor; manager: SessionManagerView | null; cloud: ReturnType<typeof whatsappProviderFromEnv>;
  intervalMs: number; automationsEveryMs: number; summaryEveryMs: number; beatMs: number; log: (message: string) => void;
  ifoodEveryMs: number; ifoodEnabled: boolean; keetaEveryMs: number; keetaEnabled: boolean; rappiEveryMs: number; rappiEnabled: boolean;
  // Embedded runtimes only work while nobody else has a fresh heartbeat; a heartbeat older than this means its owner is gone.
  staleMs?: number;
};

export function createWorkerRuntime(options: WorkerRuntimeOptions) {
  const { prisma, monitor, manager, cloud, intervalMs, automationsEveryMs, summaryEveryMs, beatMs, log, ifoodEveryMs, ifoodEnabled, keetaEveryMs, keetaEnabled, rappiEveryMs, rappiEnabled } = options;
  const embedded = monitor.embedded;
  const staleMs = options.staleMs ?? Math.max(45_000, 4 * beatMs);
  let stopping = false; let leading = !embedded; let beating = false; let beatFailures = 0;
  let lastAutomations = 0; let lastSummary = Date.now(); let automationsPass: Promise<void> = Promise.resolve(); let automationsRunning = false;
  const comunicacaoEveryMs = Math.min(automationsEveryMs, Number(process.env.WA_COMUNICACAO_INTERVAL_MS) || 60_000);
  let lastComunicacao = 0; let comunicacaoPass: Promise<void> = Promise.resolve(); let comunicacaoRunning = false;
  let lastIfood = 0; let ifoodPass: Promise<void> = Promise.resolve(); let ifoodRunning = false;
  let lastKeeta = 0; let keetaPass: Promise<void> = Promise.resolve(); let keetaRunning = false;
  let lastRappi = 0; let rappiPass: Promise<void> = Promise.resolve(); let rappiRunning = false;
  const wake = new AbortController();
  const sleep = (ms: number) => new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms);
    wake.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });

  // Independent of the task loop, so a long task never makes a healthy worker look dead. Failing to save it never stops the work itself.
  const beat = async () => {
    if (beating) return;
    beating = true; monitor.whatsapp.leader = (manager?.isLeader() ?? false) && (manager?.loopAlive?.() ?? true);
    // What the sockets have really done (messages seen, stored, answered, connections closed): counters only, they go out in the heartbeat.
    try { monitor.whatsapp.sessions = monitor.whatsapp.leader && manager?.diagnostics ? summarizeSessions(manager.diagnostics()) : null; } catch { monitor.whatsapp.sessions = null; }
    try {
      if (embedded) {
        const owned = await claimWorkerRow(prisma, monitor.instance, staleMs);
        if (owned !== leading) log(owned ? 'this process now runs the worker tasks' : 'another worker is running: standing by');
        leading = owned; monitor.standby = !owned;
        if (!owned) return;
      }
      await writeHeartbeat(prisma, monitor);
      if (beatFailures > 0) log(`heartbeat saved again after ${beatFailures} failure(s)`);
      beatFailures = 0;
    } catch (error) {
      monitor.heartbeatFailures += 1; beatFailures += 1;
      if (beatFailures === 1 || beatFailures % 30 === 0) console.error(`[worker] heartbeat could not be saved (is the latest database migration applied?): ${describeError(error)}`);
    } finally { beating = false; }
  };

  // A failing task is recorded and retried next cycle; one task never blocks the others. Repeated identical failures are logged sparingly.
  const task = async (name: TaskName, run: () => Promise<number>) => {
    try {
      const recovered = monitor.success(name, await run());
      if (recovered > 0) log(`${name} recovered after ${recovered} failed run(s)`);
    } catch (error) {
      const streak = monitor.failure(name, error);
      if (streak === 1 || streak % 30 === 0) console.error(`[worker] ${name} error (${streak} in a row):`, error);
    }
  };

  const cycle = async () => {
    if (!leading) return;
    monitor.cycles += 1;
    await task('scheduling', async () => {
      const released = await releaseDueOrders(prisma);
      if (released) log(`scheduled orders released=${released}`);
      return released;
    });
    await task('webhooks', async () => {
      const attempted = await processDueWebhookDeliveries(prisma, 20);
      if (attempted) log(`webhooks: attempted=${attempted}`);
      return attempted;
    });
    // Runs beside the loop: with many restaurants the pass takes a while and must not delay the release of scheduled orders.
    if (!automationsRunning && Date.now() - lastAutomations >= automationsEveryMs) {
      lastAutomations = Date.now(); automationsRunning = true;
      automationsPass = task('automations', async () => {
        const created = await runAutomationsForAllTenants(prisma);
        if (created) log(`automation notifications created=${created}`);
        return created;
      }).finally(() => { automationsRunning = false; });
    }
    // RM Comunicação 360° (birthdays, campaigns, promotions, scheduled reports): due slots are claimed in the database, so a
    // restart or a second instance never sends twice; this pass runs at most a minute apart so a scheduled time is met.
    if (!comunicacaoRunning && Date.now() - lastComunicacao >= comunicacaoEveryMs) {
      lastComunicacao = Date.now(); comunicacaoRunning = true;
      comunicacaoPass = task('comunicacao', async () => {
        const comunicacao = await runComunicacaoForAllTenants(prisma);
        if (comunicacao) log(`wa-comunicacao messages queued=${comunicacao}`);
        return comunicacao;
      }).finally(() => { comunicacaoRunning = false; });
    }
    // iFood polling, every IFOOD_POLL_INTERVAL_MS: one cycle per eligible company+unit. The lease in IfoodSyncRun
    // guarantees a single active run per tenant+unit even when the management route runs at the same time, and the
    // per-run backoff skips tenants whose last attempts failed (see lib/ifood-poll.ts).
    if (ifoodEnabled && !ifoodRunning && Date.now() - lastIfood >= ifoodEveryMs) {
      lastIfood = Date.now(); ifoodRunning = true;
      ifoodPass = task('ifood', async () => {
        const targets = await ifoodPollTargets(prisma);
        if (targets.length === 0) return 0;
        let processed = 0;
        for (const target of targets) {
          if (stopping) break;
          const result = await runIfoodPollCycle(prisma, { tenantId: target.tenantId, unitId: target.unitId, integrationId: target.integrationId, storedCredentials: target.credentials, source: 'worker' });
          if (result.kind === 'ran') {
            processed += result.received;
            const line = `ifood poll tenant=${target.tenantId.slice(0, 8)} status=${result.status} received=${result.received} created=${result.created.length} duplicates=${result.duplicates.length} failed=${result.failed.length} acknowledged=${result.acknowledged}`;
            if (result.status === 'FAILED' || result.status === 'PARTIAL') console.error(`[worker] ${line}${result.error ? ` error=${result.error}` : ''}`);
            else log(line);
          }
        }
        return processed;
      }).finally(() => { ifoodRunning = false; });
    }
    // KEETA polling, every KEETA_POLL_INTERVAL_MS: one cycle per eligible company+unit, with the same lease/backoff
    // guarantees as the iFood pass (see lib/keeta-poll.ts and the PartnerSyncRun table).
    if (keetaEnabled && !keetaRunning && Date.now() - lastKeeta >= keetaEveryMs) {
      lastKeeta = Date.now(); keetaRunning = true;
      keetaPass = task('keeta', async () => {
        const targets = await keetaPollTargets(prisma);
        if (targets.length === 0) return 0;
        let processed = 0;
        for (const target of targets) {
          if (stopping) break;
          const result = await runKeetaPollCycle(prisma, { tenantId: target.tenantId, unitId: target.unitId, integrationId: target.integrationId, storedCredentials: target.credentials, source: 'worker' });
          if (result.kind === 'ran') {
            processed += result.received;
            const line = `keeta poll tenant=${target.tenantId.slice(0, 8)} status=${result.status} received=${result.received} created=${result.created.length} duplicates=${result.duplicates.length} failed=${result.failed.length} acknowledged=${result.acknowledged}`;
            if (result.status === 'FAILED' || result.status === 'PARTIAL') console.error(`[worker] ${line}${result.error ? ` error=${result.error}` : ''}`);
            else log(line);
          }
        }
        return processed;
      }).finally(() => { keetaRunning = false; });
    }
    // RAPPI polling, every RAPPI_POLL_INTERVAL_MS: one cycle per eligible company+unit (GET orders → create → take).
    if (rappiEnabled && !rappiRunning && Date.now() - lastRappi >= rappiEveryMs) {
      lastRappi = Date.now(); rappiRunning = true;
      rappiPass = task('rappi', async () => {
        const targets = await rappiPollTargets(prisma);
        if (targets.length === 0) return 0;
        let processed = 0;
        for (const target of targets) {
          if (stopping) break;
          const result = await runRappiPollCycle(prisma, { tenantId: target.tenantId, unitId: target.unitId, integrationId: target.integrationId, storedCredentials: target.credentials, source: 'worker' });
          if (result.kind === 'ran') {
            processed += result.received;
            const line = `rappi poll tenant=${target.tenantId.slice(0, 8)} status=${result.status} received=${result.received} created=${result.created.length} duplicates=${result.duplicates.length} failed=${result.failed.length} accepted=${result.accepted}`;
            if (result.status === 'FAILED' || result.status === 'PARTIAL') console.error(`[worker] ${line}${result.error ? ` error=${result.error}` : ''}`);
            else log(line);
          }
        }
        return processed;
      }).finally(() => { rappiRunning = false; });
    }
    if (cloud) {
      await task('outbox', async () => {
        const qrTenants = (await prisma.whatsappSession.findMany({ where: { desired: 'CONNECTED' }, select: { tenantId: true } })).map(row => row.tenantId);
        const result = await processWhatsappOutbox(prisma, cloud, 20, { excludeTenantIds: qrTenants });
        if (result.sent || result.failed) log(`outbox: sent=${result.sent} failed=${result.failed}`);
        return result.sent + result.failed;
      });
    }
    if (Date.now() - lastSummary >= summaryEveryMs) { lastSummary = Date.now(); log(monitor.summary()); }
  };

  let beatTimer: NodeJS.Timeout | null = null;
  let loopDone: Promise<void> = Promise.resolve();
  return {
    monitor, beat, cycle, isLeading: () => leading,
    async start() {
      await beat();
      beatTimer = setInterval(() => void beat(), beatMs); beatTimer.unref();
      loopDone = (async () => { while (!stopping) { await cycle(); await sleep(intervalMs); } })();
    },
    async stop() {
      stopping = true; wake.abort();
      if (beatTimer) clearInterval(beatTimer);
      await loopDone;
      await Promise.race([Promise.all([automationsPass, comunicacaoPass]).then(() => undefined), new Promise(resolve => setTimeout(resolve, 8_000))]);
      await Promise.race([ifoodPass, new Promise(resolve => setTimeout(resolve, 8_000))]);
      await Promise.race([keetaPass, new Promise(resolve => setTimeout(resolve, 8_000))]);
      await Promise.race([rappiPass, new Promise(resolve => setTimeout(resolve, 8_000))]);
      // Only the instance that owns the row may mark it stopped: during a deploy the old instance exits after the new one already took over.
      if (leading) await writeStopped(prisma, monitor).catch(() => undefined);
    },
  };
}

// EMBEDDED_WORKER: "on"/"off", or "auto" (default) = on in production. A restaurant whose host has no separate worker service (a free plan) still gets scheduled orders,
// automations and the heartbeat, from the API process itself; the moment a dedicated worker has a fresh heartbeat this one stands by, so nothing runs twice.
export function embeddedWorkerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.EMBEDDED_WORKER ?? 'auto').trim().toLowerCase();
  if (['on', 'true', '1', 'yes'].includes(value)) return true;
  return value === 'auto' && env.NODE_ENV === 'production';
}

export function startEmbeddedWorker(prisma: PrismaClient, manager: SessionManagerView | null, env: NodeJS.ProcessEnv = process.env) {
  const intervalMs = Math.max(100, Number(env.WORKER_INTERVAL_MS) || 10_000);
  const automationsEveryMs = Number(env.AUTOMATIONS_INTERVAL_MS) || 15 * 60_000;
  const ifoodEveryMs = Number(env.IFOOD_POLL_INTERVAL_MS) || 60_000;
  const keetaEveryMs = Number(env.KEETA_POLL_INTERVAL_MS) || 60_000;
  const rappiEveryMs = Number(env.RAPPI_POLL_INTERVAL_MS) || 60_000;
  const beatMs = Math.min(intervalMs, 10_000);
  const cloud = whatsappProviderFromEnv();
  const monitor = new WorkerMonitor({ instance: `${env.RENDER_INSTANCE_ID ?? os.hostname()}:${process.pid}:api`, commit: env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null, beatMs, intervalMs, automationsEveryMs, outboxEnabled: Boolean(cloud), sessionsMode: whatsappSessionsMode(env), embedded: true, ifoodEveryMs, ifoodEnabled: true, keetaEveryMs, keetaEnabled: true, rappiEveryMs, rappiEnabled: true });
  const log = (message: string) => console.log(`[worker:embedded] ${message}`);
  const runtime = createWorkerRuntime({ prisma, monitor, manager, cloud, intervalMs, automationsEveryMs, summaryEveryMs: Number(env.WORKER_LOG_EVERY_MS) || 5 * 60_000, beatMs, log, ifoodEveryMs, ifoodEnabled: true, keetaEveryMs, keetaEnabled: true, rappiEveryMs, rappiEnabled: true });
  log(`starting inside the API process (instance=${monitor.instance} interval=${intervalMs}ms cloudApi=${cloud ? 'on' : 'off'} ifood=${monitor.details().tasks.ifood.enabled ? `every ${ifoodEveryMs}ms` : 'off'})`);
  void runtime.start().catch(error => console.error(`[worker:embedded] could not start: ${describeError(error)}`));
  // A free Render web service sleeps after 15 minutes without incoming requests, which would also put the WhatsApp session and every task to sleep.
  // Calling its own public URL (it is awake right now) counts as incoming traffic. Needs RENDER_EXTERNAL_URL (set by Render); KEEP_ALIVE=off disables it.
  const url = env.RENDER_EXTERNAL_URL?.replace(/\/$/, '');
  if (url && env.KEEP_ALIVE !== 'off') {
    const ping = () => fetch(`${url}/api/v1/health`, { signal: AbortSignal.timeout(20_000) }).catch(error => console.warn(`[worker:embedded] keep-alive ping failed: ${describeError(error)}`));
    setInterval(() => void ping(), 8 * 60_000).unref();
  }
  return runtime;
}
