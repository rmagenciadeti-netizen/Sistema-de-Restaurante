import { prisma } from '../prisma';
import { openWith, sealWith } from '../secret-box';
import { CONNECTION_PROTOCOLS, normalizeAiEndpoint, probeAiEndpoint, type ConnectionProtocol, type ProbeResult } from './endpoint-guard';

// External AI connections managed by the master panel. Keys are sealed with the same server-side secret
// used for the RM inference provider and are never returned, logged or included in events.
const SECRET_ENV = ['AI_CONFIG_ENCRYPTION_KEY', 'MFA_ENCRYPTION_KEY'];
const PURPOSE = 'rm-ai-core-connection';
const sealKey = (plain: string) => sealWith(PURPOSE, SECRET_ENV, plain);
const openKey = (sealed: string) => openWith(PURPOSE, SECRET_ENV, sealed);

export const CONNECTION_KINDS = ['EXTERNAL_GATEWAY', 'OLLAMA_VPS', 'RM_INFERENCE', 'CUSTOM_AGENT'] as const;
export type ConnectionKind = typeof CONNECTION_KINDS[number];

export type ConnectionInput = {
  name: string;
  kind?: ConnectionKind;
  endpoint: string;
  protocol?: ConnectionProtocol;
  model?: string | null;
  apiKey?: string | null;
  settings?: Record<string, unknown>;
};

export type ConnectionView = {
  id: string; name: string; kind: string; endpoint: string; protocol: string; model: string | null;
  hasKey: boolean; apiKeyHint: string | null; status: string; authStatus: string;
  lastContactAt: Date | null; lastError: string | null; lastErrorAt: Date | null; version: string | null;
  capabilities: unknown; settings: unknown; homologatedAt: Date | null; updatedAt: Date;
};

type Row = {
  id: string; name: string; kind: string; endpoint: string; protocol: string; model: string | null; apiKeyEnc: string | null; apiKeyHint: string | null;
  status: string; authStatus: string; lastContactAt: Date | null; lastError: string | null; lastErrorAt: Date | null; version: string | null;
  capabilities: unknown; settings: unknown; homologatedAt: Date | null; updatedAt: Date;
};

export function connectionView(row: Row): ConnectionView {
  return {
    id: row.id, name: row.name, kind: row.kind, endpoint: row.endpoint, protocol: row.protocol, model: row.model,
    hasKey: Boolean(row.apiKeyEnc), apiKeyHint: row.apiKeyHint, status: row.status, authStatus: row.authStatus,
    lastContactAt: row.lastContactAt, lastError: row.lastError, lastErrorAt: row.lastErrorAt, version: row.version,
    capabilities: row.capabilities, settings: row.settings, homologatedAt: row.homologatedAt, updatedAt: row.updatedAt,
  };
}

function keyHint(apiKey: string): string {
  const clean = apiKey.trim();
  return clean.length <= 4 ? '••••' : `••••${clean.slice(-4)}`;
}

export async function listConnections() {
  const rows = await prisma.aiCoreConnection.findMany({ orderBy: { createdAt: 'asc' } });
  return rows.map(connectionView);
}

export async function getConnection(id: string) {
  const row = await prisma.aiCoreConnection.findUnique({ where: { id } });
  return row ? connectionView(row) : null;
}

export async function createConnection(input: ConnectionInput, actorUserId: string) {
  const url = normalizeAiEndpoint(input.endpoint);
  const protocol = input.protocol ?? 'OPENAI_COMPATIBLE';
  if (!CONNECTION_PROTOCOLS.includes(protocol)) throw new Error('Protocolo não suportado.');
  const apiKey = input.apiKey?.trim() ?? '';
  const created = await prisma.$transaction(async tx => {
    const row = await tx.aiCoreConnection.create({
      data: {
        name: input.name.trim(), kind: input.kind ?? 'EXTERNAL_GATEWAY', endpoint: url.toString().replace(/\/+$/, ''), protocol,
        model: input.model?.trim() || null, apiKeyEnc: apiKey ? sealKey(apiKey) : null, apiKeyHint: apiKey ? keyHint(apiKey) : null,
        status: 'DISCONNECTED', authStatus: 'NOT_TESTED', settings: (input.settings ?? {}) as object, createdById: actorUserId, updatedById: actorUserId,
      },
    });
    await tx.aiCoreConnectionEvent.create({ data: { connectionId: row.id, action: 'CREATED', ok: true, detail: `Endpoint ${url.host} configurado`, actorUserId } });
    await tx.auditLog.create({ data: { actorUserId, action: 'AI_CORE_CONNECTION_CREATED', entityType: 'AiCoreConnection', entityId: row.id, metadata: { kind: row.kind, protocol: row.protocol, host: url.host } } });
    return row;
  });
  return connectionView(created);
}

export async function updateConnection(id: string, input: Partial<ConnectionInput> & { clearKey?: boolean }, actorUserId: string) {
  const existing = await prisma.aiCoreConnection.findUnique({ where: { id } });
  if (!existing) return null;
  const endpointChanged = input.endpoint !== undefined && normalizeAiEndpoint(input.endpoint).toString().replace(/\/+$/, '') !== existing.endpoint;
  const protocolChanged = input.protocol !== undefined && input.protocol !== existing.protocol;
  const connectionReset = endpointChanged || protocolChanged;
  const data: Record<string, unknown> = { updatedById: actorUserId };
  if (input.name !== undefined) data.name = input.name.trim();
  if (input.kind !== undefined) data.kind = input.kind;
  if (input.endpoint !== undefined) data.endpoint = normalizeAiEndpoint(input.endpoint).toString().replace(/\/+$/, '');
  if (input.protocol !== undefined) data.protocol = input.protocol;
  if (input.model !== undefined) data.model = input.model?.trim() || null;
  if (input.settings !== undefined) data.settings = input.settings as object;
  if (input.clearKey) { data.apiKeyEnc = null; data.apiKeyHint = null; }
  else if (input.apiKey?.trim()) { data.apiKeyEnc = sealKey(input.apiKey.trim()); data.apiKeyHint = keyHint(input.apiKey); }
  if (connectionReset) { data.status = 'DISCONNECTED'; data.authStatus = 'NOT_TESTED'; data.homologatedAt = null; data.version = null; data.lastError = null; data.lastErrorAt = null; }
  const updated = await prisma.$transaction(async tx => {
    const row = await tx.aiCoreConnection.update({ where: { id }, data });
    await tx.aiCoreConnectionEvent.create({ data: { connectionId: id, action: 'UPDATED', ok: true, detail: connectionReset ? 'Endereço/protocolo alterado; conexão precisa ser testada de novo' : 'Configuração atualizada', actorUserId } });
    await tx.auditLog.create({ data: { actorUserId, action: 'AI_CORE_CONNECTION_UPDATED', entityType: 'AiCoreConnection', entityId: id, metadata: { keyChanged: Boolean(input.apiKey) || Boolean(input.clearKey), connectionReset } } });
    return row;
  });
  return connectionView(updated);
}

export async function deleteConnection(id: string, actorUserId: string) {
  const existing = await prisma.aiCoreConnection.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!existing) return false;
  await prisma.$transaction(async tx => {
    await tx.aiCoreAgent.updateMany({ where: { connectionId: id }, data: { connectionId: null } });
    await tx.aiCoreConnection.delete({ where: { id } });
    await tx.auditLog.create({ data: { actorUserId, action: 'AI_CORE_CONNECTION_DELETED', entityType: 'AiCoreConnection', entityId: id, metadata: { name: existing.name } } });
  });
  return true;
}

function readSealedKey(enc: string | null): string | null {
  if (!enc) return null;
  try { return openKey(enc); } catch { return null; }
}

export async function testConnection(id: string, actorUserId: string, fetchImpl?: typeof fetch, timeoutMs?: number): Promise<{ ok: boolean; probe: ProbeResult } | null> {
  const row = await prisma.aiCoreConnection.findUnique({ where: { id } });
  if (!row) return null;
  const probe = await probeAiEndpoint({ endpoint: row.endpoint, protocol: row.protocol as ConnectionProtocol, apiKey: readSealedKey(row.apiKeyEnc), fetchImpl, timeoutMs });
  const now = new Date();
  await prisma.$transaction(async tx => {
    await tx.aiCoreConnection.update({
      where: { id },
      data: probe.ok
        ? { status: 'CONNECTED', authStatus: 'OK', lastContactAt: now, lastError: null, lastErrorAt: null, version: probe.version ?? row.version, capabilities: { models: probe.models }, homologatedAt: row.homologatedAt ?? now, updatedById: actorUserId }
        : { status: 'ERROR', authStatus: 'FAILED', lastError: probe.detail, lastErrorAt: now, updatedById: actorUserId },
    });
    await tx.aiCoreConnectionEvent.create({ data: { connectionId: id, action: 'TESTED', ok: probe.ok, detail: probe.ok ? `HTTP ${probe.status} em ${probe.latencyMs} ms` : probe.detail, latencyMs: probe.latencyMs, actorUserId } });
    await tx.auditLog.create({ data: { actorUserId, action: 'AI_CORE_CONNECTION_TESTED', entityType: 'AiCoreConnection', entityId: id, metadata: { ok: probe.ok, status: probe.status, latencyMs: probe.latencyMs } } });
  });
  return { ok: probe.ok, probe };
}

export type ConnectionAction = 'connect' | 'disconnect' | 'suspend' | 'reactivate';

export async function setConnectionState(id: string, action: ConnectionAction, actorUserId: string, fetchImpl?: typeof fetch) {
  const row = await prisma.aiCoreConnection.findUnique({ where: { id } });
  if (!row) return null;
  if (action === 'connect') return testConnection(id, actorUserId, fetchImpl);
  const homologated = row.authStatus === 'OK' && Boolean(row.homologatedAt) && !row.lastError;
  const next = action === 'disconnect' ? { status: 'DISCONNECTED', lastError: null, lastErrorAt: null } : action === 'suspend' ? { status: 'SUSPENDED' } : homologated ? { status: 'CONNECTED' } : { status: 'DISCONNECTED' };
  await prisma.$transaction(async tx => {
    await tx.aiCoreConnection.update({ where: { id }, data: { ...next, updatedById: actorUserId } });
    await tx.aiCoreConnectionEvent.create({ data: { connectionId: id, action: `STATE_${action.toUpperCase()}`, ok: true, detail: `Estado: ${next.status}`, actorUserId } });
    await tx.auditLog.create({ data: { actorUserId, action: 'AI_CORE_CONNECTION_STATE', entityType: 'AiCoreConnection', entityId: id, metadata: { action, status: next.status } } });
  });
  return { ok: true, connection: await getConnection(id) };
}

export async function connectionEvents(id: string, limit = 50) {
  const rows = await prisma.aiCoreConnectionEvent.findMany({ where: { connectionId: id }, orderBy: { createdAt: 'desc' }, take: Math.min(200, Math.max(1, limit)) });
  return rows.map(row => ({ id: row.id, action: row.action, ok: row.ok, detail: row.detail, latencyMs: row.latencyMs, createdAt: row.createdAt }));
}

// Runtime resolution for agents: only a connected, not suspended connection can answer.
export async function activeConnectionForAgent(connectionId: string | null) {
  if (!connectionId) return null;
  const row = await prisma.aiCoreConnection.findUnique({ where: { id: connectionId } });
  if (!row || row.status !== 'CONNECTED') return null;
  return { id: row.id, name: row.name, kind: row.kind, endpoint: row.endpoint, protocol: row.protocol, model: row.model, apiKey: readSealedKey(row.apiKeyEnc) };
}
