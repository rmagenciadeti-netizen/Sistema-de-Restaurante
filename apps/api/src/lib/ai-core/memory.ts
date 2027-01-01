import type { PrismaClient, Prisma } from '@prisma/client';
import { prisma } from '../prisma';

type Db = PrismaClient | Prisma.TransactionClient;

export const MEMORY_SCOPES = ['CONTEXT', 'PREFERENCE', 'LEARNING', 'FEEDBACK', 'RUN'] as const;
export type MemoryScope = typeof MEMORY_SCOPES[number];

export function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function queryTokens(query: string): string[] {
  return [...new Set(normalizeText(query).split(/[^a-z0-9]+/).filter(token => token.length >= 3))];
}

export type KnowledgeInput = { title: string; content: string; category?: string; tags?: string[] };

// Deterministic relevance score: title match counts more than tags, which count more than body terms.
// Ties are broken by shorter content so concise entries win.
export function scoreKnowledge(query: string, entry: KnowledgeInput): number {
  const tokens = queryTokens(query);
  if (!tokens.length) return 0;
  const title = normalizeText(entry.title);
  const content = normalizeText(entry.content);
  const tags = (entry.tags ?? []).map(normalizeText).join(' ');
  let score = 0;
  for (const token of tokens) {
    if (title.includes(token)) score += 6;
    if (tags.includes(token)) score += 3;
    const occurrences = content.split(token).length - 1;
    if (occurrences > 0) score += Math.min(4, occurrences);
  }
  return score;
}

export async function searchKnowledge(db: Db, tenantId: string | null, query: string, limit = 3) {
  const rows = await db.aiCoreKnowledge.findMany({
    where: { active: true, OR: [{ tenantId: null }, ...(tenantId ? [{ tenantId }] : [])] },
    orderBy: { updatedAt: 'desc' }, take: 400,
  });
  const scored = rows
    .map(row => ({ row, score: scoreKnowledge(query, { title: row.title, content: row.content, tags: Array.isArray(row.tags) ? row.tags.filter((tag): tag is string => typeof tag === 'string') : [] }) }))
    .filter(item => item.score > 0)
    .map(item => ({ ...item, score: item.score + (item.row.tenantId ? 1 : 0) }))
    .sort((a, b) => b.score - a.score || a.row.content.length - b.row.content.length)
    .slice(0, Math.min(10, Math.max(1, limit)));
  return scored.map(item => ({
    id: item.row.id, tenantId: item.row.tenantId, title: item.row.title, category: item.row.category, content: item.row.content,
    tags: Array.isArray(item.row.tags) ? item.row.tags.filter((tag): tag is string => typeof tag === 'string') : [], version: item.row.version, score: item.score,
  }));
}

export async function listMemories(tenantId: string, agentId: string, limit = 50) {
  const rows = await prisma.aiCoreAgentMemory.findMany({ where: { tenantId, agentId }, orderBy: [{ weight: 'desc' }, { updatedAt: 'desc' }], take: Math.min(200, Math.max(1, limit)) });
  return rows.map(row => ({ id: row.id, scope: row.scope, key: row.key, content: row.content, weight: row.weight, createdAt: row.createdAt, updatedAt: row.updatedAt }));
}

export async function upsertMemory(input: { tenantId: string; agentId: string; scope?: MemoryScope; key: string; content: string; weight?: number }) {
  const scope = input.scope && MEMORY_SCOPES.includes(input.scope) ? input.scope : 'CONTEXT';
  const data = { content: input.content.trim().slice(0, 4_000), weight: Math.max(0, Math.min(10, Math.trunc(input.weight ?? 1))) };
  return prisma.aiCoreAgentMemory.upsert({
    where: { agentId_scope_key: { agentId: input.agentId, scope, key: input.key.trim().slice(0, 120) } },
    create: { tenantId: input.tenantId, agentId: input.agentId, scope, key: input.key.trim().slice(0, 120), ...data },
    update: data,
  });
}

export async function deleteMemory(tenantId: string, agentId: string, id: string) {
  const removed = await prisma.aiCoreAgentMemory.deleteMany({ where: { id, tenantId, agentId } });
  return removed.count > 0;
}

export async function listKnowledge(db: Db, tenantId: string | null, scope: 'all' | 'global' | 'tenant' = 'all') {
  const where: Prisma.AiCoreKnowledgeWhereInput = scope === 'global' ? { tenantId: null } : scope === 'tenant' ? { tenantId: tenantId ?? '__none__' } : { OR: [{ tenantId: null }, ...(tenantId ? [{ tenantId }] : [])] };
  const rows = await db.aiCoreKnowledge.findMany({ where, orderBy: [{ category: 'asc' }, { title: 'asc' }], take: 500 });
  return rows.map(row => ({ id: row.id, tenantId: row.tenantId, scope: row.tenantId ? 'tenant' : 'global', title: row.title, category: row.category, content: row.content, tags: row.tags, version: row.version, active: row.active, createdAt: row.createdAt, updatedAt: row.updatedAt }));
}
