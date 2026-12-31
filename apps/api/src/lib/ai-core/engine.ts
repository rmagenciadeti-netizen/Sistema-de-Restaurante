import { currentAiProvider } from '../ai-provider';
import { prisma } from '../prisma';
import { loadSettings } from '../settings';
import { callModel } from './gateway-bridge';
import { ensureAgent } from './provisioning';
import { searchKnowledge } from './memory';
import { AGENT_TEMPLATE_BY_KEY, TOOL_CONTRACT_BY_NAME } from './catalog';

// Runtime of the RM AI Core: builds the isolated context of one company + agent, retrieves knowledge and
// memory, calls the RM model when available and falls back to a deterministic knowledge answer. Every run
// is recorded (AiCoreAgentRun) so the admin console can audit execution, failures and latency.
export type AskInput = {
  tenantId: string;
  userId?: string | null;
  unitId?: string | null;
  agentKey: string;
  operation: string;
  question: string;
  useModel?: boolean;
};

export type TeacherReference = { id: string; title: string; category: string };

export type AskResult = {
  ok: boolean;
  code?: string;
  agentKey: string;
  operation: string;
  source: 'model' | 'knowledge' | 'none';
  answer: string;
  summary: string;
  references: TeacherReference[];
  model: string | null;
  latencyMs: number;
  runId: string | null;
  reason?: string;
};

export function allowedToolsForAgent(tools: unknown): string[] {
  if (!Array.isArray(tools)) return [];
  return tools.filter((name): name is string => typeof name === 'string' && TOOL_CONTRACT_BY_NAME.has(name));
}

export function splitSteps(text: string): string[] {
  return text.split(/\n+/).map(line => line.replace(/^[-*\d.)\s]+/, '').trim()).filter(line => line.length > 0).slice(0, 8);
}

export function summarizeAnswer(text: string, max = 240): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

// Deterministic answer built only from retrieved knowledge (no model call). Never invents content.
export function deterministicTeacherAnswer(question: string, knowledge: Array<{ title: string; content: string }>): string {
  if (!knowledge.length) {
    return 'Não encontrei este assunto na base de conhecimento do RM. Tente perguntar sobre um módulo (PDV, pedidos, estoque, financeiro, WhatsApp, delivery, fiscal ou permissões) ou peça ao administrador para cadastrar o tema na base do RM.';
  }
  const parts = knowledge.map((entry, index) => `${index + 1}. ${entry.title}: ${entry.content}`);
  return `Com base na base de conhecimento do RM sobre "${question.trim()}":\n${parts.join('\n')}\nSe quiser, peça um exemplo prático do passo a passo.`;
}

async function recordRun(input: { tenantId: string; agentId: string | null; agentKey: string; operation: string; status: string; question: string; answer?: string; provider?: string | null; model?: string | null; inputTokens?: number | null; outputTokens?: number | null; latencyMs: number; error?: string | null; userId?: string | null; toolsUsed?: string[] }) {
  const run = await prisma.aiCoreAgentRun.create({
    data: {
      tenantId: input.tenantId, agentId: input.agentId, agentKey: input.agentKey, operation: input.operation, status: input.status,
      question: input.question.slice(0, 2_000), answer: input.answer?.slice(0, 8_000) ?? null, toolsUsed: input.toolsUsed ?? [],
      provider: input.provider ?? null, model: input.model ?? null, inputTokens: input.inputTokens ?? null, outputTokens: input.outputTokens ?? null,
      latencyMs: input.latencyMs, error: input.error?.slice(0, 500) ?? null, userId: input.userId ?? null,
    },
  });
  if (input.agentId) {
    await prisma.aiCoreAgent.update({
      where: { id: input.agentId },
      data: { lastRunAt: new Date(), lastError: input.status === 'SUCCESS' ? null : (input.error ?? 'Falha na execução').slice(0, 500) },
    }).catch(() => undefined);
  }
  return run.id;
}

export async function askAgent(input: AskInput): Promise<AskResult> {
  const started = Date.now();
  const agent = await ensureAgent(input.tenantId, input.agentKey);
  if (!agent) {
    return { ok: false, code: 'AGENT_NOT_AVAILABLE', agentKey: input.agentKey, operation: input.operation, source: 'none', answer: '', summary: '', references: [], model: null, latencyMs: 0, runId: null, reason: 'Agente não provisionado para esta empresa.' };
  }
  if (agent.status === 'SUSPENDED' || agent.status === 'PAUSED') {
    const runId = await recordRun({ tenantId: input.tenantId, agentId: agent.id, agentKey: agent.key, operation: input.operation, status: 'DENIED', question: input.question, latencyMs: Date.now() - started, error: `Agente ${agent.status.toLowerCase()}.`, userId: input.userId });
    return { ok: false, code: 'AGENT_UNAVAILABLE', agentKey: agent.key, operation: input.operation, source: 'none', answer: '', summary: '', references: [], model: null, latencyMs: Date.now() - started, runId, reason: 'Este agente está pausado no RM AI Core.' };
  }
  const knowledge = await searchKnowledge(prisma, input.tenantId, input.question, 3);
  const memories = await prisma.aiCoreAgentMemory.findMany({ where: { tenantId: input.tenantId, agentId: agent.id }, orderBy: [{ weight: 'desc' }, { updatedAt: 'desc' }], take: 6 });
  const references: TeacherReference[] = knowledge.map(item => ({ id: item.id, title: item.title, category: item.category }));
  const contextBlock = [`Empresa (tenantId): ${input.tenantId}`];
  if (memories.length) contextBlock.push(`Memórias do agente:\n${memories.map(memory => `- [${memory.scope}] ${memory.key}: ${memory.content}`).join('\n')}`);
  if (knowledge.length) contextBlock.push(`Base de conhecimento do RM:\n${knowledge.map(item => `- ${item.title}: ${item.content}`).join('\n')}`);
  const system = `${agent.systemPrompt ?? AGENT_TEMPLATE_BY_KEY.get(agent.key)?.systemPrompt ?? 'Você é um agente do RM Restaurant.'}\n\n${contextBlock.join('\n\n')}\n\nFerramentas declaradas (somente leitura; nunca execute sem permissão): ${allowedToolsForAgent(agent.tools).join(', ') || 'nenhuma'}.`;

  let source: AskResult['source'] = 'knowledge';
  let answer = '';
  let modelName: string | null = null;
  let providerName: string | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let status = 'SUCCESS';
  let error: string | null = null;
  let reason: string | undefined;

  if (input.useModel !== false) {
    try {
      const settings = await loadSettings(prisma, input.tenantId);
      const result = await callModel({
        ctx: { tenantId: input.tenantId, unitId: input.unitId ?? null, userId: input.userId ?? null },
        module: 'intelligence', operation: input.operation, system, question: input.question,
        model: agent.model ?? undefined, maxTokens: 700, maxChars: 12_000, settings,
      });
      if (result.ok && result.text) {
        source = 'model';
        answer = result.text.trim();
        modelName = result.usage?.model ?? agent.model ?? null;
        providerName = currentAiProvider()?.name ?? null;
        inputTokens = result.usage?.inputTokens ?? null;
        outputTokens = result.usage?.outputTokens ?? null;
      } else {
        reason = result.ok ? undefined : result.reason;
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Falha ao chamar o modelo.';
    }
  }

  if (!answer) {
    source = knowledge.length ? 'knowledge' : 'none';
    answer = deterministicTeacherAnswer(input.question, knowledge);
  }
  const latencyMs = Date.now() - started;
  const runId = await recordRun({
    tenantId: input.tenantId, agentId: agent.id, agentKey: agent.key, operation: input.operation, status, question: input.question, answer,
    provider: providerName, model: modelName, inputTokens, outputTokens, latencyMs, error, userId: input.userId,
  });
  return { ok: true, agentKey: agent.key, operation: input.operation, source, answer, summary: summarizeAnswer(answer), references, model: modelName, latencyMs, runId, reason };
}
