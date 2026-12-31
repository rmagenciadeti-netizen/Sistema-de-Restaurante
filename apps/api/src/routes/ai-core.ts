import type { Prisma } from '@prisma/client';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireMaster } from '../middleware/auth';
import { AGENT_TEMPLATES, TOOL_CONTRACTS } from '../lib/ai-core/catalog';
import { AiEndpointError, normalizeAiEndpoint, probeAiEndpoint, type ConnectionProtocol } from '../lib/ai-core/endpoint-guard';
import { CONNECTION_KINDS, connectionEvents, createConnection, deleteConnection, getConnection, listConnections, setConnectionState, testConnection, updateConnection } from '../lib/ai-core/connections';
import { deleteMemory, listKnowledge, listMemories, upsertMemory } from '../lib/ai-core/memory';
import { ensureCoreKnowledge, provisionAllTenants, provisionTenant } from '../lib/ai-core/provisioning';
import { askAgent } from '../lib/ai-core/engine';
import { coreHealth, coreOverview, costReport, listRuns, listUpdates } from '../lib/ai-core/monitor';

export const aiCoreRoutes = Router();
aiCoreRoutes.use(requireAuth, requireMaster);

const handle = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try { await fn(req, res); } catch (error) {
    if (error instanceof AiEndpointError) return res.status(400).json({ ok: false, code: error.code, message: error.message });
    return next(error);
  }
};

const connectionSchema = z.object({
  name: z.string().trim().min(2).max(120),
  kind: z.enum(CONNECTION_KINDS).optional(),
  endpoint: z.string().trim().min(4).max(500),
  protocol: z.enum(['OPENAI_COMPATIBLE', 'OLLAMA', 'RM_GATEWAY']).optional(),
  model: z.string().trim().max(120).nullish(),
  apiKey: z.string().max(500).nullish(),
  settings: z.record(z.string(), z.unknown()).optional(),
});
const connectionPatch = connectionSchema.partial().extend({ clearKey: z.boolean().optional() });
const serverSchema = z.object({
  name: z.string().trim().min(2).max(120),
  role: z.enum(['GATEWAY', 'INFERENCE', 'QUEUE', 'DATABASE', 'OTHER']).optional(),
  host: z.string().trim().min(2).max(255),
  endpoint: z.string().trim().max(500).nullish(),
  notes: z.string().max(500).nullish(),
});
const knowledgeSchema = z.object({
  tenantId: z.string().uuid().nullish(),
  title: z.string().trim().min(2).max(200),
  category: z.enum(['GERAL', 'PRODUTO', 'PROCESSO', 'TECNICO', 'OPERACAO', 'TREINAMENTO', 'SEGURANCA']).optional(),
  content: z.string().trim().min(10).max(20_000),
  tags: z.array(z.string().trim().max(40)).max(20).optional(),
  active: z.boolean().optional(),
});

aiCoreRoutes.get('/overview', handle(async (_req, res) => { res.json(await coreOverview()); }));
aiCoreRoutes.get('/health', handle(async (_req, res) => { res.json(await coreHealth()); }));
aiCoreRoutes.get('/catalog', handle(async (_req, res) => {
  res.json({ templates: AGENT_TEMPLATES.map(template => ({ key: template.key, name: template.name, description: template.description, category: template.category, module: template.module, always: template.always, channel: template.channel, access: template.access, tools: template.tools })), tools: TOOL_CONTRACTS });
}));
aiCoreRoutes.get('/usage', handle(async (req, res) => { res.json(await costReport(Number(req.query.days ?? 7))); }));
aiCoreRoutes.get('/runs', handle(async (req, res) => {
  const query = z.object({ tenantId: z.string().optional(), agentKey: z.string().optional(), status: z.string().optional(), limit: z.coerce.number().int().min(1).max(200).optional() }).parse(req.query);
  res.json({ items: await listRuns(query) });
}));
aiCoreRoutes.get('/updates', handle(async (_req, res) => { res.json(await listUpdates()); }));
aiCoreRoutes.get('/tenants', handle(async (_req, res) => {
  res.json({ items: await prisma.tenant.findMany({ select: { id: true, name: true, slug: true }, orderBy: { name: 'asc' } }) });
}));

// ---- external connections ----
aiCoreRoutes.get('/connections', handle(async (_req, res) => { res.json({ items: await listConnections() }); }));
aiCoreRoutes.post('/connections', handle(async (req, res) => {
  const body = connectionSchema.parse(req.body);
  res.status(201).json({ ok: true, connection: await createConnection(body, req.auth!.userId) });
}));
aiCoreRoutes.patch('/connections/:id', handle(async (req, res) => {
  const body = connectionPatch.parse(req.body);
  const connection = await updateConnection(req.params.id, body, req.auth!.userId);
  if (!connection) return res.status(404).json({ ok: false, message: 'Conexão não encontrada.' });
  res.json({ ok: true, connection });
}));
aiCoreRoutes.delete('/connections/:id', handle(async (req, res) => {
  const removed = await deleteConnection(req.params.id, req.auth!.userId);
  if (!removed) return res.status(404).json({ ok: false, message: 'Conexão não encontrada.' });
  res.json({ ok: true });
}));
aiCoreRoutes.post('/connections/:id/test', handle(async (req, res) => {
  const result = await testConnection(req.params.id, req.auth!.userId);
  if (!result) return res.status(404).json({ ok: false, message: 'Conexão não encontrada.' });
  res.status(result.ok ? 200 : 502).json({ ok: result.ok, probe: { status: result.probe.status, latencyMs: result.probe.latencyMs, models: result.probe.models, version: result.probe.version, detail: result.probe.detail }, connection: await getConnection(req.params.id) });
}));
aiCoreRoutes.post('/connections/:id/state', handle(async (req, res) => {
  const body = z.object({ action: z.enum(['connect', 'disconnect', 'suspend', 'reactivate']) }).parse(req.body);
  const result = await setConnectionState(req.params.id, body.action, req.auth!.userId);
  if (!result) return res.status(404).json({ ok: false, message: 'Conexão não encontrada.' });
  res.json({ ok: true, result });
}));
aiCoreRoutes.get('/connections/:id/events', handle(async (req, res) => {
  const connection = await getConnection(req.params.id);
  if (!connection) return res.status(404).json({ ok: false, message: 'Conexão não encontrada.' });
  res.json({ items: await connectionEvents(req.params.id, Number(req.query.limit ?? 50)) });
}));

// ---- servers ----
aiCoreRoutes.get('/servers', handle(async (_req, res) => { res.json({ items: await prisma.aiCoreServer.findMany({ orderBy: { createdAt: 'asc' } }) }); }));
aiCoreRoutes.post('/servers', handle(async (req, res) => {
  const body = serverSchema.parse(req.body);
  if (body.endpoint) normalizeAiEndpoint(body.endpoint);
  const server = await prisma.aiCoreServer.create({ data: { name: body.name, role: body.role ?? 'GATEWAY', host: body.host, endpoint: body.endpoint ?? null, notes: body.notes ?? null, createdById: req.auth!.userId, updatedById: req.auth!.userId } });
  await prisma.auditLog.create({ data: { actorUserId: req.auth!.userId, action: 'AI_CORE_SERVER_CREATED', entityType: 'AiCoreServer', entityId: server.id, metadata: { role: server.role, host: server.host } } });
  res.status(201).json({ ok: true, server });
}));
aiCoreRoutes.patch('/servers/:id', handle(async (req, res) => {
  const body = serverSchema.partial().parse(req.body);
  const existing = await prisma.aiCoreServer.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ ok: false, message: 'Servidor não encontrado.' });
  if (body.endpoint) normalizeAiEndpoint(body.endpoint);
  const server = await prisma.aiCoreServer.update({ where: { id: existing.id }, data: { ...body, updatedById: req.auth!.userId } });
  res.json({ ok: true, server });
}));
aiCoreRoutes.delete('/servers/:id', handle(async (req, res) => {
  const removed = await prisma.aiCoreServer.deleteMany({ where: { id: req.params.id } });
  if (!removed.count) return res.status(404).json({ ok: false, message: 'Servidor não encontrado.' });
  await prisma.auditLog.create({ data: { actorUserId: req.auth!.userId, action: 'AI_CORE_SERVER_DELETED', entityType: 'AiCoreServer', entityId: req.params.id } });
  res.json({ ok: true });
}));
aiCoreRoutes.post('/servers/:id/check', handle(async (req, res) => {
  const server = await prisma.aiCoreServer.findUnique({ where: { id: req.params.id } });
  if (!server) return res.status(404).json({ ok: false, message: 'Servidor não encontrado.' });
  if (!server.endpoint) {
    const updated = await prisma.aiCoreServer.update({ where: { id: server.id }, data: { status: 'UNKNOWN', updatedById: req.auth!.userId } });
    return res.status(400).json({ ok: false, message: 'Cadastre um endpoint para verificar a disponibilidade.', server: updated });
  }
  const probe = await probeAiEndpoint({ endpoint: server.endpoint, protocol: 'RM_GATEWAY', timeoutMs: 6_000 });
  const serverCheck: Prisma.AiCoreServerUpdateInput = probe.ok
    ? { status: 'ONLINE', lastSeenAt: new Date(), version: probe.version ?? server.version, health: { ok: true, latencyMs: probe.latencyMs, checkedAt: new Date().toISOString() } }
    : { status: 'OFFLINE', health: { ok: false, detail: probe.detail, checkedAt: new Date().toISOString() } };
  const updated = await prisma.aiCoreServer.update({ where: { id: server.id }, data: { ...serverCheck, updatedById: req.auth!.userId } });
  res.status(probe.ok ? 200 : 502).json({ ok: probe.ok, server: updated, detail: probe.detail, latencyMs: probe.latencyMs });
}));

// ---- agents ----
aiCoreRoutes.get('/agents', handle(async (req, res) => {
  const query = z.object({ tenantId: z.string().optional(), status: z.string().optional(), module: z.string().optional() }).parse(req.query);
  const where: Record<string, unknown> = {};
  if (query.tenantId) where.tenantId = query.tenantId;
  if (query.status) where.status = query.status;
  if (query.module) where.module = query.module;
  const rows = await prisma.aiCoreAgent.findMany({ where, orderBy: [{ tenantId: 'asc' }, { key: 'asc' }], take: 500, include: { tenant: { select: { name: true } }, connection: { select: { id: true, name: true, status: true } }, _count: { select: { runs: true, memories: true, versions: true } } } });
  res.json({ items: rows.map(row => ({ id: row.id, tenantId: row.tenantId, tenantName: row.tenant.name, key: row.key, name: row.name, category: row.category, module: row.module, channel: row.channel, status: row.status, version: row.version, systemPrompt: row.systemPrompt, model: row.model, tools: row.tools, permissions: row.permissions, config: row.config, connection: row.connection, homologatedAt: row.homologatedAt, lastRunAt: row.lastRunAt, lastError: row.lastError, updatedAt: row.updatedAt, counts: row._count })) });
}));
aiCoreRoutes.patch('/agents/:id', handle(async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2).max(120).optional(),
    status: z.enum(['PROVISIONED', 'RUNNING', 'PAUSED', 'SUSPENDED', 'ERROR']).optional(),
    systemPrompt: z.string().max(8_000).nullish(),
    model: z.string().trim().max(120).nullish(),
    tools: z.array(z.string().max(80)).max(30).optional(),
    permissions: z.array(z.string().max(120)).max(30).optional(),
    connectionId: z.string().uuid().nullish(),
    config: z.record(z.string(), z.unknown()).optional(),
  }).parse(req.body);
  const existing = await prisma.aiCoreAgent.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ ok: false, message: 'Agente não encontrado.' });
  if (body.connectionId) {
    const connection = await prisma.aiCoreConnection.findUnique({ where: { id: body.connectionId }, select: { id: true } });
    if (!connection) return res.status(400).json({ ok: false, message: 'Conexão selecionada não existe.' });
  }
  if (body.tools) {
    const unknownTool = body.tools.find(name => !TOOL_CONTRACTS.some(tool => tool.name === name));
    if (unknownTool) return res.status(400).json({ ok: false, message: `Ferramenta não registrada: ${unknownTool}.` });
  }
  const agent = await prisma.$transaction(async tx => {
    const updated = await tx.aiCoreAgent.update({ where: { id: existing.id }, data: body as object });
    if (body.systemPrompt !== undefined || body.model !== undefined || body.tools !== undefined || body.permissions !== undefined || body.status !== undefined) {
      await tx.auditLog.create({ data: { tenantId: existing.tenantId, actorUserId: req.auth!.userId, action: 'AI_CORE_AGENT_UPDATED', entityType: 'AiCoreAgent', entityId: existing.id, metadata: { fields: Object.keys(body) } } });
    }
    return updated;
  });
  res.json({ ok: true, agent });
}));
aiCoreRoutes.post('/agents/:id/test', handle(async (req, res) => {
  const body = z.object({ question: z.string().trim().min(2).max(2_000).optional(), useModel: z.boolean().optional() }).parse(req.body ?? {});
  const agent = await prisma.aiCoreAgent.findUnique({ where: { id: req.params.id } });
  if (!agent) return res.status(404).json({ ok: false, message: 'Agente não encontrado.' });
  const result = await askAgent({ tenantId: agent.tenantId, userId: req.auth!.userId, agentKey: agent.key, operation: 'test', question: body.question ?? `Explique em uma frase o que você faz como ${agent.name}.`, useModel: body.useModel });
  res.json({ ok: result.ok, result });
}));
aiCoreRoutes.get('/agents/:id/logs', handle(async (req, res) => {
  const agent = await prisma.aiCoreAgent.findUnique({ where: { id: req.params.id }, select: { tenantId: true, key: true } });
  if (!agent) return res.status(404).json({ ok: false, message: 'Agente não encontrado.' });
  res.json({ items: await listRuns({ tenantId: agent.tenantId, agentKey: agent.key, limit: Number(req.query.limit ?? 30) }) });
}));
aiCoreRoutes.get('/agents/:id/memory', handle(async (req, res) => {
  const agent = await prisma.aiCoreAgent.findUnique({ where: { id: req.params.id }, select: { tenantId: true } });
  if (!agent) return res.status(404).json({ ok: false, message: 'Agente não encontrado.' });
  res.json({ items: await listMemories(agent.tenantId, req.params.id) });
}));
aiCoreRoutes.post('/agents/:id/memory', handle(async (req, res) => {
  const agent = await prisma.aiCoreAgent.findUnique({ where: { id: req.params.id }, select: { tenantId: true } });
  if (!agent) return res.status(404).json({ ok: false, message: 'Agente não encontrado.' });
  const body = z.object({ scope: z.enum(['CONTEXT', 'PREFERENCE', 'LEARNING', 'FEEDBACK', 'RUN']).optional(), key: z.string().trim().min(1).max(120), content: z.string().trim().min(1).max(4_000), weight: z.number().int().min(0).max(10).optional() }).parse(req.body);
  const memory = await upsertMemory({ tenantId: agent.tenantId, agentId: req.params.id, ...body });
  res.status(201).json({ ok: true, memory });
}));
aiCoreRoutes.delete('/agents/:id/memory/:memoryId', handle(async (req, res) => {
  const agent = await prisma.aiCoreAgent.findUnique({ where: { id: req.params.id }, select: { tenantId: true } });
  if (!agent) return res.status(404).json({ ok: false, message: 'Agente não encontrado.' });
  const removed = await deleteMemory(agent.tenantId, req.params.id, req.params.memoryId);
  if (!removed) return res.status(404).json({ ok: false, message: 'Memória não encontrada.' });
  res.json({ ok: true });
}));

// ---- versions: candidate -> homologate -> publish / rollback ----
aiCoreRoutes.get('/agents/:id/versions', handle(async (req, res) => {
  const items = await prisma.aiCoreAgentVersion.findMany({ where: { agentId: req.params.id }, orderBy: { version: 'desc' } });
  res.json({ items });
}));
aiCoreRoutes.post('/agents/:id/versions', handle(async (req, res) => {
  const body = z.object({
    summary: z.string().trim().min(2).max(300),
    changeType: z.enum(['PROMPT', 'TOOLS', 'PERMISSIONS', 'MODEL', 'CONFIG']).optional(),
    systemPrompt: z.string().max(8_000).nullish(),
    model: z.string().trim().max(120).nullish(),
    tools: z.array(z.string().max(80)).max(30).optional(),
    permissions: z.array(z.string().max(120)).max(30).optional(),
    config: z.record(z.string(), z.unknown()).optional(),
  }).parse(req.body);
  const agent = await prisma.aiCoreAgent.findUnique({ where: { id: req.params.id } });
  if (!agent) return res.status(404).json({ ok: false, message: 'Agente não encontrado.' });
  if (body.tools) {
    const unknownTool = body.tools.find(name => !TOOL_CONTRACTS.some(tool => tool.name === name));
    if (unknownTool) return res.status(400).json({ ok: false, message: `Ferramenta não registrada: ${unknownTool}.` });
  }
  const last = await prisma.aiCoreAgentVersion.findFirst({ where: { agentId: agent.id }, orderBy: { version: 'desc' }, select: { version: true } });
  const version = (last?.version ?? agent.version) + 1;
  const created = await prisma.aiCoreAgentVersion.create({
    data: {
      agentId: agent.id, version, changeType: body.changeType ?? 'PROMPT', status: 'CANDIDATE', summary: body.summary,
      systemPrompt: body.systemPrompt === undefined ? agent.systemPrompt : body.systemPrompt, model: body.model === undefined ? agent.model : body.model,
      tools: (body.tools ?? (Array.isArray(agent.tools) ? agent.tools : [])) as Prisma.InputJsonValue,
      permissions: (body.permissions ?? (Array.isArray(agent.permissions) ? agent.permissions : [])) as Prisma.InputJsonValue,
      config: (body.config ?? (typeof agent.config === 'object' && agent.config ? agent.config : {})) as Prisma.InputJsonValue, createdById: req.auth!.userId,
    },
  });
  await prisma.auditLog.create({ data: { tenantId: agent.tenantId, actorUserId: req.auth!.userId, action: 'AI_CORE_AGENT_VERSION_CREATED', entityType: 'AiCoreAgentVersion', entityId: created.id, metadata: { agentId: agent.id, version } } });
  res.status(201).json({ ok: true, version: created });
}));
aiCoreRoutes.post('/versions/:id/homologate', handle(async (req, res) => {
  const version = await prisma.aiCoreAgentVersion.findUnique({ where: { id: req.params.id } });
  if (!version) return res.status(404).json({ ok: false, message: 'Versão não encontrada.' });
  if (version.status !== 'CANDIDATE') return res.status(409).json({ ok: false, message: 'Somente versões candidatas podem ser homologadas.' });
  const updated = await prisma.aiCoreAgentVersion.update({ where: { id: version.id }, data: { status: 'HOMOLOGATED', homologatedAt: new Date() } });
  await prisma.auditLog.create({ data: { actorUserId: req.auth!.userId, action: 'AI_CORE_AGENT_VERSION_HOMOLOGATED', entityType: 'AiCoreAgentVersion', entityId: version.id, metadata: { agentId: version.agentId, version: version.version } } });
  res.json({ ok: true, version: updated });
}));
aiCoreRoutes.post('/versions/:id/publish', handle(async (req, res) => {
  const version = await prisma.aiCoreAgentVersion.findUnique({ where: { id: req.params.id }, include: { agent: true } });
  if (!version) return res.status(404).json({ ok: false, message: 'Versão não encontrada.' });
  if (version.status !== 'HOMOLOGATED') return res.status(409).json({ ok: false, message: 'Homologue a versão antes de publicar.' });
  if (Array.isArray(version.tools)) {
    const unknownTool = version.tools.find(name => typeof name !== 'string' || !TOOL_CONTRACTS.some(tool => tool.name === name));
    if (unknownTool) return res.status(400).json({ ok: false, message: `Ferramenta não registrada: ${String(unknownTool)}.` });
  }
  const now = new Date();
  const result = await prisma.$transaction(async tx => {
    await tx.aiCoreAgentVersion.updateMany({ where: { agentId: version.agentId, status: 'PUBLISHED' }, data: { status: 'SUPERSEDED' } });
    const published = await tx.aiCoreAgentVersion.update({ where: { id: version.id }, data: { status: 'PUBLISHED', publishedAt: now } });
    const agent = await tx.aiCoreAgent.update({
      where: { id: version.agentId },
      data: {
        version: version.version, systemPrompt: version.systemPrompt, model: version.model,
        tools: version.tools as Prisma.InputJsonValue, permissions: version.permissions as Prisma.InputJsonValue, config: version.config as Prisma.InputJsonValue,
        homologatedAt: now, status: version.agent.status === 'SUSPENDED' || version.agent.status === 'PAUSED' ? version.agent.status : 'PROVISIONED', lastError: null,
      },
    });
    await tx.auditLog.create({ data: { tenantId: agent.tenantId, actorUserId: req.auth!.userId, action: 'AI_CORE_AGENT_VERSION_PUBLISHED', entityType: 'AiCoreAgentVersion', entityId: version.id, metadata: { agentId: agent.id, version: version.version } } });
    return { agent, version: published };
  });
  res.json({ ok: true, ...result });
}));
aiCoreRoutes.post('/versions/:id/rollback', handle(async (req, res) => {
  const target = await prisma.aiCoreAgentVersion.findUnique({ where: { id: req.params.id }, include: { agent: true } });
  if (!target) return res.status(404).json({ ok: false, message: 'Versão não encontrada.' });
  if (target.agent.version !== target.version) return res.status(409).json({ ok: false, message: 'Somente a versão publicada atual pode ser revertida.' });
  const previous = await prisma.aiCoreAgentVersion.findFirst({ where: { agentId: target.agentId, version: { lt: target.version }, status: { in: ['SUPERSEDED', 'PUBLISHED'] } }, orderBy: { version: 'desc' } });
  if (!previous) return res.status(409).json({ ok: false, message: 'Não há versão anterior publicada para restaurar.' });
  const now = new Date();
  const result = await prisma.$transaction(async tx => {
    await tx.aiCoreAgentVersion.update({ where: { id: target.id }, data: { status: 'ROLLED_BACK' } });
    await tx.aiCoreAgentVersion.update({ where: { id: previous.id }, data: { status: 'PUBLISHED', publishedAt: previous.publishedAt ?? now } });
    const agent = await tx.aiCoreAgent.update({
      where: { id: target.agentId },
      data: { version: previous.version, systemPrompt: previous.systemPrompt, model: previous.model, tools: previous.tools as Prisma.InputJsonValue, permissions: previous.permissions as Prisma.InputJsonValue, config: previous.config as Prisma.InputJsonValue, homologatedAt: now, lastError: null },
    });
    await tx.auditLog.create({ data: { tenantId: agent.tenantId, actorUserId: req.auth!.userId, action: 'AI_CORE_AGENT_VERSION_ROLLED_BACK', entityType: 'AiCoreAgentVersion', entityId: target.id, metadata: { agentId: agent.id, from: target.version, to: previous.version } } });
    return { agent, version: previous };
  });
  res.json({ ok: true, ...result });
}));

// ---- provisioning ----
aiCoreRoutes.post('/provision', handle(async (req, res) => {
  const body = z.object({ tenantId: z.string().uuid().optional() }).parse(req.body ?? {});
  await ensureCoreKnowledge(prisma);
  if (body.tenantId) {
    const tenant = await prisma.tenant.findUnique({ where: { id: body.tenantId }, select: { id: true } });
    if (!tenant) return res.status(404).json({ ok: false, message: 'Empresa não encontrada.' });
    const result = await provisionTenant({ tenantId: body.tenantId, actorUserId: req.auth!.userId, trigger: 'MANUAL' });
    return res.status(result.status === 'COMPLETED' ? 200 : 500).json({ ok: result.status === 'COMPLETED', result });
  }
  const summary = await provisionAllTenants(req.auth!.userId, 'MANUAL');
  res.json({ ok: summary.failed === 0, ...summary });
}));
aiCoreRoutes.get('/provisioning', handle(async (req, res) => {
  const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined;
  const items = await prisma.aiCoreProvisioning.findMany({ where: tenantId ? { tenantId } : {}, orderBy: { startedAt: 'desc' }, take: 50, include: { tenant: { select: { name: true } } } });
  res.json({ items: items.map(item => ({ id: item.id, tenantId: item.tenantId, tenantName: item.tenant.name, status: item.status, modules: item.modules, agents: item.agents, error: item.error, trigger: item.trigger, startedAt: item.startedAt, finishedAt: item.finishedAt })) });
}));

// ---- knowledge base ----
aiCoreRoutes.get('/knowledge', handle(async (req, res) => {
  const query = z.object({ tenantId: z.string().optional(), scope: z.enum(['all', 'global', 'tenant']).optional() }).parse(req.query);
  res.json({ items: await listKnowledge(prisma, query.tenantId ?? null, query.scope ?? 'all') });
}));
aiCoreRoutes.post('/knowledge', handle(async (req, res) => {
  const body = knowledgeSchema.parse(req.body);
  if (body.tenantId) {
    const tenant = await prisma.tenant.findUnique({ where: { id: body.tenantId }, select: { id: true } });
    if (!tenant) return res.status(404).json({ ok: false, message: 'Empresa não encontrada.' });
  }
  const row = await prisma.aiCoreKnowledge.create({ data: { tenantId: body.tenantId ?? null, title: body.title, category: body.category ?? 'GERAL', content: body.content, tags: body.tags ?? [], active: body.active ?? true, createdById: req.auth!.userId } });
  await prisma.auditLog.create({ data: { tenantId: row.tenantId, actorUserId: req.auth!.userId, action: 'AI_CORE_KNOWLEDGE_CREATED', entityType: 'AiCoreKnowledge', entityId: row.id, metadata: { scope: row.tenantId ? 'tenant' : 'global', category: row.category } } });
  res.status(201).json({ ok: true, item: row });
}));
aiCoreRoutes.patch('/knowledge/:id', handle(async (req, res) => {
  const body = knowledgeSchema.partial().omit({ tenantId: true }).parse(req.body);
  const existing = await prisma.aiCoreKnowledge.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ ok: false, message: 'Conteúdo não encontrado.' });
  const data: Record<string, unknown> = { ...body };
  if (Object.keys(body).length) data.version = existing.version + 1;
  const row = await prisma.aiCoreKnowledge.update({ where: { id: existing.id }, data });
  res.json({ ok: true, item: row });
}));
aiCoreRoutes.delete('/knowledge/:id', handle(async (req, res) => {
  const existing = await prisma.aiCoreKnowledge.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ ok: false, message: 'Conteúdo não encontrado.' });
  await prisma.aiCoreKnowledge.delete({ where: { id: existing.id } });
  await prisma.auditLog.create({ data: { tenantId: existing.tenantId, actorUserId: req.auth!.userId, action: 'AI_CORE_KNOWLEDGE_DELETED', entityType: 'AiCoreKnowledge', entityId: existing.id } });
  res.json({ ok: true });
}));

export default aiCoreRoutes;
