// Validation and live probing of external AI endpoints configured in RM Admin.
// Blocks cloud metadata targets and credentials embedded in URLs; the API key is only sent as a header.

export class AiEndpointError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

const BLOCKED_HOSTNAMES = ['metadata.google.internal', 'metadata.goog', 'metadata', 'instance-data'];
const BLOCKED_IPV4 = [/^169\.254\./, /^100\.100\.100\.200$/];

export function normalizeAiEndpoint(raw: string): URL {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new AiEndpointError('Endereço inválido. Informe uma URL http:// ou https:// completa.', 'AI_ENDPOINT_INVALID'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new AiEndpointError('Somente endereços http:// ou https:// são aceitos.', 'AI_ENDPOINT_PROTOCOL');
  if (url.username || url.password) throw new AiEndpointError('Não inclua usuário ou senha no endereço; use o campo de chave.', 'AI_ENDPOINT_CREDENTIALS');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTNAMES.some(name => host === name || host.endsWith(`.${name}`))) throw new AiEndpointError('Este endereço de metadados não é permitido.', 'AI_ENDPOINT_BLOCKED');
  if (BLOCKED_IPV4.some(pattern => pattern.test(host)) || host === 'fd00:ec2::254' || host === '::ffff:169.254.169.254') throw new AiEndpointError('Este endereço não é permitido.', 'AI_ENDPOINT_BLOCKED');
  url.hash = '';
  return url;
}

export type ConnectionProtocol = 'OPENAI_COMPATIBLE' | 'OLLAMA' | 'RM_GATEWAY';
export const CONNECTION_PROTOCOLS: ConnectionProtocol[] = ['OPENAI_COMPATIBLE', 'OLLAMA', 'RM_GATEWAY'];

export type ProbeResult = {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  models: string[];
  version: string | null;
  detail: string;
};

function joinUrl(base: URL, path: string): string {
  const root = base.toString().replace(/\/+$/, '');
  return `${root}${path}`;
}

// One real request to the configured server. Only the status code and short detail are reported;
// the key never appears in the result. Timeout is enforced with an AbortController.
export async function probeAiEndpoint(input: {
  endpoint: string;
  protocol: ConnectionProtocol;
  apiKey?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ProbeResult> {
  const base = normalizeAiEndpoint(input.endpoint);
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? 8_000;
  const path = input.protocol === 'OLLAMA' ? '/api/tags' : input.protocol === 'RM_GATEWAY' ? '/health' : '/models';
  const headers: Record<string, string> = { accept: 'application/json' };
  if (input.apiKey) headers.authorization = `Bearer ${input.apiKey}`;
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(joinUrl(base, path), { method: 'GET', headers, signal: controller.signal, redirect: 'manual' });
    const latencyMs = Date.now() - started;
    if (response.status >= 300 && response.status < 400) return { ok: false, status: response.status, latencyMs, models: [], version: null, detail: 'O servidor respondeu com redirecionamento; use o endereço final.' };
    if (!response.ok) return { ok: false, status: response.status, latencyMs, models: [], version: null, detail: `O servidor respondeu HTTP ${response.status}.` };
    let body: unknown = null;
    try { body = await response.json(); } catch { body = null; }
    return { ok: true, status: response.status, latencyMs, ...extractProbeBody(body, input.protocol), detail: 'Conexão bem-sucedida.' };
  } catch (error) {
    const latencyMs = Date.now() - started;
    const aborted = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
    return { ok: false, status: null, latencyMs, models: [], version: null, detail: aborted ? 'O servidor não respondeu a tempo.' : 'Não foi possível conectar ao servidor.' };
  } finally {
    clearTimeout(timer);
  }
}

export function extractProbeBody(body: unknown, protocol: ConnectionProtocol): { models: string[]; version: string | null } {
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const models: string[] = [];
  const list = Array.isArray(record.data) ? record.data : Array.isArray(record.models) ? record.models : [];
  for (const item of list.slice(0, 50)) {
    if (typeof item === 'string') models.push(item);
    else if (item && typeof item === 'object') {
      const entry = item as Record<string, unknown>;
      const id = typeof entry.id === 'string' ? entry.id : typeof entry.name === 'string' ? entry.name : typeof entry.model === 'string' ? entry.model : null;
      if (id) models.push(id);
    }
  }
  const version = typeof record.version === 'string' ? record.version : protocol === 'RM_GATEWAY' && typeof record.model === 'string' ? record.model : null;
  return { models, version };
}
