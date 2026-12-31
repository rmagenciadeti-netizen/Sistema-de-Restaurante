import type { PrismaClient } from '@prisma/client';
import { openWith, sealWith } from './secret-box';
import { parseOpenAiResponse, toOpenAiMessages, toOpenAiTools, type ChatMessage, type ChatRequest, type ChatResponse } from './ai/chat';
import { isControlledUrl } from './ai/inference-host';

export type AiRequest = { system: string; question: string; model?: string; maxTokens?: number };
export type AiAnswer = { text: string; model: string; inputTokens: number | null; outputTokens: number | null };
// Implemented by a concrete LLM adapter. answerDetailed also reports the provider's own token counts (null when the provider does not return them)
// so consumption is measured, not guessed.
// `chat` is the conversational entry point with tool calling (used by the WhatsApp attendant); providers without it can still answer single questions.
export interface AiProvider { readonly name: string; answer(request: AiRequest): Promise<string | null>; answerDetailed?(request: AiRequest): Promise<AiAnswer | null>; chat?(request: ChatRequest): Promise<ChatResponse> }

type Config = { apiKey: string; model: string; baseUrl: string; fetchImpl?: typeof fetch; timeoutMs?: number };

// The RM runs its own inference: the only provider is an open-weights model served on infrastructure the RM controls (llama.cpp, Ollama, LocalAI,
// vLLM — all speak the same chat-completions protocol). No conversation is sent to a third-party AI service; the model can be swapped at will.
export const AI_PRESETS = {
  rm: { label: 'RM Inteligência (modelo próprio)', baseUrl: 'http://127.0.0.1:8080/v1', suggestedModel: 'qwen3-4b' },
} as const;
export type AiProviderKey = keyof typeof AI_PRESETS;
export const isProviderKey = (value: string): value is AiProviderKey => value in AI_PRESETS;

// Self-hosted inference on CPU is far slower than a GPU: the operator raises this on the server instead of changing code.
export const inferenceTimeoutMs = (env: NodeJS.ProcessEnv = process.env) => Math.max(5_000, Number(env.RM_AI_TIMEOUT_MS) || 40_000);

// A self-hosted server reuses what it already processed only up to the first byte that changed, and chat templates put the tool definitions right after
// the system text. So the fixed rules stay in the system message and everything that changes from message to message (clock, memory, knowledge) travels
// with the conversation: on CPU this is the difference between reprocessing the whole prompt and only the few new lines.
const CONTEXT_MARK = '\n\nCONTEXTO AGORA\n';
export function cacheFriendly(system: string, messages: ChatMessage[]): { system: string; messages: ChatMessage[] } {
  const at = system.indexOf(CONTEXT_MARK);
  // The customer's latest message (not an internal correction): everything before it is already in the server's cache.
  const latest = messages.reduce((found, message, index) => (message.role === 'user' && !message.content.startsWith('[SISTEMA') ? index : found), -1);
  if (at < 0 || latest < 0) return { system, messages };
  const context = system.slice(at + 2);
  return { system: system.slice(0, at), messages: messages.map((message, index) => (index === latest && message.role === 'user' ? { role: 'user', content: `[SISTEMA — não é o cliente]\n${context}\n[FIM DO SISTEMA]\n\n${message.content}` } : message)) };
}

// Adapter for the RM inference server. The address is checked here too, so no path (panel, environment, script) can reach a third party.
export class SelfHostedProvider implements AiProvider {
  readonly name = 'rm';
  constructor(private readonly config: Config) {
    if (!isControlledUrl(config.baseUrl)) throw new Error('AI_ENDPOINT_NOT_CONTROLLED');
  }

  private post(body: Record<string, unknown>, timeoutMs: number) {
    return (this.config.fetchImpl ?? fetch)(`${this.config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', redirect: 'error',
      headers: { ...(this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {}), 'content-type': 'application/json' },
      // Models with a "thinking" mode answer directly: on this workload the extra tokens only add latency.
      body: JSON.stringify({ ...body, chat_template_kwargs: { enable_thinking: false } }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  async answer(request: AiRequest): Promise<string | null> { return (await this.answerDetailed(request))?.text ?? null; }

  async answerDetailed({ system, question, model, maxTokens }: AiRequest): Promise<AiAnswer | null> {
    const response = await this.post({ model: model ?? this.config.model, temperature: 0.2, max_tokens: maxTokens ?? 400, messages: [{ role: 'system', content: system }, { role: 'user', content: question }] }, this.config.timeoutMs ?? inferenceTimeoutMs());
    if (!response.ok) throw new Error(`AI provider error ${response.status}`);
    const body = await response.json().catch(() => ({})) as { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const text = body.choices?.[0]?.message?.content?.trim();
    return text ? { text: text.slice(0, 1600), model: model ?? this.config.model, inputTokens: body.usage?.prompt_tokens ?? null, outputTokens: body.usage?.completion_tokens ?? null } : null;
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const model = request.model ?? this.config.model;
    const layout = cacheFriendly(request.system, request.messages);
    const response = await this.post({
      model, max_tokens: request.maxTokens ?? 700, temperature: request.temperature ?? 0.3, messages: toOpenAiMessages(layout.system, layout.messages),
      ...(request.tools?.length ? { tools: toOpenAiTools(request.tools), tool_choice: 'auto' } : {}),
    }, request.timeoutMs ?? this.config.timeoutMs ?? inferenceTimeoutMs());
    if (!response.ok) throw new Error(`AI provider error ${response.status}`);
    // A body that times out or is not JSON is a failure, never an "empty answer".
    return parseOpenAiResponse(await response.json(), model);
  }
}

export type ProviderSettings = { provider?: AiProviderKey; apiKey?: string; model: string; baseUrl?: string | null; fetchImpl?: typeof fetch; timeoutMs?: number };
export function buildProvider({ apiKey, model, baseUrl, fetchImpl, timeoutMs }: ProviderSettings): AiProvider {
  return new SelfHostedProvider({ apiKey: apiKey ?? '', model, baseUrl: baseUrl || AI_PRESETS.rm.baseUrl, fetchImpl, timeoutMs });
}

// Environment configuration: AI_BASE_URL (the RM inference server) and AI_MODEL; AI_API_KEY only when that server asks for one.
export function aiProviderFromEnv(env: NodeJS.ProcessEnv = process.env): AiProvider | null {
  const { AI_API_KEY: apiKey, AI_MODEL: model, AI_BASE_URL: baseUrl } = env;
  if (!model || !baseUrl || !isControlledUrl(baseUrl, env)) return null;
  return buildProvider({ apiKey, model, baseUrl });
}

// ---- Platform configuration chosen by the master admin (stored encrypted in the database; the key never leaves the server) ----
const AI_SECRET_ENV = ['AI_CONFIG_ENCRYPTION_KEY', 'MFA_ENCRYPTION_KEY'];
export const sealAiKey = (apiKey: string) => sealWith('rm-ai-provider-key', AI_SECRET_ENV, apiKey);
export const openAiKey = (sealed: string) => openWith('rm-ai-provider-key', AI_SECRET_ENV, sealed);

type StoredConfig = { provider: AiProviderKey; model: string; baseUrl: string | null; instance: AiProvider; validatedAt: Date | null; lastError: string | null };
let stored: StoredConfig | null = null;
let override: AiProvider | null | undefined;

// Reads the platform configuration into memory (called at startup, after every change and periodically so API and worker agree).
export async function refreshAiConfig(prisma: PrismaClient): Promise<StoredConfig | null> {
  const row = await prisma.platformAiConfig.findUnique({ where: { id: 'default' } });
  if (!row || !isProviderKey(row.provider)) { stored = null; return null; }
  try {
    stored = { provider: row.provider, model: row.model, baseUrl: row.baseUrl, validatedAt: row.validatedAt, lastError: row.lastError, instance: buildProvider({ provider: row.provider, apiKey: openAiKey(row.apiKeyEnc), model: row.model, baseUrl: row.baseUrl }) };
  } catch (error) {
    stored = null; console.error('AI platform config could not be opened:', error instanceof Error ? error.message : error);
  }
  return stored;
}
export function startAiConfigRefresh(prisma: PrismaClient, everyMs = 60_000) {
  const run = () => refreshAiConfig(prisma).catch(error => console.error('AI config refresh failed:', error instanceof Error ? error.message : error));
  void run();
  const timer = setInterval(run, everyMs); timer.unref();
  return () => clearInterval(timer);
}

// Tests (and custom deployments) can inject a provider.
export function setAiProvider(provider: AiProvider | null | undefined) { override = provider; }
// Precedence: injected provider, then what the administrator saved in the platform panel, then the environment.
export function currentAiProvider(): AiProvider | null { return override !== undefined ? override : stored?.instance ?? aiProviderFromEnv(); }

export type AiSource = 'injected' | 'platform' | 'environment' | 'none';
export function aiSource(env: NodeJS.ProcessEnv = process.env): { source: AiSource; provider: string | null; model: string | null; baseUrl: string | null; validatedAt: Date | null; lastError: string | null } {
  if (override !== undefined) return { source: override ? 'injected' : 'none', provider: override?.name ?? null, model: null, baseUrl: null, validatedAt: null, lastError: null };
  if (stored) return { source: 'platform', provider: stored.provider, model: stored.model, baseUrl: stored.baseUrl, validatedAt: stored.validatedAt, lastError: stored.lastError };
  if (aiProviderFromEnv(env)) return { source: 'environment', provider: 'rm', model: env.AI_MODEL ?? null, baseUrl: env.AI_BASE_URL ?? null, validatedAt: null, lastError: null };
  return { source: 'none', provider: null, model: null, baseUrl: null, validatedAt: null, lastError: null };
}
