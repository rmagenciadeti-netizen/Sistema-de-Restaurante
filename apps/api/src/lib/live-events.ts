import type { Request, Response } from 'express';

export const LIVE_RETRY_MS = 3000;
export const LIVE_HEARTBEAT_MS = 15000;
const MAX_LIVE_STREAMS = 500;
const MAX_LIVE_CHANNELS = 8;
const MAX_LIVE_BUFFER_BYTES = 512 * 1024;

export type LiveEvent = {
  id: number;
  type: string;
  data: Record<string, unknown>;
  at: string;
  tenantId: string | null;
  unitId: string | null;
};

export type LivePublishInput = {
  type: string;
  data?: Record<string, unknown>;
  tenantId?: string | null;
  unitId?: string | null;
};

type LiveListener = (event: LiveEvent) => void;
type LiveSubscriber = { listener: LiveListener; channels: Set<string> };
type LiveSend = (type: string, data: Record<string, unknown>, id?: number) => void;

const subscribers = new Map<string, Set<LiveSubscriber>>();
let nextEventId = 0;
let activeStreams = 0;

export function sseFrame(type: string, data: Record<string, unknown>, id?: number, at = new Date().toISOString()): string {
  const idLine = typeof id === 'number' ? `id: ${id}\n` : '';
  return `${idLine}event: ${type}\ndata: ${JSON.stringify({ at, ...data })}\n\n`;
}

export function subscribeLive(channels: string[], listener: LiveListener): () => void {
  const subscriber: LiveSubscriber = { listener, channels: new Set([...new Set(channels)].slice(0, MAX_LIVE_CHANNELS)) };
  for (const channel of subscriber.channels) {
    const bucket = subscribers.get(channel) ?? new Set<LiveSubscriber>();
    bucket.add(subscriber);
    subscribers.set(channel, bucket);
  }
  return () => {
    for (const channel of subscriber.channels) {
      const bucket = subscribers.get(channel);
      if (!bucket) continue;
      bucket.delete(subscriber);
      if (bucket.size === 0) subscribers.delete(channel);
    }
  };
}

export function deliverLiveEvent(channels: string | string[], input: LivePublishInput): LiveEvent | null {
  const uniqueChannels = [...new Set(Array.isArray(channels) ? channels : [channels])].slice(0, MAX_LIVE_CHANNELS);
  if (uniqueChannels.length === 0) return null;
  const event: LiveEvent = {
    id: ++nextEventId,
    type: input.type,
    data: input.data ?? {},
    at: new Date().toISOString(),
    tenantId: input.tenantId ?? null,
    unitId: input.unitId ?? null,
  };
  const targets = new Set<LiveSubscriber>();
  for (const channel of uniqueChannels) {
    const bucket = subscribers.get(channel);
    if (!bucket) continue;
    for (const subscriber of bucket) targets.add(subscriber);
  }
  for (const subscriber of targets) {
    try { subscriber.listener(event); } catch { /* a failing listener must never affect the publisher */ }
  }
  return event;
}

// When the API runs in more than one instance (Render), the in-memory hub only reaches the clients connected to the same
// process. LIVE_BUS_PEERS lists the other instances (base URLs ending before /api/v1) and LIVE_BUS_SECRET protects the relay.
export function liveBusPeers(): string[] {
  return (process.env.LIVE_BUS_PEERS ?? '').split(',').map(peer => peer.trim().replace(/\/+$/, '')).filter(Boolean);
}

function relayToPeers(channels: string[], input: LivePublishInput) {
  const peers = liveBusPeers();
  const secret = process.env.LIVE_BUS_SECRET;
  if (peers.length === 0 || !secret || typeof fetch !== 'function') return;
  const body = JSON.stringify({ channels, type: input.type, data: input.data ?? {}, tenantId: input.tenantId ?? null, unitId: input.unitId ?? null });
  for (const peer of peers) {
    void fetch(`${peer}/api/v1/internal/live/relay`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-bus-secret': secret }, body, signal: AbortSignal.timeout(1500) }).catch(() => undefined);
  }
}

export function publishLive(channels: string | string[], input: LivePublishInput): LiveEvent | null {
  const uniqueChannels = [...new Set(Array.isArray(channels) ? channels : [channels])].slice(0, MAX_LIVE_CHANNELS);
  if (uniqueChannels.length === 0) return null;
  const event = deliverLiveEvent(uniqueChannels, input);
  relayToPeers(uniqueChannels, input);
  return event;
}

export function activeLiveStreams(): number { return activeStreams; }

export type LiveStreamOptions = {
  channels: string[];
  initial?: { type: string; data: Record<string, unknown> }[];
  filter?: (event: LiveEvent) => boolean;
  onEvent?: (event: LiveEvent, send: LiveSend, close: () => void) => void | Promise<void>;
  heartbeatMs?: number;
};

export function openLiveStream(req: Request, res: Response, options: LiveStreamOptions): boolean {
  if (activeStreams >= MAX_LIVE_STREAMS) {
    res.status(503).json({ message: 'Muitas conexões em tempo real. Tente novamente em instantes.' });
    return false;
  }
  const channels = [...new Set(options.channels)].slice(0, MAX_LIVE_CHANNELS);
  if (channels.length === 0) {
    res.status(400).json({ message: 'Canal em tempo real inválido.' });
    return false;
  }
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let closed = false;
  let unsubscribe: () => void = () => undefined;
  let heartbeat: NodeJS.Timeout | undefined;
  let queue: Promise<void> = Promise.resolve();

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (heartbeat) clearInterval(heartbeat);
    unsubscribe();
    activeStreams = Math.max(0, activeStreams - 1);
  };
  const close = () => {
    cleanup();
    if (!res.writableEnded) res.end();
  };
  const send: LiveSend = (type, data, id) => {
    if (closed || res.writableEnded) return;
    if (res.writableLength > MAX_LIVE_BUFFER_BYTES) { close(); return; }
    res.write(sseFrame(type, data, id));
  };

  activeStreams++;
  res.write(`retry: ${LIVE_RETRY_MS}\n\n`);
  for (const item of options.initial ?? []) send(item.type, item.data);
  unsubscribe = subscribeLive(channels, event => {
    if (options.filter && !options.filter(event)) return;
    if (!options.onEvent) { send(event.type, event.data, event.id); return; }
    queue = queue.then(async () => {
      if (closed) return;
      let sent = false;
      await options.onEvent!(event, (type, data, id) => {
        if (sent) return;
        sent = true;
        send(type, data, id ?? event.id);
      }, close);
    }).catch(() => close());
  });
  heartbeat = setInterval(() => {
    if (closed || res.writableEnded) return;
    if (res.writableLength > MAX_LIVE_BUFFER_BYTES) { close(); return; }
    res.write(': ping\n\n');
  }, options.heartbeatMs ?? LIVE_HEARTBEAT_MS);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();
  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
  return true;
}
