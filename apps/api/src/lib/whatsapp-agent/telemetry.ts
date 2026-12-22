import { redact } from '../whatsapp-log';

// Structured observability for the WhatsApp attendant (RM Vendedor IA 2.0): intent/tool/fallback/handoff/order events with
// durations and counters. Never receives raw customer text, phone numbers, tokens or credentials — only event names, counts,
// codes, timings and small labels (which are redacted and truncated again before leaving). In-memory only: survives nothing,
// holds no personal data, and is exposed read-only on the agent status endpoint for diagnosis.

type Duration = { count: number; totalMs: number; maxMs: number };
const counters = new Map<string, number>();
const durations = new Map<string, Duration>();
const recent: { at: string; event: string; fields: Record<string, unknown> }[] = [];
const MAX_RECENT = 40;
const SENSITIVE = /(senha|password|token|secret|authorization|bearer|api[_-]?key|cartao|card|cvv|cpf|cnpj|pix|phone|telefone|jid|email)/i;

const enabled = () => process.env.WHATSAPP_AGENT_TELEMETRY !== 'off';

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return redact(value).replace(/\s+/g, ' ').slice(0, 120);
  if (typeof value === 'bigint') return Number(value);
  if (depth >= 2) return undefined;
  if (Array.isArray(value)) return value.slice(0, 12).map(item => sanitizeValue(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 20)) {
      if (SENSITIVE.test(key)) continue;
      const clean = sanitizeValue(item, depth + 1);
      if (clean !== undefined) out[key] = clean;
    }
    return out;
  }
  return undefined;
}

export function sanitizeFields(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields).slice(0, 24)) {
    if (SENSITIVE.test(key)) continue;
    const clean = sanitizeValue(value);
    if (clean !== undefined) out[key] = clean;
  }
  return out;
}

// Records one event: increments its counter, folds the duration (when `ms` is a number) and keeps a short recent tail.
export function track(event: string, fields: Record<string, unknown> = {}): void {
  try {
    const safe = sanitizeFields(fields);
    counters.set(event, (counters.get(event) ?? 0) + 1);
    if (typeof safe.ms === 'number' && Number.isFinite(safe.ms) && safe.ms >= 0) {
      const current = durations.get(event) ?? { count: 0, totalMs: 0, maxMs: 0 };
      current.count += 1; current.totalMs += safe.ms; current.maxMs = Math.max(current.maxMs, safe.ms);
      durations.set(event, current);
    }
    recent.push({ at: new Date().toISOString(), event, fields: safe });
    if (recent.length > MAX_RECENT) recent.shift();
    if (enabled()) console.info(`[wa-agent] ${event} ${JSON.stringify(safe)}`);
  } catch { /* telemetry must never break the conversation */ }
}

export function telemetrySnapshot(now = Date.now()) {
  const events = [...counters.entries()].sort((a, b) => b[1] - a[1]).map(([event, count]) => ({ event, count }));
  const latency = [...durations.entries()].map(([event, value]) => ({ event, count: value.count, avgMs: Math.round(value.totalMs / Math.max(1, value.count)), maxMs: Math.round(value.maxMs) })).sort((a, b) => b.avgMs - a.avgMs);
  // Derived health figures for diagnosis at a glance: success/failure of real orders, how often the deterministic seller took over and how often a search
  // found nothing in the real catalog (owner vocabulary gap). Counters only — no customer content.
  const count = (event: string) => counters.get(event) ?? 0;
  const ratio = (part: number, whole: number) => (whole > 0 ? Number((part / whole).toFixed(3)) : 0);
  const turns = count('agent.turn') + count('local.turn');
  const searches = count('catalog.search');
  const summary = {
    agentTurns: count('agent.turn'), localTurns: count('local.turn'), agentFallbacks: count('agent.fallback_local'), fallbackRate: ratio(count('agent.fallback_local'), turns),
    knowledgeReplies: count('local.knowledge'), catalogSearches: searches, catalogMisses: count('catalog.miss'), catalogMissRate: ratio(count('catalog.miss'), searches),
    ordersPlaced: count('order.placed'), ordersFailed: count('order.failed'), handoffs: count('handoff.requested'),
  };
  return { counters: events, latency, summary, recent: recent.slice(-12), at: new Date(now).toISOString() };
}

export function resetTelemetry(): void {
  counters.clear(); durations.clear(); recent.length = 0;
}
