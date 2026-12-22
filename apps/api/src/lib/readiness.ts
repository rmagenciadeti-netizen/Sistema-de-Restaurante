import type { PrismaClient } from '@prisma/client';

// Readiness says whether this instance can really serve requests right now: the process answers AND the database
// accepts a trivial query. Liveness (GET /api/v1/health/live) only says the process is running. A database that cannot
// be reached is reported as such (HTTP 503 with database.ok=false) — never as a healthy 200 — so the host only routes
// traffic to an instance that can serve it. `code` is the Prisma error code (P1001 unreachable, P1008 timeout...), not
// the message, so no host or connection string ever leaves the server.
export type DatabaseProbe = { ok: boolean; latencyMs: number; code: string | null };
export type ReadinessReport = { ready: boolean; database: DatabaseProbe; checkedAt: string };

export const DATABASE_PROBE_TIMEOUT_MS = 2_500;

export async function probeDatabase(db: Pick<PrismaClient, '$queryRaw'>, timeoutMs = DATABASE_PROBE_TIMEOUT_MS): Promise<DatabaseProbe> {
  const started = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    // Promise.race attaches rejection handlers to the losing promise as well, so a slow query that fails later can never
    // become an unhandled rejection. The timer is cleared on every outcome (no dangling handle).
    await Promise.race([
      db.$queryRaw`SELECT 1`,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('DATABASE_PROBE_TIMEOUT')), timeoutMs); }),
    ]);
    return { ok: true, latencyMs: Date.now() - started, code: null };
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : null;
    return { ok: false, latencyMs: Date.now() - started, code };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function readiness(db: Pick<PrismaClient, '$queryRaw'>, timeoutMs = DATABASE_PROBE_TIMEOUT_MS): Promise<ReadinessReport> {
  const database = await probeDatabase(db, timeoutMs);
  return { ready: database.ok, database, checkedAt: new Date().toISOString() };
}
