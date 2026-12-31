import { aiSource } from '../ai-provider';
import { prisma } from '../prisma';

const DAY_MS = 86_400_000;

export function priceMapFromConnections(connections: Array<{ model: string | null; settings: unknown }>): Map<string, { inputPer1k: number; outputPer1k: number }> {
  const map = new Map<string, { inputPer1k: number; outputPer1k: number }>();
  for (const connection of connections) {
    if (!connection.model || !connection.settings || typeof connection.settings !== 'object') continue;
    const settings = connection.settings as Record<string, unknown>;
    const inputPer1k = Number(settings.inputPricePer1k);
    const outputPer1k = Number(settings.outputPricePer1k);
    if (Number.isFinite(inputPer1k) && inputPer1k >= 0 && Number.isFinite(outputPer1k) && outputPer1k >= 0) map.set(connection.model, { inputPer1k, outputPer1k });
  }
  return map;
}

export function estimateCost(inputTokens: number, outputTokens: number, price: { inputPer1k: number; outputPer1k: number } | undefined): number | null {
  if (!price) return null;
  return Math.round(((inputTokens / 1000) * price.inputPer1k + (outputTokens / 1000) * price.outputPer1k) * 10000) / 10000;
}

export async function coreOverview() {
  const since24h = new Date(Date.now() - DAY_MS);
  const [connections, servers, agents, knowledge, runs24h, recentRuns, versions, provisionings, recentFailures] = await Promise.all([
    prisma.aiCoreConnection.findMany({ select: { id: true, name: true, kind: true, status: true, authStatus: true, model: true, protocol: true, endpoint: true, lastContactAt: true, lastError: true, homologatedAt: true } }),
    prisma.aiCoreServer.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.aiCoreAgent.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.aiCoreKnowledge.count(),
    prisma.aiCoreAgentRun.groupBy({ by: ['status'], where: { createdAt: { gte: since24h } }, _count: { _all: true } }),
    prisma.aiCoreAgentRun.findMany({ orderBy: { createdAt: 'desc' }, take: 12 }),
    prisma.aiCoreAgentVersion.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.aiCoreProvisioning.findMany({ orderBy: { startedAt: 'desc' }, take: 8, include: { tenant: { select: { id: true, name: true } } } }),
    prisma.aiCoreAgentRun.findMany({ where: { status: { not: 'SUCCESS' }, createdAt: { gte: since24h } }, orderBy: { createdAt: 'desc' }, take: 8 }),
  ]);
  const statusToCount = (rows: Array<{ status: string; _count: { _all: number } }>) => Object.fromEntries(rows.map(row => [row.status, row._count._all]));
  const agentCounts = statusToCount(agents);
  const provider = aiSource();
  const providerStatus = provider.source === 'none' ? 'NOT_CONFIGURED' : provider.lastError ? 'FAILED' : provider.validatedAt ? 'VERIFIED' : 'CONFIGURED_UNVERIFIED';
  return {
    provider: { status: providerStatus, source: provider.source, provider: provider.provider, model: provider.model, validatedAt: provider.validatedAt, lastError: provider.lastError },
    connections,
    servers,
    agents: { total: Object.values(agentCounts).reduce((sum, value) => sum + value, 0), byStatus: agentCounts },
    knowledge,
    runs24h: statusToCount(runs24h),
    versions: statusToCount(versions),
    provisionings: provisionings.map(item => ({ id: item.id, tenantId: item.tenantId, tenantName: item.tenant.name, status: item.status, trigger: item.trigger, startedAt: item.startedAt, finishedAt: item.finishedAt, error: item.error, agents: item.agents })),
    recentRuns: recentRuns.map(run => ({ id: run.id, tenantId: run.tenantId, agentKey: run.agentKey, operation: run.operation, status: run.status, latencyMs: run.latencyMs, model: run.model, error: run.error, createdAt: run.createdAt })),
    recentFailures: recentFailures.map(run => ({ id: run.id, tenantId: run.tenantId, agentKey: run.agentKey, status: run.status, error: run.error, createdAt: run.createdAt })),
    generatedAt: new Date(),
  };
}

export type HealthCheck = { name: string; status: 'OK' | 'WARN' | 'FAIL'; detail: string };

export async function coreHealth(): Promise<{ status: 'OK' | 'DEGRADED' | 'DOWN'; checks: HealthCheck[] }> {
  const since = new Date(Date.now() - 3_600_000);
  const [connections, agents, failedRuns] = await Promise.all([
    prisma.aiCoreConnection.findMany({ select: { name: true, status: true, lastError: true } }),
    prisma.aiCoreAgent.findMany({ select: { status: true } }),
    prisma.aiCoreAgentRun.count({ where: { status: 'FAILED', createdAt: { gte: since } } }),
  ]);
  const provider = aiSource();
  const checks: HealthCheck[] = [];
  checks.push(provider.source === 'none'
    ? { name: 'Provedor RM de IA', status: 'WARN', detail: 'Nenhum provedor configurado; a IA responde apenas com análises determinísticas.' }
    : provider.lastError
      ? { name: 'Provedor RM de IA', status: 'FAIL', detail: `Última falha: ${provider.lastError.slice(0, 160)}` }
      : { name: 'Provedor RM de IA', status: 'OK', detail: `${provider.provider ?? 'RM'}${provider.model ? ` / ${provider.model}` : ''} ativo.` });
  const errored = connections.filter(item => item.status === 'ERROR');
  const suspended = connections.filter(item => item.status === 'SUSPENDED');
  checks.push(errored.length
    ? { name: 'Conexões externas', status: 'FAIL', detail: `${errored.length} conexão(ões) com erro: ${errored.map(item => item.name).join(', ')}.` }
    : suspended.length
      ? { name: 'Conexões externas', status: 'WARN', detail: `${suspended.length} conexão(ões) suspensa(s).` }
      : { name: 'Conexões externas', status: 'OK', detail: connections.length ? `${connections.length} conexão(ões) monitorada(s).` : 'Nenhuma conexão externa cadastrada.' });
  const abnormalAgents = agents.filter(agent => agent.status === 'ERROR').length;
  checks.push(abnormalAgents ? { name: 'Agentes', status: 'FAIL', detail: `${abnormalAgents} agente(s) em erro.` } : { name: 'Agentes', status: 'OK', detail: `${agents.length} agente(s) provisionado(s).` });
  checks.push(failedRuns > 10 ? { name: 'Execuções (última hora)', status: 'FAIL', detail: `${failedRuns} falhas na última hora.` } : failedRuns > 0 ? { name: 'Execuções (última hora)', status: 'WARN', detail: `${failedRuns} falha(s) na última hora.` } : { name: 'Execuções (última hora)', status: 'OK', detail: 'Sem falhas na última hora.' });
  const status = checks.some(check => check.status === 'FAIL') ? 'DEGRADED' : checks.every(check => check.status === 'OK') ? 'OK' : 'DEGRADED';
  return { status, checks };
}

export async function costReport(days: number) {
  const safeDays = Math.max(1, Math.min(90, Math.trunc(days || 7)));
  const since = new Date(Date.now() - safeDays * DAY_MS);
  const [groups, connections] = await Promise.all([
    prisma.aiUsageEvent.groupBy({
      by: ['provider', 'model'], where: { kind: 'LLM', createdAt: { gte: since } },
      _sum: { inputTokens: true, outputTokens: true }, _count: { _all: true },
    }),
    prisma.aiCoreConnection.findMany({ select: { model: true, settings: true } }),
  ]);
  const prices = priceMapFromConnections(connections);
  let totalTokens = 0; let totalCost = 0; let priced = 0; let unpriced = 0;
  const entries = groups.map(group => {
    const inputTokens = group._sum.inputTokens ?? 0; const outputTokens = group._sum.outputTokens ?? 0;
    const cost = estimateCost(inputTokens, outputTokens, group.model ? prices.get(group.model) : undefined);
    totalTokens += inputTokens + outputTokens;
    if (cost === null) unpriced += 1; else { priced += 1; totalCost += cost; }
    return { provider: group.provider, model: group.model, calls: group._count._all, inputTokens, outputTokens, estimatedCost: cost };
  }).sort((a, b) => (b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens));
  return {
    days: safeDays, since, entries, totals: { calledModels: entries.length, calls: entries.reduce((sum, entry) => sum + entry.calls, 0), tokens: totalTokens, estimatedCost: priced ? Math.round(totalCost * 10000) / 10000 : null, pricedModels: priced, unpricedModels: unpriced },
    note: unpriced ? 'Modelos sem preço cadastrado nas configurações da conexão não têm custo estimado.' : null,
  };
}

export async function listRuns(filters: { tenantId?: string; agentKey?: string; status?: string; limit?: number }) {
  const where: Record<string, unknown> = {};
  if (filters.tenantId) where.tenantId = filters.tenantId;
  if (filters.agentKey) where.agentKey = filters.agentKey;
  if (filters.status) where.status = filters.status;
  const rows = await prisma.aiCoreAgentRun.findMany({
    where, orderBy: { createdAt: 'desc' }, take: Math.min(200, Math.max(1, filters.limit ?? 50)),
    include: { tenant: { select: { name: true } } },
  });
  return rows.map(row => ({ id: row.id, tenantId: row.tenantId, tenantName: row.tenant.name, agentKey: row.agentKey, operation: row.operation, status: row.status, question: row.question, answer: row.answer, toolsUsed: row.toolsUsed, provider: row.provider, model: row.model, inputTokens: row.inputTokens, outputTokens: row.outputTokens, latencyMs: row.latencyMs, error: row.error, createdAt: row.createdAt }));
}

export async function listUpdates() {
  const [versions, agents] = await Promise.all([
    prisma.aiCoreAgentVersion.findMany({ where: { status: { in: ['CANDIDATE', 'HOMOLOGATED', 'ROLLED_BACK'] } }, orderBy: { createdAt: 'desc' }, take: 50, include: { agent: { select: { id: true, name: true, tenantId: true, status: true, version: true, tenant: { select: { name: true } } } } } }),
    prisma.aiCoreAgent.findMany({ orderBy: [{ lastRunAt: 'desc' }, { updatedAt: 'desc' }], take: 30, select: { id: true, name: true, key: true, tenantId: true, version: true, status: true, lastRunAt: true, lastError: true, updatedAt: true, tenant: { select: { name: true } } } }),
  ]);
  return {
    versions: versions.map(version => ({ id: version.id, agentId: version.agentId, agentName: version.agent.name, tenantName: version.agent.tenant.name, version: version.version, changeType: version.changeType, status: version.status, summary: version.summary, createdAt: version.createdAt, publishedAt: version.publishedAt })),
    agents: agents.map(agent => ({ id: agent.id, name: agent.name, key: agent.key, tenantId: agent.tenantId, tenantName: agent.tenant.name, version: agent.version, status: agent.status, lastRunAt: agent.lastRunAt, lastError: agent.lastError, updatedAt: agent.updatedAt })),
  };
}
