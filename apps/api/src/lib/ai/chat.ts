// Chat with tool calling, independent of the model being served. The agent talks only in these types; the functions below translate them to the
// chat-completions protocol spoken by the RM inference server, so swapping the model never changes how the attendant works.
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };
export type ToolCall = { id: string; name: string; arguments: Record<string, unknown>; parseError?: string };
export type ChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };
export type ChatRequest = { system: string; messages: ChatMessage[]; tools?: ToolSpec[]; model?: string; maxTokens?: number; temperature?: number; timeoutMs?: number };
export type ChatFinish = 'stop' | 'tool_calls' | 'length' | 'other';
export type ChatResponse = { text: string | null; toolCalls: ToolCall[]; finish: ChatFinish; model: string; inputTokens: number | null; outputTokens: number | null };

const asObject = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});

export function parseToolArguments(raw: unknown): { arguments: Record<string, unknown>; parseError?: string } {
  if (raw && typeof raw === 'object') return { arguments: asObject(raw) };
  if (typeof raw !== 'string' || raw.trim() === '') return { arguments: {} };
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { arguments: parsed as Record<string, unknown> } : { arguments: {}, parseError: 'arguments must be a JSON object' };
  } catch { return { arguments: {}, parseError: 'arguments are not valid JSON' }; }
}

// ---- Chat-completions protocol (llama.cpp, Ollama, LocalAI, vLLM) ----
export function toOpenAiMessages(system: string, messages: ChatMessage[]) {
  const out: Record<string, unknown>[] = [{ role: 'system', content: system }];
  for (const message of messages) {
    if (message.role === 'user') out.push({ role: 'user', content: message.content });
    else if (message.role === 'assistant') {
      out.push({
        role: 'assistant', content: message.content ?? null,
        ...(message.toolCalls?.length ? { tool_calls: message.toolCalls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) } })) } : {}),
      });
    } else out.push({ role: 'tool', tool_call_id: message.toolCallId, content: message.content });
  }
  return out;
}
export const toOpenAiTools = (tools: ToolSpec[]) => tools.map(tool => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } }));

type OpenAiBody = { choices?: Array<{ finish_reason?: string | null; message?: { content?: string | null; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: unknown } }> } }>; usage?: { prompt_tokens?: number; completion_tokens?: number }; model?: string };
export function parseOpenAiResponse(body: unknown, fallbackModel: string): ChatResponse {
  const data = asObject(body) as OpenAiBody;
  const choice = data.choices?.[0];
  const calls = (choice?.message?.tool_calls ?? []).filter(call => call.function?.name).map((call, index) => {
    const args = parseToolArguments(call.function?.arguments);
    return { id: call.id || `call_${index}`, name: String(call.function!.name), arguments: args.arguments, ...(args.parseError ? { parseError: args.parseError } : {}) };
  });
  const text = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : '';
  const finish: ChatFinish = calls.length ? 'tool_calls' : choice?.finish_reason === 'length' ? 'length' : choice?.finish_reason === 'stop' || choice?.finish_reason == null ? 'stop' : 'other';
  return { text: text || null, toolCalls: calls, finish, model: data.model || fallbackModel, inputTokens: data.usage?.prompt_tokens ?? null, outputTokens: data.usage?.completion_tokens ?? null };
}
