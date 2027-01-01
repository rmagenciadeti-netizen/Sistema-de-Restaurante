import type { PrismaClient, Prisma } from '@prisma/client';
import { effectiveModules, globallyBlockedModules, MODULE_KEYS } from '../licensing';
import { prisma } from '../prisma';
import { AGENT_TEMPLATES, AGENT_TEMPLATE_BY_KEY, CORE_KNOWLEDGE, templatesForModules } from './catalog';

type Db = PrismaClient | Prisma.TransactionClient;

// Effective modules of one company using the same rule as the API module guard: no license row means
// unrestricted; otherwise only granted, unblocked and inside the validity window.
export async function tenantActiveModules(db: Db, tenantId: string, now = new Date()): Promise<string[]> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { license: { select: { status: true } }, modules: { select: { moduleKey: true, blocked: true, startsAt: true, endsAt: true } } },
  });
  if (!tenant) return [];
  if (!tenant.license) return [...MODULE_KEYS];
  const blocked = await globallyBlockedModules(async () => (await db.saaSModule.findMany({ where: { blocked: true }, select: { key: true } })).map(item => item.key), now.getTime());
  return effectiveModules(tenant.modules, blocked, now);
}

// Idempotent seed of the platform knowledge the teacher agent explains from (global rows, tenantId null).
export async function ensureCoreKnowledge(db: Db): Promise<number> {
  const existing = await db.aiCoreKnowledge.count({ where: { tenantId: null } });
  if (existing > 0) return 0;
  await db.aiCoreKnowledge.createMany({ data: CORE_KNOWLEDGE.map(entry => ({ title: entry.title, category: entry.category, content: entry.content, tags: entry.tags })) });
  return CORE_KNOWLEDGE.length;
}

export type ProvisionResult = { tenantId: string; status: 'COMPLETED' | 'FAILED'; created: string[]; existing: string[]; suspended: string[]; modules: string[]; error?: string };

// Legacy companies with neither a licence nor explicit module rows are unrestricted by the module guard;
// their agents are created on first use instead of every legacy tenant receiving the whole catalogue.
export async function hasExplicitModules(db: Db, tenantId: string): Promise<boolean> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { _count: { select: { modules: true } }, license: { select: { tenantId: true } } } });
  return Boolean(tenant?.license || (tenant?._count.modules ?? 0) > 0);
}

export function templatesForTenantModules(modules: readonly string[]) {
  return templatesForModules(modules);
}

// Creates the agents the company's active modules call for, without touching an agent the master has
// already edited or suspended. Each new agent starts with a published version 1 so rollback always has a base.
export async function provisionTenant(input: { tenantId: string; actorUserId?: string | null; trigger?: string }): Promise<ProvisionResult> {
  const started = await prisma.aiCoreProvisioning.create({ data: { tenantId: input.tenantId, status: 'RUNNING', trigger: input.trigger ?? 'MANUAL' } });
  try {
    await ensureCoreKnowledge(prisma);
    const explicit = await hasExplicitModules(prisma, input.tenantId);
    const modules = await tenantActiveModules(prisma, input.tenantId);
    const templates = explicit ? templatesForTenantModules(modules) : templatesForTenantModules([]);
    const created: string[] = []; const existing: string[] = []; const suspended: string[] = [];
    const activeKeys = new Set(templates.map(template => template.key));
    const currentAgents = await prisma.aiCoreAgent.findMany({ where: { tenantId: input.tenantId }, select: { id: true, key: true, status: true } });
    for (const current of currentAgents) {
      if (activeKeys.has(current.key)) continue;
      const template = AGENT_TEMPLATE_BY_KEY.get(current.key);
      if (!template || template.always) { existing.push(current.key); continue; }
      if (current.status !== 'SUSPENDED') {
        await prisma.aiCoreAgent.update({ where: { id: current.id }, data: { status: 'SUSPENDED' } });
        suspended.push(current.key);
      } else existing.push(current.key);
    }
    for (const template of templates) {
      const current = await prisma.aiCoreAgent.findUnique({ where: { tenantId_key: { tenantId: input.tenantId, key: template.key } }, select: { id: true } });
      if (current) {
        existing.push(template.key);
        await prisma.aiCoreAgent.update({ where: { id: current.id }, data: { name: template.name, module: template.module } });
        continue;
      }
      await prisma.aiCoreAgent.create({
        data: {
          tenantId: input.tenantId, key: template.key, name: template.name, category: template.category, module: template.module, channel: template.channel,
          status: 'PROVISIONED', version: 1, systemPrompt: template.systemPrompt, tools: template.tools, permissions: template.access,
          homologatedAt: new Date(),
          versions: { create: { version: 1, changeType: 'PROVISION', systemPrompt: template.systemPrompt, tools: template.tools, permissions: template.access, status: 'PUBLISHED', summary: 'Versão inicial do provisionamento automático', createdById: input.actorUserId ?? null, homologatedAt: new Date(), publishedAt: new Date() } },
        },
      });
      created.push(template.key);
    }
    await prisma.aiCoreProvisioning.update({ where: { id: started.id }, data: { status: 'COMPLETED', modules, agents: { created, existing, suspended }, finishedAt: new Date() } });
    await prisma.auditLog.create({ data: { tenantId: input.tenantId, actorUserId: input.actorUserId ?? null, action: 'AI_CORE_AGENTS_PROVISIONED', entityType: 'Tenant', entityId: input.tenantId, metadata: { trigger: input.trigger ?? 'MANUAL', created, existing, suspended, modules } } });
    return { tenantId: input.tenantId, status: 'COMPLETED', created, existing, suspended, modules };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha ao provisionar agentes.';
    await prisma.aiCoreProvisioning.update({ where: { id: started.id }, data: { status: 'FAILED', error: message.slice(0, 500), finishedAt: new Date() } });
    return { tenantId: input.tenantId, status: 'FAILED', created: [], existing: [], suspended: [], modules: [], error: message };
  }
}

export async function provisionAllTenants(actorUserId?: string | null, trigger = 'MANUAL') {
  const tenants = await prisma.tenant.findMany({ select: { id: true }, orderBy: { createdAt: 'asc' } });
  const results: ProvisionResult[] = [];
  for (const tenant of tenants) results.push(await provisionTenant({ tenantId: tenant.id, actorUserId, trigger }));
  return { tenants: results.length, completed: results.filter(item => item.status === 'COMPLETED').length, failed: results.filter(item => item.status === 'FAILED').length, results };
}

// Reuses the provisioned agent or creates the single template when the company has the module.
export async function ensureAgent(tenantId: string, key: string) {
  const existing = await prisma.aiCoreAgent.findUnique({ where: { tenantId_key: { tenantId, key } } });
  if (existing) {
    const module = AGENT_TEMPLATE_BY_KEY.get(key)?.module ?? existing.module;
    if (module && !(await tenantActiveModules(prisma, tenantId)).includes(module)) return null;
    return existing;
  }
  const template = AGENT_TEMPLATE_BY_KEY.get(key);
  if (!template) return null;
  if (template.module) {
    const modules = await tenantActiveModules(prisma, tenantId);
    if (!modules.includes(template.module)) return null;
  }
  const created = await prisma.aiCoreAgent.create({
    data: {
      tenantId, key: template.key, name: template.name, category: template.category, module: template.module, channel: template.channel,
      status: 'PROVISIONED', version: 1, systemPrompt: template.systemPrompt, tools: template.tools, permissions: template.access, homologatedAt: new Date(),
      versions: { create: { version: 1, changeType: 'PROVISION', systemPrompt: template.systemPrompt, tools: template.tools, permissions: template.access, status: 'PUBLISHED', summary: 'Versão inicial do provisionamento automático', publishedAt: new Date(), homologatedAt: new Date() } },
    },
  });
  return created;
}

export { AGENT_TEMPLATES };
