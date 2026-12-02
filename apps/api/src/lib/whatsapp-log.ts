// The WhatsApp library used to run with its logger silenced, so a message it could not decrypt, a retry it refused or a connection it dropped left no trace at all.
// This is a small pino-compatible logger that keeps what matters (warnings and errors) in the service log, without phone numbers, keys or message content.

type Level = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
const RANK: Record<Level | 'silent', number> = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60, silent: 99 };

// Long digit runs (phone numbers, LIDs) and JIDs are shortened to their last 4 digits; long opaque tokens are cut.
export function redact(text: string): string {
  return text
    .replace(/\b(\d{9,})(?::\d+)?(@[a-z.]+)?/g, (_match, digits: string, server?: string) => `…${digits.slice(-4)}${server ?? ''}`)
    .replace(/[A-Za-z0-9+/=_-]{40,}/g, '…');
}

const asText = (value: unknown): string => {
  if (value == null) return '';
  if (value instanceof Error) return value.message;
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    const raw = value as { message?: unknown; output?: { statusCode?: unknown } };
    if (typeof raw.message === 'string') return raw.output?.statusCode ? `${raw.message} (${String(raw.output.statusCode)})` : raw.message;
  }
  return '';
};

// Where an error came from (function and file:line of its first stack frame, no path): a message such as "Cannot read properties of null" is useless without it.
const originOf = (value: unknown): string => {
  const stack = value instanceof Error ? value.stack ?? '' : typeof value === 'object' && value !== null && typeof (value as { stack?: unknown }).stack === 'string' ? (value as { stack: string }).stack : '';
  const frame = stack.split('\n').slice(1).find(line => /^\s*at /.test(line));
  const match = frame && /^\s*at (?:async )?(?:(.+?) \()?(?:.*[\\/])?([^\\/():]+):(\d+):\d+\)?\s*$/.exec(frame);
  return match ? `at=${match[1] ? `${match[1]}(` : ''}${match[2]}:${match[3]}${match[1] ? ')' : ''}` : '';
};

// A protocol node of the library (`<stream:error code="401"><conflict type="device_removed"/></stream:error>`) in one short form: it is where WhatsApp says why it ended a
// session. Only the tag names and the code/type/reason attributes are kept, never addresses or content.
const describeNode = (value: unknown, depth = 0): string => {
  const node = value && typeof value === 'object' ? value as { tag?: unknown; attrs?: unknown; content?: unknown } : null;
  if (!node || typeof node.tag !== 'string') return '';
  const attrs = node.attrs && typeof node.attrs === 'object' ? Object.entries(node.attrs as Record<string, unknown>).flatMap(([key, item]) => (['code', 'type', 'reason'].includes(key) && (typeof item === 'string' || typeof item === 'number') ? [`${key}=${String(item)}`] : [])) : [];
  const children = depth < 2 && Array.isArray(node.content) ? node.content.map(child => describeNode(child, depth + 1)).filter(Boolean) : [];
  return [node.tag, ...attrs, ...(children.length ? [`> ${children.join(', ')}`] : [])].join(' ');
};

// What a log call is about, in one short line: the message and the first error found in the context object.
export function describeLog(first: unknown, second?: unknown): string {
  const context = first && typeof first === 'object' && !(first instanceof Error) ? first as Record<string, unknown> : null;
  const message = typeof second === 'string' ? second : typeof first === 'string' ? first : '';
  const reason = asText(context?.err) || asText(context?.error) || (first instanceof Error ? first.message : '') || asText(context?.reason);
  const origin = originOf(context?.err ?? context?.error ?? (first instanceof Error ? first : null));
  const node = describeNode(context?.node);
  const extra = ['statusCode', 'code', 'attempt', 'type'].flatMap(key => (context && (typeof context[key] === 'string' || typeof context[key] === 'number') ? [`${key}=${String(context[key])}`] : []));
  return redact([message, reason && `reason="${reason}"`, node && `node="${node}"`, origin, ...extra].filter(Boolean).join(' ')).slice(0, 300);
}

export type LogSink = (level: 'info' | 'warn' | 'error', line: string) => void;
export type BaileysLogger = { level: string; child(bindings?: Record<string, unknown>): BaileysLogger } & Record<Level, (first?: unknown, second?: unknown) => void>;

// The same line is written at most once a minute (the library repeats itself while something stays broken); everything below `level` is dropped.
export function createBaileysLogger(sink: LogSink, level: Level | 'silent' = 'warn', now: () => number = Date.now): BaileysLogger {
  const seen = new Map<string, number>();
  const make = (): BaileysLogger => {
    const emit = (name: Level) => (first?: unknown, second?: unknown) => {
      if (RANK[name] < RANK[level]) return;
      const line = describeLog(first, second);
      if (!line) return;
      const at = now(); const last = seen.get(line);
      if (last !== undefined && at - last < 60_000) return;
      seen.set(line, at);
      if (seen.size > 200) for (const [key, time] of seen) if (at - time > 60_000) seen.delete(key);
      sink(name === 'fatal' ? 'error' : name === 'trace' || name === 'debug' ? 'info' : name, line);
    };
    const logger = { level, child: () => logger, trace: emit('trace'), debug: emit('debug'), info: emit('info'), warn: emit('warn'), error: emit('error'), fatal: emit('fatal') } as BaileysLogger;
    return logger;
  };
  return make();
}
